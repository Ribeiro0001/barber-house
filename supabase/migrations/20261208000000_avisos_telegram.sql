-- Avisa o barbeiro no Telegram quando um novo agendamento é gravado.
--
-- Como funciona:
-- 1. Um trigger roda depois de cada novo agendamento.
-- 2. Ele monta a mensagem (cliente, serviço, data, horário, valor) e procura
--    em telegram_destinos os chats que devem receber o aviso.
-- 3. enviar_telegram lê o token do bot no Vault do Supabase e coloca o envio
--    na fila do pg_net, que faz a chamada HTTP para a API do Telegram depois
--    que o agendamento é confirmado. Se o agendamento for desfeito, nada é enviado.
--
-- O token do bot NUNCA fica no código nem no Git: ele é guardado no Vault com
-- o nome 'telegram_bot_token' (veja consultas/configurar_telegram.sql).
--
-- Um problema no aviso (token ausente, Telegram fora do ar, chat errado)
-- nunca impede o agendamento: o erro vira só um aviso no log do banco.

BEGIN;

-- pg_net faz chamadas HTTP a partir do banco. Só é criado onde existe
-- (no Supabase existe; no banco local de testes é simulado).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_net') THEN
    CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
  ELSE
    RAISE NOTICE 'pg_net não está disponível neste banco; os avisos não serão enviados.';
  END IF;
END;
$$;

-- Quem recebe os avisos. barbeiro_id preenchido: recebe só os agendamentos
-- daquele barbeiro. barbeiro_id vazio: recebe todos (dono ou recepção).
CREATE TABLE IF NOT EXISTS public.telegram_destinos (
  chat_id text PRIMARY KEY,
  nome text NOT NULL,
  barbeiro_id bigint REFERENCES public.barbeiros(id) ON DELETE CASCADE,
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.telegram_destinos OWNER TO postgres;
ALTER TABLE public.telegram_destinos ENABLE ROW LEVEL SECURITY;
-- Sem políticas e sem grants: só o dono do banco (SQL Editor) e as funções
-- do banco acessam os chats.
REVOKE ALL ON TABLE public.telegram_destinos FROM PUBLIC, anon, authenticated;

-- Envia um texto para um chat. Também serve para testar no SQL Editor:
--   select public.enviar_telegram('123456789', 'Teste');
-- Devolve o id da requisição no pg_net, ou NULL se o token não existir.
CREATE OR REPLACE FUNCTION public.enviar_telegram(p_chat_id text, p_texto text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_token text;
BEGIN
  SELECT btrim(ds.decrypted_secret)
  INTO v_token
  FROM vault.decrypted_secrets AS ds
  WHERE ds.name = 'telegram_bot_token'
  LIMIT 1;

  IF coalesce(v_token, '') = '' THEN
    RAISE WARNING 'Token do Telegram não configurado no Vault (telegram_bot_token).';
    RETURN NULL;
  END IF;

  RETURN net.http_post(
    url := 'https://api.telegram.org/bot' || v_token || '/sendMessage',
    body := jsonb_build_object(
      'chat_id', p_chat_id,
      'text', p_texto,
      'disable_web_page_preview', true
    ),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
END;
$function$;

ALTER FUNCTION public.enviar_telegram(text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enviar_telegram(text, text)
FROM PUBLIC, anon, authenticated, service_role;

-- Monta o texto do aviso. Separada do trigger para poder ser testada.
CREATE OR REPLACE FUNCTION public.texto_aviso_agendamento(p_agendamento_id bigint)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_ag public.agendamentos%ROWTYPE;
  v_barbeiro text;
  v_servico text;
  v_plano text;
  v_whatsapp text;
  v_dias constant text[] := ARRAY[
    'domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'
  ];
BEGIN
  SELECT * INTO v_ag FROM public.agendamentos WHERE id = p_agendamento_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT b.nome INTO v_barbeiro FROM public.barbeiros AS b WHERE b.id = v_ag.barbeiro_id;
  SELECT s.nome INTO v_servico FROM public.servicos AS s WHERE s.id = v_ag.servico_id;

  IF v_ag.assinatura_id IS NOT NULL THEN
    SELECT pl.nome INTO v_plano
    FROM public.assinaturas AS a
    JOIN public.planos AS pl ON pl.id = a.plano_id
    WHERE a.id = v_ag.assinatura_id;
  END IF;

  v_whatsapp := public.normalizar_telefone_br(v_ag.telefone);

  -- concat_ws pula as linhas NULL (por exemplo, sem WhatsApp válido).
  RETURN concat_ws(
    E'\n',
    '📅 Novo agendamento - ' || coalesce(v_barbeiro, 'barbeiro'),
    '',
    'Cliente: ' || v_ag.nome_cliente,
    'Serviço: ' || coalesce(v_servico, '-'),
    'Data: ' || v_dias[extract(dow FROM v_ag.data)::integer + 1]
      || ', ' || to_char(v_ag.data, 'DD/MM/YYYY'),
    'Horário: ' || to_char(v_ag.horario_inicio, 'HH24:MI')
      || ' às ' || to_char(v_ag.horario_fim, 'HH24:MI'),
    CASE
      WHEN v_ag.categoria = 'plano' THEN 'Tipo: plano ' || coalesce(v_plano, '')
      ELSE 'Tipo: avulso'
    END,
    'Valor: R$ ' || replace(to_char(v_ag.preco_cobrado, 'FM9999990.00'), '.', ','),
    CASE
      WHEN v_whatsapp IS NOT NULL THEN 'WhatsApp: https://wa.me/55' || v_whatsapp
    END
  );
END;
$function$;

ALTER FUNCTION public.texto_aviso_agendamento(bigint) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.texto_aviso_agendamento(bigint)
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.avisar_novo_agendamento_telegram()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_texto text;
  v_chat text;
BEGIN
  -- O bloco BEGIN/EXCEPTION garante que nenhum erro do aviso desfaça o
  -- agendamento: o erro é registrado como WARNING e o agendamento segue.
  BEGIN
    FOR v_chat IN
      SELECT DISTINCT d.chat_id
      FROM public.telegram_destinos AS d
      WHERE d.ativo = true
        AND (d.barbeiro_id = NEW.barbeiro_id OR d.barbeiro_id IS NULL)
    LOOP
      v_texto := coalesce(v_texto, public.texto_aviso_agendamento(NEW.id));
      PERFORM public.enviar_telegram(v_chat, v_texto);
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Aviso do Telegram não enviado: %', SQLERRM;
  END;

  RETURN NEW;
END;
$function$;

ALTER FUNCTION public.avisar_novo_agendamento_telegram() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.avisar_novo_agendamento_telegram()
FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_avisar_novo_agendamento_telegram ON public.agendamentos;
CREATE TRIGGER trg_avisar_novo_agendamento_telegram
AFTER INSERT ON public.agendamentos
FOR EACH ROW EXECUTE FUNCTION public.avisar_novo_agendamento_telegram();

COMMIT;
