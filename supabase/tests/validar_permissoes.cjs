// Valida a migração 20261207000000_revogar_permissoes_amplas.sql em um
// PostgreSQL descartável (PGlite), com dados fictícios. Usa a mesma consulta
// de inventário que roda no Supabase (consultas/inventario_permissoes.sql).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");
const { btree_gist } = require("@electric-sql/pglite/contrib/btree_gist");
const { pgcrypto } = require("@electric-sql/pglite/contrib/pgcrypto");

const raiz = path.resolve(__dirname, "..");
const pastaMigracoes = path.join(raiz, "migrations");
const inventario = fs.readFileSync(
  path.join(raiz, "consultas/inventario_permissoes.sql"),
  "utf8",
);
const admin = "00000000-0000-4000-8000-000000000001";
let verificacoes = 0;

const db = new PGlite({ extensions: { btree_gist, pgcrypto } });

function ok(descricao) {
  verificacoes++;
  return descricao;
}

async function comoPapel(papel, usuario, acao) {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
    usuario || "",
  ]);
  await db.exec("set role " + papel);
  try {
    return await acao();
  } finally {
    await db.exec("reset role");
  }
}

async function principal() {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  `);
  for (const nome of fs.readdirSync(pastaMigracoes).sort()) {
    if (nome.endsWith(".sql")) {
      await db.exec(fs.readFileSync(path.join(pastaMigracoes, nome), "utf8"));
    }
  }
  await db.query("insert into auth.users values ($1)", [admin]);
  await db.exec(`
    insert into public.barbeiros(nome) values ('Barbeiro A');
    insert into public.barbeiros(nome, ativo) values ('Inativo', false);
    insert into public.servicos(nome, duracao_minutos, preco, pontos) values ('Corte', 30, 40, 40);
    insert into public.horarios_trabalho(barbeiro_id, dia_semana, horario_inicio, horario_fim)
      select 1, d, '08:00', '20:00' from generate_series(0, 6) d;
  `);
  await db.query(
    "insert into public.perfis(usuario_id, nome, tipo, barbeiro_id, ativo) values ($1, 'Adm', 'admin', null, true)",
    [admin],
  );

  const linhas = (await db.query(inventario)).rows;
  const tabelas = linhas
    .filter((l) => l.tipo === "tabela")
    .map((l) => l.objeto + " | " + l.papel + " | " + l.permissoes);
  assert.deepEqual(
    tabelas,
    [
      "barbeiros | anon | SELECT",
      "barbeiros | authenticated | SELECT",
      "perfis | authenticated | DELETE, INSERT, SELECT, UPDATE",
      "servicos | anon | SELECT",
      "servicos | authenticated | SELECT",
    ],
    ok("inventário de tabelas mostra só o que o site usa"),
  );

  const funcoesAnon = linhas
    .filter((l) => l.tipo === "funcao" && l.papel === "anon")
    .map((l) => l.objeto.replace(/\(.*$/, ""));
  for (const publica of ["criar_agendamento_com_resumo", "listar_horarios_disponiveis"]) {
    assert.ok(funcoesAnon.includes(publica), ok("visitante executa " + publica));
  }
  for (const interna of [
    "criar_agendamento",
    "gerar_codigo_plano",
    "registrar_pagamento_plano",
    "listar_agendamentos_painel_v2",
    "listar_planos_perto_de_vencer",
    "normalizar_telefone_br",
    "desconto_coberto_do_servico",
  ]) {
    assert.ok(!funcoesAnon.includes(interna), ok("visitante não executa " + interna));
  }

  const catalogo = await comoPapel("anon", null, async () => ({
    servicos: (await db.query("select nome from public.servicos")).rows.length,
    barbeiros: (await db.query("select nome from public.barbeiros")).rows.map((r) => r.nome),
  }));
  assert.equal(catalogo.servicos, 1, ok("visitante continua lendo os serviços"));
  assert.deepEqual(
    catalogo.barbeiros,
    ["Barbeiro A"],
    ok("visitante lê só barbeiros ativos (RLS continua valendo)"),
  );

  for (const [sql, descricao] of [
    ["select * from public.clientes", "visitante não lê clientes"],
    ["select * from public.perfis", "visitante não lê perfis"],
    ["truncate public.agendamentos", "visitante não apaga agendamentos com TRUNCATE"],
    ["update public.servicos set preco = 0", "visitante não altera preços"],
    ["delete from public.horarios_trabalho", "visitante não apaga expediente"],
  ]) {
    await assert.rejects(
      () => comoPapel("anon", null, () => db.query(sql)),
      /permission denied/,
      ok(descricao),
    );
  }

  await assert.rejects(
    () => comoPapel("authenticated", admin, () => db.query("truncate public.clientes")),
    /permission denied/,
    ok("equipe também não usa TRUNCATE"),
  );

  const agendado = await comoPapel("anon", null, async () =>
    (
      await db.query(
        `select * from public.criar_agendamento_com_resumo('Cliente fictício',
          '22900000000', 1, 1, timezone('America/Sao_Paulo', now())::date + 1,
          '10:00', 'avulso')`,
      )
    ).rows[0],
  );
  assert.ok(agendado.id, ok("agendamento pelo site continua funcionando"));

  const painel = await comoPapel("authenticated", admin, async () => ({
    perfil: (await db.query("select tipo from public.perfis where usuario_id = $1", [admin])).rows[0],
    agenda: (await db.query("select * from public.listar_agendamentos_painel_v2()")).rows.length,
  }));
  assert.equal(painel.perfil.tipo, "admin", ok("painel continua lendo o perfil"));
  assert.equal(painel.agenda, 1, ok("painel continua listando os agendamentos"));

  await comoPapel("authenticated", admin, () =>
    db.query("select public.atualizar_status_agendamento($1, 'cancelado')", [agendado.id]),
  );
  assert.equal(
    (await db.query("select status from public.agendamentos where id = $1", [agendado.id])).rows[0].status,
    "cancelado",
    ok("painel continua cancelando agendamentos"),
  );

  console.log(`PASS: ${verificacoes} verificações de permissões.`);
}

principal().catch((erro) => {
  console.error(erro);
  process.exit(1);
});
