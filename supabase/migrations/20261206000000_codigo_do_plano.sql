-- Código do plano: agendar pelo plano passa a exigir telefone + código.
--
-- Antes, quem soubesse o telefone de um cliente de plano conseguia agendar
-- pelo plano dele, e as mensagens de erro revelavam se o número tinha plano.
--
-- O que esta migração faz:
-- 1. clientes ganha o hash do código (o código em si nunca é guardado).
-- 2. gerar_codigo_plano: a equipe gera um código de 6 dígitos no painel.
-- 3. criar_agendamento_com_resumo passa a receber p_codigo_plano. Para a
--    categoria 'plano', confere o código antes de qualquer outra regra.
-- 4. Limite: 5 códigos errados para o mesmo telefone em 15 minutos
--    bloqueiam novas tentativas por 15 minutos.
-- 5. Toda falha de código recebe a mesma mensagem, sem revelar se o
--    telefone existe, se tem plano ou se tem código.
-- 6. A versão antiga (sem código) é removida, e criar_agendamento deixa de
--    ser chamada diretamente pela API: só pela função nova.
--
-- Clientes que já têm plano ficam sem código até a equipe gerar um no
-- painel. Nenhum dado existente é alterado ou apagado.

BEGIN;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS codigo_plano_hash text,
  ADD COLUMN IF NOT EXISTS codigo_plano_gerado_em timestamptz;

CREATE TABLE IF NOT EXISTS public.tentativas_codigo_plano (
  telefone text PRIMARY KEY,
  falhas integer NOT NULL DEFAULT 0 CHECK (falhas >= 0),
  bloqueado_ate timestamptz,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.tentativas_codigo_plano OWNER TO postgres;
ALTER TABLE public.tentativas_codigo_plano ENABLE ROW LEVEL SECURITY;
-- Sem políticas e sem grants: só as funções do banco acessam esta tabela.
REVOKE ALL ON TABLE public.tentativas_codigo_plano
FROM PUBLIC, anon, authenticated;

-- Gera um novo código para o cliente e devolve o código em texto uma
-- única vez, para a equipe repassar. Com p_somente_se_ausente = true, não
-- troca um código existente (usado logo após registrar o pagamento).
CREATE OR REPLACE FUNCTION public.gerar_codigo_plano(
  p_telefone text,
  p_somente_se_ausente boolean DEFAULT false
)
RETURNS TABLE(codigo text, nome_cliente text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_telefone text := public.normalizar_telefone_br(p_telefone);
  v_total integer;
  v_cliente_id bigint;
  v_nome text;
  v_hash_atual text;
  v_codigo text;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.perfis AS p
    WHERE p.usuario_id = auth.uid()
      AND p.ativo = true
  ) THEN
    RAISE EXCEPTION 'Usuário não autorizado.';
  END IF;

  IF v_telefone IS NULL THEN
    RAISE EXCEPTION 'Informe um telefone válido com DDD.';
  END IF;

  SELECT count(*), min(c.id)
  INTO v_total, v_cliente_id
  FROM public.clientes AS c
  WHERE public.normalizar_telefone_br(c.telefone) = v_telefone
    AND c.ativo = true;

  IF v_total = 0 THEN
    RAISE EXCEPTION
      'Nenhum cliente com este telefone. Registre o pagamento do plano primeiro.';
  END IF;

  IF v_total > 1 THEN
    RAISE EXCEPTION
      'Há mais de um cadastro com este telefone. Corrija o cadastro antes de gerar o código.';
  END IF;

  SELECT c.nome, c.codigo_plano_hash
  INTO v_nome, v_hash_atual
  FROM public.clientes AS c
  WHERE c.id = v_cliente_id
  FOR UPDATE;

  IF p_somente_se_ausente AND v_hash_atual IS NOT NULL THEN
    RETURN;
  END IF;

  -- 4 bytes aleatórios seguros viram um número de 0 a 999999.
  v_codigo := lpad(
    (
      ('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint
      % 1000000
    )::text,
    6,
    '0'
  );

  UPDATE public.clientes AS c
  SET codigo_plano_hash = extensions.crypt(v_codigo, extensions.gen_salt('bf', 8)),
      codigo_plano_gerado_em = now()
  WHERE c.id = v_cliente_id;

  -- Um código novo libera um telefone bloqueado por tentativas.
  DELETE FROM public.tentativas_codigo_plano AS t
  WHERE t.telefone = v_telefone;

  RETURN QUERY SELECT v_codigo, v_nome;
END;
$function$;

ALTER FUNCTION public.gerar_codigo_plano(text, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.gerar_codigo_plano(text, boolean)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gerar_codigo_plano(text, boolean)
TO authenticated;

-- A versão sem código deixa de existir, e a função interna deixa de ser
-- exposta: assim não sobra caminho para agendar pelo plano sem o código.
DROP FUNCTION IF EXISTS public.criar_agendamento_com_resumo(
  text, text, bigint, bigint, date, time without time zone, text
);

REVOKE ALL ON FUNCTION public.criar_agendamento(
  text, text, bigint, bigint, date, time without time zone, text
) FROM PUBLIC, anon, authenticated, service_role;

-- Um código errado não lança erro: devolve a mensagem na coluna "erro".
-- Se lançasse, o PostgreSQL desfaria também a contagem de tentativas.
CREATE OR REPLACE FUNCTION public.criar_agendamento_com_resumo(
  p_nome_cliente text,
  p_telefone text,
  p_barbeiro_id bigint,
  p_servico_id bigint,
  p_data date,
  p_horario_inicio time without time zone,
  p_categoria text,
  p_codigo_plano text DEFAULT NULL
)
RETURNS TABLE(
  id bigint,
  horario_final time without time zone,
  preco_normal numeric,
  valor_desconto numeric,
  valor_cobrado numeric,
  erro text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_agendamento_id bigint;
  v_telefone text;
  v_total integer;
  v_hash text;
  v_calculado text;
  v_codigo_ok boolean;
  v_falhas integer;
  v_bloqueado_ate timestamptz;
  v_atualizado_em timestamptz;
  v_mensagem_invalido constant text :=
    'Telefone ou código do plano inválido. Se ainda não tem o código, peça na barbearia.';
BEGIN
  IF p_categoria = 'plano' THEN
    v_telefone := public.normalizar_telefone_br(p_telefone);

    IF v_telefone IS NULL THEN
      RAISE EXCEPTION 'Informe um telefone válido com DDD.';
    END IF;

    -- Tentativas simultâneas com o mesmo telefone são contadas uma a uma.
    PERFORM pg_advisory_xact_lock(hashtext('codigo_plano:' || v_telefone));

    SELECT t.falhas, t.bloqueado_ate, t.atualizado_em
    INTO v_falhas, v_bloqueado_ate, v_atualizado_em
    FROM public.tentativas_codigo_plano AS t
    WHERE t.telefone = v_telefone;

    IF v_bloqueado_ate > now() THEN
      RETURN QUERY SELECT
        NULL::bigint, NULL::time, NULL::numeric, NULL::numeric, NULL::numeric,
        'Muitas tentativas com este telefone. Aguarde 15 minutos ou peça ajuda na barbearia.'::text;
      RETURN;
    END IF;

    SELECT count(*), max(c.codigo_plano_hash)
    INTO v_total, v_hash
    FROM public.clientes AS c
    WHERE public.normalizar_telefone_br(c.telefone) = v_telefone
      AND c.ativo = true;

    -- O crypt roda sempre (antes da comparação), mesmo sem cliente ou sem
    -- código, para que o tempo de resposta não revele se o telefone existe.
    v_calculado := extensions.crypt(
      coalesce(btrim(p_codigo_plano), ''),
      coalesce(v_hash, extensions.gen_salt('bf', 8))
    );

    v_codigo_ok := v_total = 1 AND v_hash IS NOT NULL AND v_calculado = v_hash;

    IF NOT coalesce(v_codigo_ok, false) THEN
      -- Falhas antigas (mais de 15 minutos) ou de um bloqueio já vencido
      -- não contam para o próximo bloqueio.
      IF v_bloqueado_ate IS NOT NULL
         OR v_atualizado_em < now() - interval '15 minutes' THEN
        v_falhas := 0;
      END IF;

      v_falhas := coalesce(v_falhas, 0) + 1;

      INSERT INTO public.tentativas_codigo_plano AS t
        (telefone, falhas, bloqueado_ate, atualizado_em)
      VALUES (
        v_telefone,
        v_falhas,
        CASE WHEN v_falhas >= 5 THEN now() + interval '15 minutes' END,
        now()
      )
      ON CONFLICT (telefone) DO UPDATE
      SET falhas = excluded.falhas,
          bloqueado_ate = excluded.bloqueado_ate,
          atualizado_em = excluded.atualizado_em;

      RETURN QUERY SELECT
        NULL::bigint, NULL::time, NULL::numeric, NULL::numeric, NULL::numeric,
        v_mensagem_invalido;
      RETURN;
    END IF;

    DELETE FROM public.tentativas_codigo_plano AS t
    WHERE t.telefone = v_telefone;
  END IF;

  SELECT resultado.id
  INTO v_agendamento_id
  FROM public.criar_agendamento(
    p_nome_cliente,
    p_telefone,
    p_barbeiro_id,
    p_servico_id,
    p_data,
    p_horario_inicio,
    p_categoria
  ) AS resultado;

  RETURN QUERY
  SELECT
    a.id,
    a.horario_fim,
    s.preco,
    greatest(s.preco - a.preco_cobrado, 0::numeric),
    a.preco_cobrado,
    NULL::text
  FROM public.agendamentos AS a
  JOIN public.servicos AS s
    ON s.id = a.servico_id
  WHERE a.id = v_agendamento_id;
END;
$function$;

ALTER FUNCTION public.criar_agendamento_com_resumo(
  text, text, bigint, bigint, date, time without time zone, text, text
) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.criar_agendamento_com_resumo(
  text, text, bigint, bigint, date, time without time zone, text, text
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.criar_agendamento_com_resumo(
  text, text, bigint, bigint, date, time without time zone, text, text
) TO anon, authenticated;

COMMIT;
