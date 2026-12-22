-- Assinantes ativos: lista quem tem plano valendo hoje, para a equipe
-- consultar na aba Planos (nome, plano, validade e WhatsApp).
--
-- Só leitura: não altera nenhum dado. Só perfis ativos da equipe podem usar,
-- porque a lista traz o telefone dos clientes.
--
-- "Plano ativo" = assinatura com status 'ativa', cliente ativo e hoje entre
-- data_inicio e data_fim (registrar_pagamento_plano estende data_fim a cada
-- renovação). A data de hoje usa o fuso de São Paulo.

BEGIN;

CREATE OR REPLACE FUNCTION public.listar_assinantes_ativos()
RETURNS TABLE(
  assinatura_id bigint,
  nome_cliente text,
  telefone text,
  plano text,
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

  RETURN QUERY
  SELECT
    a.id,
    c.nome,
    c.telefone,
    pl.nome,
    a.data_fim,
    (a.data_fim - v_hoje)::integer
  FROM public.assinaturas AS a
  JOIN public.clientes AS c ON c.id = a.cliente_id
  JOIN public.planos AS pl ON pl.id = a.plano_id
  WHERE a.status = 'ativa'
    AND c.ativo = true
    AND v_hoje BETWEEN a.data_inicio AND a.data_fim
  ORDER BY c.nome;
END;
$function$;

ALTER FUNCTION public.listar_assinantes_ativos()
OWNER TO postgres;
REVOKE ALL ON FUNCTION public.listar_assinantes_ativos()
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.listar_assinantes_ativos()
TO authenticated;

COMMIT;
