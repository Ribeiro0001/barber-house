-- Remove permissões de tabela que os papéis públicos não usam.
--
-- O banco original deu a anon (visitante) e authenticated (equipe logada)
-- privilégios como TRUNCATE, TRIGGER, REFERENCES e MAINTAIN em várias tabelas,
-- e INSERT/UPDATE/DELETE em servicos, barbeiros e horarios_trabalho. Hoje
-- isso não é explorável pela API do Supabase (que não oferece TRUNCATE) e as
-- políticas RLS barram o resto, mas é uma proteção a menos.
--
-- O que o site usa diretamente nas tabelas (o restante passa por funções
-- SECURITY DEFINER, que rodam como dono do banco e não dependem disto):
--   servicos e barbeiros: SELECT, para visitantes e equipe (catálogo).
--   perfis: SELECT para a equipe; INSERT/UPDATE/DELETE continuam para o
--           admin, como previsto nas políticas RLS existentes.
--
-- service_role (chave secreta, só no servidor) não é alterado.
-- Nenhum dado é alterado. As funções e as políticas RLS continuam iguais.

BEGIN;

-- Tabelas acessadas só por funções do banco: nenhum acesso direto.
REVOKE ALL ON TABLE
  public.agendamentos,
  public.assinaturas,
  public.atendimentos,
  public.bloqueios,
  public.clientes,
  public.horarios_trabalho,
  public.pagamentos_planos,
  public.plano_servicos,
  public.planos,
  public.tentativas_codigo_plano
FROM PUBLIC, anon, authenticated;

-- Catálogo público: somente leitura (a RLS mostra só os ativos).
REVOKE ALL ON TABLE public.servicos, public.barbeiros
FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.servicos, public.barbeiros
TO anon, authenticated;

-- Perfis: visitante sem acesso; equipe conforme as políticas RLS.
REVOKE ALL ON TABLE public.perfis FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.perfis TO authenticated;

COMMIT;
