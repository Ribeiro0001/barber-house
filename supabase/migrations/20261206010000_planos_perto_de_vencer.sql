-- Lista os planos que vencem nos próximos dias (e os que venceram há pouco
-- e ainda não foram renovados), para a equipe avisar o cliente pelo WhatsApp.
--
-- Só leitura: não altera nenhum dado. Só perfis ativos da equipe podem usar.
--
-- A validade vem de assinaturas.data_fim, que registrar_pagamento_plano
-- estende a cada renovação. Quem renovar sai da lista automaticamente.

BEGIN;

CREATE OR REPLACE FUNCTION public.listar_planos_perto_de_vencer(
  p_dias_antes integer DEFAULT 7,
  p_dias_depois integer DEFAULT 7
)
RETURNS TABLE(
  assinatura_id bigint,
  nome_cliente text,
  telefone text,
  plano text,
  preco_mensal numeric,
  data_fim date,
  dias_restantes integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_hoje date := timezone('America/Sao_Paulo', now())::date;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.perfis AS p
    WHERE p.usuario_id = auth.uid()
      AND p.ativo = true
  ) THEN
    RAISE EXCEPTION 'Usuário não autorizado.';
  END IF;

  IF p_dias_antes IS NULL OR p_dias_antes NOT BETWEEN 0 AND 60
     OR p_dias_depois IS NULL OR p_dias_depois NOT BETWEEN 0 AND 60 THEN
    RAISE EXCEPTION 'Informe um período entre 0 e 60 dias.';
  END IF;

  RETURN QUERY
  SELECT
    a.id,
    c.nome,
    c.telefone,
    pl.nome,
    pl.preco_mensal,
    a.data_fim,
    (a.data_fim - v_hoje)::integer
  FROM public.assinaturas AS a
  JOIN public.clientes AS c ON c.id = a.cliente_id
  JOIN public.planos AS pl ON pl.id = a.plano_id
  WHERE a.status = 'ativa'
    AND c.ativo = true
    AND a.data_fim BETWEEN v_hoje - p_dias_depois AND v_hoje + p_dias_antes
  ORDER BY a.data_fim, c.nome;
END;
$function$;

ALTER FUNCTION public.listar_planos_perto_de_vencer(integer, integer)
OWNER TO postgres;
REVOKE ALL ON FUNCTION public.listar_planos_perto_de_vencer(integer, integer)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.listar_planos_perto_de_vencer(integer, integer)
TO authenticated;

COMMIT;
