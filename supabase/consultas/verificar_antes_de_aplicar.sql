-- Conferência antes de aplicar as migrations de 05-06/12/2026.
-- Somente leitura: não altera nenhum dado. Rode no SQL Editor do Supabase.
--
-- O que se espera antes de aplicar:
--   extensoes_disponiveis inclui btree_gist e pgcrypto
--   tem_pontos_cobertura e tem_cinco_planos = true (migrations anteriores aplicadas)
--   ja_tem_conflitos e ja_tem_codigo_plano = false (ainda não aplicadas)
--   pares_sobrepostos = 0 (senão a migração de conflitos para e avisa)
--   planos_ativos = clientes que vão precisar receber o código do plano

select
  (select string_agg(e.extname || ' em ' || n.nspname, ', ')
     from pg_extension e join pg_namespace n on n.oid = e.extnamespace
    where e.extname in ('pgcrypto', 'btree_gist')) as extensoes_instaladas,
  (select string_agg(name, ', ') from pg_available_extensions
    where name in ('pgcrypto', 'btree_gist')) as extensoes_disponiveis,
  to_regprocedure('public.listar_agendamentos_painel_v2()') is not null as tem_pontos_cobertura,
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'planos'
             and column_name = 'codigo') as tem_cinco_planos,
  exists (select 1 from pg_constraint
           where conname = 'agendamentos_sem_sobreposicao') as ja_tem_conflitos,
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'clientes'
             and column_name = 'codigo_plano_hash') as ja_tem_codigo_plano,
  (select count(*) from public.agendamentos a
     join public.agendamentos b
       on a.id < b.id and a.barbeiro_id = b.barbeiro_id and a.data = b.data
      and a.status <> 'cancelado' and b.status <> 'cancelado'
      and a.horario_inicio < b.horario_fim
      and b.horario_inicio < a.horario_fim) as pares_sobrepostos,
  (select count(*) from public.assinaturas
    where status = 'ativa'
      and data_fim >= timezone('America/Sao_Paulo', now())::date) as planos_ativos;
