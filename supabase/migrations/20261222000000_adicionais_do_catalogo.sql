-- Adicionais do catálogo: na conclusão, qualquer serviço individual ativo
-- (nome sem "+", ex.: Nevou, Reflexo, 1 Pente) pode ser adicional, e não só
-- pezinho, barba e sobrancelha.
--
-- 1) concluir_agendamento_com_adicionais: só a validação muda. Antes aceitava
--    até 3 códigos fixos; agora aceita até 10 códigos de serviços individuais
--    ativos (código = nome em minúsculas, ex.: "nevou (a partir de)").
--    Cobrança igual: preço do catálogo (preco_do_adicional) e o que o plano
--    cobre não é cobrado.
-- 2) listar_agendamentos_painel_v2: precos_adicionais deixa de ser
--    {"pezinho": 10, ...} e vira a lista pronta para a tela:
--    [{"codigo": "...", "nome": "...", "preco": 10}, ...], já sem o que o
--    plano do cliente cobre e sem o que faz parte do serviço agendado.
--    A coluna continua jsonb: a assinatura da função não muda.
--
-- Atenção ao publicar: aplique e suba o agenda.js novo logo em seguida
-- (o JS antigo espera o formato antigo de precos_adicionais).

BEGIN;

CREATE OR REPLACE FUNCTION public.concluir_agendamento_com_adicionais(
  p_agendamento_id bigint,
  p_adicionais text[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_tipo text;
  v_barbeiro_id bigint;
  v_agendamento public.agendamentos%ROWTYPE;
  v_adicionais text[] := coalesce(p_adicionais, '{}'::text[]);
  v_incluidos text[];
  v_adicional text;
  v_plano_id bigint;
  v_cobertos text[] := '{}'::text[];
  v_preco_extra numeric;
  v_total_extras numeric := 0;
  v_pontos_final integer;
  v_assinatura_id bigint;
  v_hoje date := timezone('America/Sao_Paulo', now())::date;
BEGIN
  SELECT p.tipo, p.barbeiro_id
  INTO v_tipo, v_barbeiro_id
  FROM public.perfis AS p
  WHERE p.usuario_id = auth.uid()
    AND p.ativo = true
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Usuário não autorizado.';
  END IF;

  SELECT a.*
  INTO v_agendamento
  FROM public.agendamentos AS a
  WHERE a.id = p_agendamento_id
    AND a.status = 'agendado'
    AND (v_tipo = 'admin' OR a.barbeiro_id = v_barbeiro_id)
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'Agendamento não encontrado, já finalizado ou pertence a outro barbeiro.';
  END IF;

  IF coalesce(array_ndims(v_adicionais), 1) > 1
     OR cardinality(v_adicionais) > 10
     OR EXISTS (
       SELECT 1
       FROM unnest(v_adicionais) AS extra(codigo)
       WHERE extra.codigo IS NULL
         -- Adicional = serviço individual (sem "+") ativo do catálogo.
         OR NOT EXISTS (
           SELECT 1
           FROM public.servicos AS s
           WHERE s.ativo
             AND s.nome NOT LIKE '%+%'
             AND lower(btrim(s.nome)) = extra.codigo
         )
     )
     OR cardinality(v_adicionais) <> (
       SELECT count(DISTINCT extra.codigo)
       FROM unnest(v_adicionais) AS extra(codigo)
     )
  THEN
    RAISE EXCEPTION 'Lista de adicionais inválida ou repetida.';
  END IF;

  SELECT regexp_split_to_array(lower(btrim(s.nome)), '\s*\+\s*')
  INTO v_incluidos
  FROM public.servicos AS s
  WHERE s.id = v_agendamento.servico_id;

  FOREACH v_adicional IN ARRAY v_adicionais
  LOOP
    IF v_adicional = ANY(v_incluidos) THEN
      RAISE EXCEPTION
        'O adicional % já faz parte do serviço agendado.', v_adicional;
    END IF;

  END LOOP;

  IF v_agendamento.categoria = 'plano' THEN
    SELECT ass.id, ass.plano_id, pl.componentes_incluidos
    INTO v_assinatura_id, v_plano_id, v_cobertos
    FROM public.clientes AS c
    JOIN public.assinaturas AS ass ON ass.cliente_id = c.id
    JOIN public.planos AS pl ON pl.id = ass.plano_id
    JOIN public.pagamentos_planos AS pp ON pp.assinatura_id = ass.id
    WHERE public.normalizar_telefone_br(c.telefone) =
          public.normalizar_telefone_br(v_agendamento.telefone)
      AND c.ativo = true
      AND pl.ativo = true
      AND ass.status = 'ativa'
      AND v_hoje BETWEEN ass.data_inicio AND ass.data_fim
      AND pp.status = 'pago'
      AND v_hoje BETWEEN pp.vigencia_inicio AND pp.vigencia_fim
      AND pp.data_pagamento <= now()
    ORDER BY ass.data_fim DESC, ass.id DESC, pp.data_pagamento DESC
    LIMIT 1
    FOR SHARE OF c, ass, pl, pp;

    IF NOT FOUND THEN
      RAISE EXCEPTION
        'Plano sem vigência ou pagamento confirmado para a data do atendimento. Renove o plano ou regularize o atendimento como avulso antes de concluir.';
    END IF;

    v_pontos_final := public.pontos_cobertos_do_servico(
      v_agendamento.servico_id, v_plano_id, v_adicionais
    );
  ELSIF v_agendamento.categoria = 'avulso' THEN
    v_pontos_final := 0;
  ELSE
    RAISE EXCEPTION 'Categoria de atendimento inválida.';
  END IF;

  FOREACH v_adicional IN ARRAY v_adicionais
  LOOP
    IF v_agendamento.categoria = 'plano' AND v_adicional = ANY(v_cobertos) THEN
      CONTINUE;
    END IF;

    v_preco_extra := public.preco_do_adicional(v_adicional);
    IF v_preco_extra IS NULL OR v_preco_extra < 0 THEN
      RAISE EXCEPTION 'Preço não configurado para o adicional %.', v_adicional;
    END IF;
    v_total_extras := v_total_extras + v_preco_extra;
  END LOOP;

  UPDATE public.agendamentos
  SET adicionais = v_adicionais,
      preco_cobrado = v_agendamento.preco_cobrado + v_total_extras,
      pontos_gerados = v_pontos_final,
      assinatura_id = v_assinatura_id,
      status = 'concluido'
  WHERE id = v_agendamento.id;

  -- O trigger existente cria o atendimento com a pontuação final.
  UPDATE public.atendimentos
  SET adicionais = v_adicionais
  WHERE agendamento_id = v_agendamento.id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Não foi possível registrar o histórico do atendimento.';
  END IF;

  RETURN v_pontos_final;
END;
$function$;

CREATE OR REPLACE FUNCTION public.listar_agendamentos_painel_v2()
RETURNS TABLE(
  id bigint,nome_cliente text,telefone text,barbeiro_id bigint,barbeiro_nome text,
  servico_id bigint,servico_nome text,data date,horario_inicio time,horario_fim time,
  categoria text,status text,preco_cobrado numeric,pontos_gerados integer,
  componentes_cobertos text[],plano_nome text,precos_adicionais jsonb
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO public
AS $function$
  SELECT old.id,old.nome_cliente,old.telefone,old.barbeiro_id,old.barbeiro_nome,
    old.servico_id,old.servico_nome,old.data,old.horario_inicio,old.horario_fim,
    old.categoria,old.status,old.preco_cobrado,
    CASE WHEN old.status='agendado' THEN
      CASE WHEN old.categoria='plano' AND plano.id IS NOT NULL
        THEN public.pontos_cobertos_do_servico(old.servico_id,plano.id,'{}')
        ELSE 0 END
      ELSE old.pontos_gerados END,
    coalesce(plano.componentes_incluidos,'{}'::text[]),plano.nome,
    -- Adicionais que a tela pode oferecer: serviços individuais ativos, menos
    -- o que o plano cobre e o que já faz parte do serviço agendado.
    (SELECT coalesce(jsonb_agg(jsonb_build_object(
              'codigo', lower(btrim(s.nome)),
              'nome', s.nome,
              'preco', s.preco
            ) ORDER BY s.nome), '[]'::jsonb)
      FROM public.servicos AS s
      WHERE s.ativo
        AND s.nome NOT LIKE '%+%'
        AND NOT lower(btrim(s.nome)) = ANY(coalesce(plano.componentes_incluidos,'{}'::text[]))
        AND NOT lower(btrim(s.nome)) = ANY(
          regexp_split_to_array(lower(btrim(old.servico_nome)), '\s*\+\s*')))
  FROM public.listar_agendamentos_painel() AS old
  JOIN public.agendamentos AS a ON a.id=old.id
  LEFT JOIN public.assinaturas AS original ON original.id=a.assinatura_id
  LEFT JOIN LATERAL (
    SELECT pl.id,pl.nome,pl.componentes_incluidos
    FROM public.assinaturas AS ass JOIN public.planos AS pl ON pl.id=ass.plano_id
    WHERE old.categoria='plano' AND old.status='agendado'
      AND ass.cliente_id=original.cliente_id AND ass.status='ativa' AND pl.ativo
      AND greatest(old.data,timezone('America/Sao_Paulo',now())::date)
        BETWEEN ass.data_inicio AND ass.data_fim
      AND EXISTS(SELECT 1 FROM public.pagamentos_planos AS pp
        WHERE pp.assinatura_id=ass.id AND pp.status='pago' AND pp.data_pagamento<=now()
          AND greatest(old.data,timezone('America/Sao_Paulo',now())::date)
            BETWEEN pp.vigencia_inicio AND pp.vigencia_fim)
    ORDER BY ass.data_fim DESC,ass.id DESC LIMIT 1
  ) AS plano ON true
  ORDER BY old.data,old.horario_inicio;
$function$;

COMMIT;
