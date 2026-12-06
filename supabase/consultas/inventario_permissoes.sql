-- Inventário das permissões dos papéis públicos no schema public.
-- Somente leitura: não altera nenhum dado. Rode no SQL Editor do Supabase.
--
-- anon = visitante do site; authenticated = equipe logada no painel.
-- Mostra o que cada papel pode fazer em cada tabela e quais funções pode
-- executar. Rode antes e depois da migração 20261207000000_revogar_permissoes_amplas.
--
-- Esperado depois da migração:
--   tabelas: só servicos e barbeiros (SELECT, anon e authenticated)
--            e perfis (SELECT, INSERT, UPDATE, DELETE, só authenticated).
--   funções: as que o site chama, mais as funções de trigger
--            (que não podem ser chamadas diretamente).

select
  'tabela' as tipo,
  c.relname as objeto,
  r.papel,
  string_agg(p.privilegio, ', ' order by p.privilegio) as permissoes
from pg_class as c
join pg_namespace as n
  on n.oid = c.relnamespace and n.nspname = 'public'
cross join (values ('anon'), ('authenticated')) as r(papel)
cross join (
  values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'),
         ('TRUNCATE'), ('REFERENCES'), ('TRIGGER'), ('MAINTAIN')
) as p(privilegio)
where c.relkind in ('r', 'p', 'v', 'm')
  and has_table_privilege(r.papel, c.oid, p.privilegio)
group by c.relname, r.papel

union all

select
  'funcao',
  pr.oid::regprocedure::text,
  r.papel,
  'EXECUTE'
from pg_proc as pr
join pg_namespace as n
  on n.oid = pr.pronamespace and n.nspname = 'public'
cross join (values ('anon'), ('authenticated')) as r(papel)
where has_function_privilege(r.papel, pr.oid, 'EXECUTE')

order by 1 desc, 2, 3;
