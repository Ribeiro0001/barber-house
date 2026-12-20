-- Histórico do financeiro: cada entrada e despesa do período, com quem registrou.
--
-- 1. A conclusão de um agendamento passa a guardar quem concluiu
--    (atendimentos.registrado_por). Os atendimentos na hora já guardavam;
--    os concluídos antes desta migração ficam sem essa informação.
-- 2. listar_lancamentos_financeiro(p_inicio, p_fim): só o dono (admin).
--    Usa os mesmos filtros de resumo_financeiro, para a lista bater com os totais.
--
-- Não altera dados existentes.

BEGIN;

CREATE OR REPLACE FUNCTION public.registrar_atendimento_concluido()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if (
    new.status = 'concluido'
    and old.status is distinct from 'concluido'
  ) then
    insert into public.atendimentos (
      agendamento_id,
      barbeiro_id,
      servico_id,
      nome_cliente,
      categoria,
      preco_cobrado,
      pontos_gerados,
      realizado_em,
      registrado_por
    )
    values (
      new.id,
      new.barbeiro_id,
      new.servico_id,
      new.nome_cliente,
      new.categoria,
      new.preco_cobrado,
      new.pontos_gerados,
      now(),
      auth.uid()
    )
    on conflict (agendamento_id) do nothing;
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.listar_lancamentos_financeiro(p_inicio date, p_fim date)
RETURNS TABLE(
  tipo text,            -- 'avulso', 'plano' (atendimento de plano), 'pagamento_plano' ou 'despesa'
  data date,            -- dia em que conta no financeiro
  registrado_em timestamptz,
  descricao text,       -- serviço, plano ou descrição da despesa
  cliente text,
  barbeiro text,
  origem text,          -- 'agendamento' ou 'na_hora' (só atendimentos)
  categoria text,       -- categoria da despesa
  forma_pagamento text, -- só pagamentos de plano
  valor numeric,
  registrado_por text   -- nome do perfil; null quando não foi guardado
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.usuario_eh_admin() THEN
    RAISE EXCEPTION 'Somente o dono pode ver o financeiro.';
  END IF;

  IF p_inicio IS NULL OR p_fim IS NULL OR p_fim < p_inicio
     OR p_fim - p_inicio > 366 THEN
    RAISE EXCEPTION 'Escolha um período de até 1 ano.';
  END IF;

  RETURN QUERY
  SELECT *
  FROM (
    SELECT
      a.categoria::text,
      timezone('America/Sao_Paulo', a.realizado_em)::date,
      a.realizado_em,
      s.nome::text,
      a.nome_cliente::text,
      b.nome::text,
      CASE WHEN a.agendamento_id IS NULL THEN 'na_hora' ELSE 'agendamento' END,
      NULL::text,
      NULL::text,
      a.preco_cobrado::numeric,
      p.nome::text
    FROM public.atendimentos AS a
    JOIN public.servicos AS s ON s.id = a.servico_id
    JOIN public.barbeiros AS b ON b.id = a.barbeiro_id
    LEFT JOIN public.perfis AS p ON p.usuario_id = a.registrado_por
    WHERE timezone('America/Sao_Paulo', a.realizado_em)::date BETWEEN p_inicio AND p_fim

    UNION ALL

    SELECT
      'pagamento_plano',
      timezone('America/Sao_Paulo', pp.data_pagamento)::date,
      pp.data_pagamento,
      pl.nome::text,
      c.nome::text,
      NULL::text,
      NULL::text,
      NULL::text,
      pp.forma_pagamento::text,
      pp.valor_pago::numeric,
      p.nome::text
    FROM public.pagamentos_planos AS pp
    JOIN public.assinaturas AS ass ON ass.id = pp.assinatura_id
    JOIN public.planos AS pl ON pl.id = ass.plano_id
    JOIN public.clientes AS c ON c.id = ass.cliente_id
    LEFT JOIN public.perfis AS p ON p.usuario_id = pp.registrado_por
    WHERE pp.status = 'pago'
      AND timezone('America/Sao_Paulo', pp.data_pagamento)::date BETWEEN p_inicio AND p_fim

    UNION ALL

    SELECT
      'despesa',
      d.data,
      d.criado_em,
      d.descricao,
      NULL::text,
      NULL::text,
      NULL::text,
      d.categoria,
      NULL::text,
      d.valor::numeric,
      p.nome::text
    FROM public.despesas AS d
    LEFT JOIN public.perfis AS p ON p.usuario_id = d.criado_por
    WHERE d.data BETWEEN p_inicio AND p_fim
  ) AS lancamentos
  ORDER BY 3 DESC;
END;
$function$;

REVOKE ALL ON FUNCTION public.listar_lancamentos_financeiro(date, date)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.listar_lancamentos_financeiro(date, date)
TO authenticated;

COMMIT;
