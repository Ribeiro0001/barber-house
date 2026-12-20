-- Pontos do plano: todo atendimento pelo plano vale os pontos cheios do plano.
--
-- Regra da barbearia: quem tem plano sempre faz tudo o que o plano inclui.
-- Por isso os pontos não dependem mais do serviço agendado nem dos adicionais:
--   Barba 20 · Cabelo 40 · Cabelo e Sobrancelha 50 · Cabelo e Barba 60 ·
--   Cabelo, Barba e Sobrancelha 70.
-- Serviços fora do plano (ex.: Nevou, pezinho) continuam sendo cobrados e não
-- geram pontos. Atendimento avulso continua com 0 pontos (quem chama esta
-- função só a usa para atendimentos de plano).
--
-- Só esta função muda. As quatro que calculam pontos já a chamam:
-- criar_agendamento, listar_agendamentos_painel_v2,
-- concluir_agendamento_com_adicionais e registrar_atendimento_balcao.
-- Os parâmetros p_servico_id e p_adicionais continuam na assinatura para essas
-- chamadas seguirem funcionando, mas não entram mais na conta.
--
-- Não altera atendimentos já concluídos (os pontos deles já estão gravados).

BEGIN;

CREATE OR REPLACE FUNCTION public.pontos_cobertos_do_servico(
  p_servico_id bigint, p_plano_id bigint, p_adicionais text[] DEFAULT '{}'
)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO public
AS $function$
  SELECT coalesce((
    SELECT public.pontos_dos_componentes(pl.componentes_incluidos)
    FROM public.planos AS pl
    WHERE pl.id = p_plano_id
  ), 0);
$function$;

COMMIT;
