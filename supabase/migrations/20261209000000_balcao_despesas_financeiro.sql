-- Atendimento sem agendamento (balcão), despesas e resumo financeiro.
--
-- 1. Balcão: o cliente chega sem horário marcado (avulso ou de plano) e a
--    equipe registra o atendimento já feito. Vai direto para a tabela
--    atendimentos (agendamento_id vazio), que já previa esse caso. Não ocupa
--    horário na agenda, então não conflita com agendamentos.
--    Cliente de plano: o banco confere plano ativo e pago para hoje pelo
--    telefone e calcula o valor e os pontos com as mesmas regras da conclusão.
-- 2. Despesas: tabela nova. Só o dono (perfil admin) lê, cria, edita e apaga,
--    sempre por funções; nenhum papel acessa a tabela diretamente.
-- 3. Resumo financeiro: só o dono. Soma serviços (agendados e de balcão),
--    pagamentos de planos e despesas de um período.
--
-- Não altera nem apaga dados existentes. Só adiciona duas colunas opcionais
-- em atendimentos (telefone e registrado_por).

BEGIN;

ALTER TABLE public.atendimentos
  ADD COLUMN IF NOT EXISTS telefone text,
  ADD COLUMN IF NOT EXISTS registrado_por uuid;

CREATE INDEX IF NOT EXISTS atendimentos_realizado_em_idx
  ON public.atendimentos (realizado_em);

-- Plano válido hoje para um telefone (uso interno das funções abaixo).
CREATE OR REPLACE FUNCTION public.plano_vigente_do_telefone(p_telefone text)
RETURNS TABLE(
  cliente_nome text,
  assinatura_id bigint,
  plano_id bigint,
  plano_nome text,
  valido_ate date
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT c.nome, ass.id, pl.id, pl.nome, least(ass.data_fim, pp.vigencia_fim)
  FROM public.clientes AS c
  JOIN public.assinaturas AS ass ON ass.cliente_id = c.id
  JOIN public.planos AS pl ON pl.id = ass.plano_id
  JOIN public.pagamentos_planos AS pp ON pp.assinatura_id = ass.id
  WHERE public.normalizar_telefone_br(p_telefone) IS NOT NULL
    AND public.normalizar_telefone_br(c.telefone) =
        public.normalizar_telefone_br(p_telefone)
    AND c.ativo = true
    AND pl.ativo = true
    AND ass.status = 'ativa'
    AND timezone('America/Sao_Paulo', now())::date
        BETWEEN ass.data_inicio AND ass.data_fim
    AND pp.status = 'pago'
    AND timezone('America/Sao_Paulo', now())::date
        BETWEEN pp.vigencia_inicio AND pp.vigencia_fim
    AND pp.data_pagamento <= now()
  ORDER BY ass.data_fim DESC, ass.id DESC, pp.data_pagamento DESC
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION public.plano_vigente_do_telefone(text)
FROM PUBLIC, anon, authenticated, service_role;

-- Prévia para o balcão: de quem é o plano, até quando vale e quanto cobrar.
CREATE OR REPLACE FUNCTION public.consultar_plano_cliente(
  p_telefone text,
  p_servico_id bigint DEFAULT NULL
)
RETURNS TABLE(
  cliente_nome text,
  plano_nome text,
  valido_ate date,
  valor_a_cobrar numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.perfis AS p
    WHERE p.usuario_id = auth.uid() AND p.ativo = true
  ) THEN
    RAISE EXCEPTION 'Usuário não autorizado.';
  END IF;

  RETURN QUERY
  SELECT
    v.cliente_nome,
    v.plano_nome,
    v.valido_ate,
    (
      SELECT greatest(
        s.preco - coalesce(public.desconto_coberto_do_servico(s.id, v.plano_id), 0),
        0
      )
      FROM public.servicos AS s
      WHERE s.id = p_servico_id AND s.ativo = true
    )
  FROM public.plano_vigente_do_telefone(p_telefone) AS v;
END;
$function$;

REVOKE ALL ON FUNCTION public.consultar_plano_cliente(text, bigint)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consultar_plano_cliente(text, bigint)
TO authenticated;

-- Registra um atendimento feito sem agendamento.
CREATE OR REPLACE FUNCTION public.registrar_atendimento_balcao(
  p_barbeiro_id bigint,
  p_servico_id bigint,
  p_categoria text,
  p_nome_cliente text DEFAULT NULL,
  p_telefone text DEFAULT NULL
)
RETURNS TABLE(
  atendimento_id bigint,
  nome_cliente text,
  servico_nome text,
  preco_cobrado numeric,
  pontos_gerados integer,
  plano_nome text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_tipo text;
  v_barbeiro_perfil bigint;
  v_barbeiro_id bigint;
  v_servico_nome text;
  v_preco numeric;
  v_plano record;
  v_nome text := nullif(btrim(coalesce(p_nome_cliente, '')), '');
  v_telefone text := nullif(btrim(coalesce(p_telefone, '')), '');
  v_preco_cobrado numeric;
  v_pontos integer := 0;
  v_plano_nome text;
  v_id bigint;
BEGIN
  SELECT p.tipo, p.barbeiro_id
  INTO v_tipo, v_barbeiro_perfil
  FROM public.perfis AS p
  WHERE p.usuario_id = auth.uid() AND p.ativo = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Usuário não autorizado.';
  END IF;

  IF v_tipo = 'admin' THEN
    v_barbeiro_id := p_barbeiro_id;
  ELSE
    IF p_barbeiro_id IS NOT NULL AND p_barbeiro_id <> v_barbeiro_perfil THEN
      RAISE EXCEPTION 'Você só pode registrar atendimentos feitos por você.';
    END IF;
    v_barbeiro_id := v_barbeiro_perfil;
  END IF;

  PERFORM 1 FROM public.barbeiros AS b
  WHERE b.id = v_barbeiro_id AND b.ativo = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Escolha um barbeiro ativo.';
  END IF;

  SELECT s.nome, s.preco
  INTO v_servico_nome, v_preco
  FROM public.servicos AS s
  WHERE s.id = p_servico_id AND s.ativo = true;

  IF NOT FOUND OR v_preco IS NULL THEN
    RAISE EXCEPTION 'Escolha um serviço ativo.';
  END IF;

  IF v_nome IS NOT NULL AND char_length(v_nome) > 120 THEN
    RAISE EXCEPTION 'O nome do cliente pode ter no máximo 120 caracteres.';
  END IF;

  IF v_telefone IS NOT NULL
     AND public.normalizar_telefone_br(v_telefone) IS NULL THEN
    RAISE EXCEPTION 'Telefone inválido. Use DDD + número.';
  END IF;

  IF p_categoria = 'plano' THEN
    IF v_telefone IS NULL THEN
      RAISE EXCEPTION 'Informe o WhatsApp do cliente de plano.';
    END IF;

    SELECT * INTO v_plano
    FROM public.plano_vigente_do_telefone(v_telefone);

    IF NOT FOUND THEN
      RAISE EXCEPTION
        'Nenhum plano válido hoje para este telefone. Confira o número, renove o plano ou registre como avulso.';
    END IF;

    v_preco_cobrado := greatest(
      v_preco - coalesce(public.desconto_coberto_do_servico(p_servico_id, v_plano.plano_id), 0),
      0
    );
    v_pontos := public.pontos_cobertos_do_servico(
      p_servico_id, v_plano.plano_id, '{}'::text[]
    );
    v_nome := coalesce(v_nome, v_plano.cliente_nome);
    v_plano_nome := v_plano.plano_nome;
  ELSIF p_categoria = 'avulso' THEN
    v_preco_cobrado := v_preco;
  ELSE
    RAISE EXCEPTION 'Escolha se o cliente é avulso ou de plano.';
  END IF;

  -- Evita registrar duas vezes por toque duplo no botão.
  IF EXISTS (
    SELECT 1 FROM public.atendimentos AS a
    WHERE a.agendamento_id IS NULL
      AND a.barbeiro_id = v_barbeiro_id
      AND a.servico_id = p_servico_id
      AND a.categoria = p_categoria
      AND a.telefone IS NOT DISTINCT FROM v_telefone
      AND a.realizado_em > now() - interval '2 minutes'
  ) THEN
    RAISE EXCEPTION
      'Este atendimento acabou de ser registrado. Confira a lista de hoje.';
  END IF;

  INSERT INTO public.atendimentos AS a (
    agendamento_id, barbeiro_id, servico_id, nome_cliente, telefone,
    categoria, preco_cobrado, pontos_gerados, realizado_em, registrado_por
  )
  VALUES (
    NULL, v_barbeiro_id, p_servico_id, v_nome, v_telefone,
    p_categoria, v_preco_cobrado, v_pontos, now(), auth.uid()
  )
  RETURNING a.id INTO v_id;

  RETURN QUERY
  SELECT v_id, v_nome, v_servico_nome, v_preco_cobrado, v_pontos, v_plano_nome;
END;
$function$;

REVOKE ALL ON FUNCTION public.registrar_atendimento_balcao(bigint, bigint, text, text, text)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_atendimento_balcao(bigint, bigint, text, text, text)
TO authenticated;

-- Atendimentos de balcão de um dia (barbeiro vê os seus; dono vê todos).
CREATE OR REPLACE FUNCTION public.listar_atendimentos_balcao(p_data date)
RETURNS TABLE(
  id bigint,
  barbeiro_nome text,
  servico_nome text,
  nome_cliente text,
  categoria text,
  preco_cobrado numeric,
  realizado_em timestamptz,
  pode_desfazer boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_tipo text;
  v_barbeiro_perfil bigint;
BEGIN
  SELECT p.tipo, p.barbeiro_id
  INTO v_tipo, v_barbeiro_perfil
  FROM public.perfis AS p
  WHERE p.usuario_id = auth.uid() AND p.ativo = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Usuário não autorizado.';
  END IF;

  RETURN QUERY
  SELECT
    a.id,
    b.nome,
    s.nome,
    a.nome_cliente,
    a.categoria,
    a.preco_cobrado,
    a.realizado_em,
    timezone('America/Sao_Paulo', a.realizado_em)::date =
      timezone('America/Sao_Paulo', now())::date
  FROM public.atendimentos AS a
  JOIN public.barbeiros AS b ON b.id = a.barbeiro_id
  JOIN public.servicos AS s ON s.id = a.servico_id
  WHERE a.agendamento_id IS NULL
    AND timezone('America/Sao_Paulo', a.realizado_em)::date = p_data
    AND (v_tipo = 'admin' OR a.barbeiro_id = v_barbeiro_perfil)
  ORDER BY a.realizado_em DESC;
END;
$function$;

REVOKE ALL ON FUNCTION public.listar_atendimentos_balcao(date)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.listar_atendimentos_balcao(date)
TO authenticated;

-- Desfaz um registro de balcão feito por engano (só no mesmo dia).
CREATE OR REPLACE FUNCTION public.desfazer_atendimento_balcao(p_atendimento_id bigint)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_tipo text;
  v_barbeiro_perfil bigint;
BEGIN
  SELECT p.tipo, p.barbeiro_id
  INTO v_tipo, v_barbeiro_perfil
  FROM public.perfis AS p
  WHERE p.usuario_id = auth.uid() AND p.ativo = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Usuário não autorizado.';
  END IF;

  DELETE FROM public.atendimentos AS a
  WHERE a.id = p_atendimento_id
    AND a.agendamento_id IS NULL
    AND timezone('America/Sao_Paulo', a.realizado_em)::date =
        timezone('America/Sao_Paulo', now())::date
    AND (v_tipo = 'admin' OR a.barbeiro_id = v_barbeiro_perfil);

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'Só dá para desfazer atendimentos de balcão registrados hoje por você.';
  END IF;

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.desfazer_atendimento_balcao(bigint)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.desfazer_atendimento_balcao(bigint)
TO authenticated;

-- 2. Despesas ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.despesas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  data date NOT NULL,
  descricao text NOT NULL
    CHECK (char_length(btrim(descricao)) BETWEEN 1 AND 120),
  categoria text NOT NULL
    CHECK (categoria IN ('aluguel', 'produtos', 'contas', 'equipamentos', 'equipe', 'outros')),
  valor numeric(10,2) NOT NULL CHECK (valor > 0 AND valor < 1000000),
  criado_por uuid,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS despesas_data_idx ON public.despesas (data);

-- RLS ligada e sem políticas: ninguém lê ou altera direto pela API.
ALTER TABLE public.despesas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.despesas FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.listar_despesas(p_inicio date, p_fim date)
RETURNS TABLE(id bigint, data date, descricao text, categoria text, valor numeric)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.usuario_eh_admin() THEN
    RAISE EXCEPTION 'Somente o dono pode ver as despesas.';
  END IF;

  IF p_inicio IS NULL OR p_fim IS NULL OR p_fim < p_inicio
     OR p_fim - p_inicio > 366 THEN
    RAISE EXCEPTION 'Escolha um período de até 1 ano.';
  END IF;

  RETURN QUERY
  SELECT d.id, d.data, d.descricao, d.categoria, d.valor
  FROM public.despesas AS d
  WHERE d.data BETWEEN p_inicio AND p_fim
  ORDER BY d.data DESC, d.id DESC;
END;
$function$;

-- Cria (p_id vazio) ou edita uma despesa.
CREATE OR REPLACE FUNCTION public.salvar_despesa(
  p_id bigint,
  p_data date,
  p_descricao text,
  p_categoria text,
  p_valor numeric
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_id bigint;
  v_descricao text := btrim(coalesce(p_descricao, ''));
BEGIN
  IF NOT public.usuario_eh_admin() THEN
    RAISE EXCEPTION 'Somente o dono pode lançar despesas.';
  END IF;

  IF p_data IS NULL THEN
    RAISE EXCEPTION 'Informe a data da despesa.';
  END IF;

  IF v_descricao = '' OR char_length(v_descricao) > 120 THEN
    RAISE EXCEPTION 'Descreva a despesa (até 120 caracteres).';
  END IF;

  IF p_categoria IS NULL OR p_categoria NOT IN
     ('aluguel', 'produtos', 'contas', 'equipamentos', 'equipe', 'outros') THEN
    RAISE EXCEPTION 'Escolha uma categoria.';
  END IF;

  IF p_valor IS NULL OR p_valor <= 0 OR p_valor >= 1000000 THEN
    RAISE EXCEPTION 'Informe um valor maior que zero.';
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.despesas AS d (data, descricao, categoria, valor, criado_por)
    VALUES (p_data, v_descricao, p_categoria, round(p_valor, 2), auth.uid())
    RETURNING d.id INTO v_id;
  ELSE
    UPDATE public.despesas AS d
    SET data = p_data,
        descricao = v_descricao,
        categoria = p_categoria,
        valor = round(p_valor, 2),
        atualizado_em = now()
    WHERE d.id = p_id
    RETURNING d.id INTO v_id;

    IF v_id IS NULL THEN
      RAISE EXCEPTION 'Despesa não encontrada.';
    END IF;
  END IF;

  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.excluir_despesa(p_id bigint)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.usuario_eh_admin() THEN
    RAISE EXCEPTION 'Somente o dono pode excluir despesas.';
  END IF;

  DELETE FROM public.despesas AS d WHERE d.id = p_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Despesa não encontrada.';
  END IF;

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION
  public.listar_despesas(date, date),
  public.salvar_despesa(bigint, date, text, text, numeric),
  public.excluir_despesa(bigint)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.listar_despesas(date, date),
  public.salvar_despesa(bigint, date, text, text, numeric),
  public.excluir_despesa(bigint)
TO authenticated;

-- 3. Resumo financeiro ---------------------------------------------------

CREATE OR REPLACE FUNCTION public.resumo_financeiro(p_inicio date, p_fim date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_avulsos numeric;
  v_qtd_avulsos bigint;
  v_extras_plano numeric;
  v_qtd_plano bigint;
  v_qtd_balcao bigint;
  v_planos numeric;
  v_qtd_planos bigint;
  v_despesas numeric;
  v_por_barbeiro jsonb;
  v_por_categoria jsonb;
BEGIN
  IF NOT public.usuario_eh_admin() THEN
    RAISE EXCEPTION 'Somente o dono pode ver o financeiro.';
  END IF;

  IF p_inicio IS NULL OR p_fim IS NULL OR p_fim < p_inicio
     OR p_fim - p_inicio > 366 THEN
    RAISE EXCEPTION 'Escolha um período de até 1 ano.';
  END IF;

  SELECT
    coalesce(sum(a.preco_cobrado) FILTER (WHERE a.categoria = 'avulso'), 0),
    count(*) FILTER (WHERE a.categoria = 'avulso'),
    coalesce(sum(a.preco_cobrado) FILTER (WHERE a.categoria = 'plano'), 0),
    count(*) FILTER (WHERE a.categoria = 'plano'),
    count(*) FILTER (WHERE a.agendamento_id IS NULL)
  INTO v_avulsos, v_qtd_avulsos, v_extras_plano, v_qtd_plano, v_qtd_balcao
  FROM public.atendimentos AS a
  WHERE timezone('America/Sao_Paulo', a.realizado_em)::date
        BETWEEN p_inicio AND p_fim;

  SELECT coalesce(sum(pp.valor_pago), 0), count(*)
  INTO v_planos, v_qtd_planos
  FROM public.pagamentos_planos AS pp
  WHERE pp.status = 'pago'
    AND timezone('America/Sao_Paulo', pp.data_pagamento)::date
        BETWEEN p_inicio AND p_fim;

  SELECT coalesce(sum(d.valor), 0)
  INTO v_despesas
  FROM public.despesas AS d
  WHERE d.data BETWEEN p_inicio AND p_fim;

  SELECT coalesce(jsonb_agg(linha ORDER BY (linha->>'valor')::numeric DESC, linha->>'nome'), '[]'::jsonb)
  INTO v_por_barbeiro
  FROM (
    SELECT jsonb_build_object(
      'nome', b.nome,
      'atendimentos', count(*),
      'atendimentos_plano', count(*) FILTER (WHERE a.categoria = 'plano'),
      'valor', coalesce(sum(a.preco_cobrado), 0)
    ) AS linha
    FROM public.atendimentos AS a
    JOIN public.barbeiros AS b ON b.id = a.barbeiro_id
    WHERE timezone('America/Sao_Paulo', a.realizado_em)::date
          BETWEEN p_inicio AND p_fim
    GROUP BY b.id, b.nome
  ) AS por_barbeiro;

  SELECT coalesce(jsonb_agg(linha ORDER BY (linha->>'total')::numeric DESC), '[]'::jsonb)
  INTO v_por_categoria
  FROM (
    SELECT jsonb_build_object('categoria', d.categoria, 'total', sum(d.valor)) AS linha
    FROM public.despesas AS d
    WHERE d.data BETWEEN p_inicio AND p_fim
    GROUP BY d.categoria
  ) AS por_categoria;

  RETURN jsonb_build_object(
    'servicos_avulsos', v_avulsos,
    'qtd_avulsos', v_qtd_avulsos,
    'servicos_plano', v_extras_plano,
    'qtd_plano', v_qtd_plano,
    'qtd_balcao', v_qtd_balcao,
    'planos_recebidos', v_planos,
    'qtd_planos', v_qtd_planos,
    'entradas', v_avulsos + v_extras_plano + v_planos,
    'despesas', v_despesas,
    'saldo', v_avulsos + v_extras_plano + v_planos - v_despesas,
    'por_barbeiro', v_por_barbeiro,
    'despesas_por_categoria', v_por_categoria
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.resumo_financeiro(date, date)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resumo_financeiro(date, date)
TO authenticated;

COMMIT;
