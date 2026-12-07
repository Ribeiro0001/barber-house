// Valida a migração 20261209000000_balcao_despesas_financeiro.sql em um
// PostgreSQL descartável (PGlite), com dados fictícios.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");
const { btree_gist } = require("@electric-sql/pglite/contrib/btree_gist");
const { pgcrypto } = require("@electric-sql/pglite/contrib/pgcrypto");

const pastaMigracoes = path.resolve(__dirname, "../migrations");
const admin = "00000000-0000-4000-8000-000000000001";
const barbeiroA = "00000000-0000-4000-8000-000000000002";
const barbeiroB = "00000000-0000-4000-8000-000000000003";
const semPerfil = "00000000-0000-4000-8000-000000000009";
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

function como(usuario, sql, params = []) {
  return comoPapel("authenticated", usuario, async () => (await db.query(sql, params)).rows);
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
  await db.query("insert into auth.users values ($1), ($2), ($3), ($4)", [
    admin,
    barbeiroA,
    barbeiroB,
    semPerfil,
  ]);
  await db.exec(`
    insert into public.barbeiros(nome) values ('Barbeiro A'), ('Barbeiro B');
    insert into public.servicos(nome, duracao_minutos, preco, pontos, agendavel_online) values
      ('Corte', 30, 40, 40, true),
      ('Barba', 20, 25, 20, true),
      ('Corte + Barba', 50, 60, 60, false);
  `);
  await db.query(
    `insert into public.perfis(usuario_id, nome, tipo, barbeiro_id, ativo) values
      ($1, 'Dono', 'admin', null, true),
      ($2, 'A', 'barbeiro', 1, true),
      ($3, 'B', 'barbeiro', 2, true)`,
    [admin, barbeiroA, barbeiroB],
  );

  const planoCabelo = (await db.query("select id from public.planos where codigo = 'cabelo'")).rows[0].id;
  await como(
    admin,
    "select * from public.registrar_pagamento_plano('Cliente Plano', '(22) 90000-0001', $1, 'pix', true, '10000000-0000-4000-8000-000000000001')",
    [planoCabelo],
  );

  // --- Permissões básicas ---
  for (const sql of [
    "select * from public.registrar_atendimento_balcao(1, 1, 'avulso')",
    "select * from public.resumo_financeiro(current_date, current_date)",
    "select * from public.listar_despesas(current_date, current_date)",
    "select * from public.despesas",
  ]) {
    await assert.rejects(
      () => comoPapel("anon", null, () => db.query(sql)),
      /permission denied/,
      ok("visitante bloqueado: " + sql.slice(0, 50)),
    );
  }
  await assert.rejects(
    () => como(admin, "select * from public.despesas"),
    /permission denied/,
    ok("nem o dono acessa a tabela despesas direto (só pelas funções)"),
  );
  await assert.rejects(
    () => como(semPerfil, "select * from public.registrar_atendimento_balcao(1, 1, 'avulso')"),
    /Usuário não autorizado/,
    ok("usuário sem perfil não registra atendimento"),
  );

  // --- Balcão: avulso ---
  const avulso = (
    await como(barbeiroA, "select * from public.registrar_atendimento_balcao(null, 1, 'avulso')")
  )[0];
  assert.equal(Number(avulso.preco_cobrado), 40, ok("avulso cobra o preço do serviço"));
  assert.equal(avulso.pontos_gerados, 0, ok("avulso não gera pontos"));
  assert.equal(avulso.nome_cliente, null, ok("nome é opcional no avulso"));

  await assert.rejects(
    () => como(barbeiroA, "select * from public.registrar_atendimento_balcao(null, 1, 'avulso')"),
    /acabou de ser registrado/,
    ok("toque duplo não registra duas vezes"),
  );

  await assert.rejects(
    () => como(barbeiroA, "select * from public.registrar_atendimento_balcao(2, 2, 'avulso')"),
    /feitos por você/,
    ok("barbeiro não registra no nome de outro"),
  );

  const doDono = (
    await como(admin, "select * from public.registrar_atendimento_balcao(2, 3, 'avulso', 'João')")
  )[0];
  assert.equal(Number(doDono.preco_cobrado), 60, ok("serviço fora do site pode ser registrado no balcão"));

  await assert.rejects(
    () => como(admin, "select * from public.registrar_atendimento_balcao(null, 1, 'avulso')"),
    /barbeiro ativo/,
    ok("dono precisa escolher o barbeiro"),
  );

  // --- Balcão: plano ---
  const previa = await como(admin, "select * from public.consultar_plano_cliente('22900000001', 3)");
  assert.equal(previa[0].cliente_nome, "Cliente Plano", ok("prévia mostra o titular do plano"));
  assert.equal(previa[0].plano_nome, "Cabelo", ok("prévia mostra o plano"));
  assert.equal(Number(previa[0].valor_a_cobrar), 20, ok("prévia: Cabelo cobre o corte, cobra só a barba"));
  assert.deepEqual(
    await como(admin, "select * from public.consultar_plano_cliente('22988887777', 1)"),
    [],
    ok("telefone sem plano não traz nada"),
  );

  const plano = (
    await como(
      barbeiroB,
      "select * from public.registrar_atendimento_balcao(null, 1, 'plano', '', '+55 22 90000-0001')",
    )
  )[0];
  assert.equal(Number(plano.preco_cobrado), 0, ok("corte pelo plano sai de graça"));
  assert.equal(plano.pontos_gerados, 40, ok("corte pelo plano gera pontos"));
  assert.equal(plano.nome_cliente, "Cliente Plano", ok("usa o nome do titular quando vazio"));
  assert.equal(plano.plano_nome, "Cabelo", ok("devolve o nome do plano"));

  await assert.rejects(
    () => como(barbeiroB, "select * from public.registrar_atendimento_balcao(null, 1, 'plano', 'X', '22988887777')"),
    /Nenhum plano válido/,
    ok("telefone sem plano é recusado"),
  );
  await assert.rejects(
    () => como(barbeiroB, "select * from public.registrar_atendimento_balcao(null, 1, 'plano')"),
    /Informe o WhatsApp/,
    ok("plano exige telefone"),
  );

  const ranking = await como(barbeiroB, "select * from public.listar_ranking_pontos()");
  assert.equal(
    Number(ranking.find((r) => r.barbeiro_nome === "Barbeiro B").total_pontos),
    40,
    ok("atendimento de plano no balcão entra no ranking"),
  );

  // --- Lista e desfazer ---
  const hoje = (await db.query("select timezone('America/Sao_Paulo', now())::date as d")).rows[0].d;
  const listaA = await como(barbeiroA, "select * from public.listar_atendimentos_balcao($1)", [hoje]);
  assert.equal(listaA.length, 1, ok("barbeiro vê só os seus"));
  const listaDono = await como(admin, "select * from public.listar_atendimentos_balcao($1)", [hoje]);
  assert.equal(listaDono.length, 3, ok("dono vê todos"));

  await assert.rejects(
    () => como(barbeiroA, "select public.desfazer_atendimento_balcao($1)", [plano.atendimento_id]),
    /Só dá para desfazer/,
    ok("barbeiro não desfaz atendimento de outro"),
  );
  await db.query("update public.atendimentos set realizado_em = now() - interval '2 days' where id = $1", [
    doDono.atendimento_id,
  ]);
  await assert.rejects(
    () => como(admin, "select public.desfazer_atendimento_balcao($1)", [doDono.atendimento_id]),
    /Só dá para desfazer/,
    ok("não desfaz atendimento de outro dia"),
  );
  await db.query("update public.atendimentos set realizado_em = now() where id = $1", [doDono.atendimento_id]);

  // --- Despesas ---
  await assert.rejects(
    () => como(barbeiroA, "select public.salvar_despesa(null, current_date, 'Luz', 'contas', 100)"),
    /Somente o dono/,
    ok("barbeiro não lança despesa"),
  );
  await assert.rejects(
    () => como(barbeiroA, "select * from public.listar_despesas(current_date, current_date)"),
    /Somente o dono/,
    ok("barbeiro não vê despesas"),
  );
  await assert.rejects(
    () => como(admin, "select public.salvar_despesa(null, $1, 'Luz', 'contas', 0)", [hoje]),
    /maior que zero/,
    ok("valor zero é recusado"),
  );
  await assert.rejects(
    () => como(admin, "select public.salvar_despesa(null, $1, 'Luz', 'cerveja', 10)", [hoje]),
    /categoria/,
    ok("categoria desconhecida é recusada"),
  );
  const luz = (await como(admin, "select public.salvar_despesa(null, $1, ' Conta de luz ', 'contas', 150.555) as id", [hoje]))[0].id;
  const aluguel = (await como(admin, "select public.salvar_despesa(null, $1, 'Aluguel', 'aluguel', 800) as id", [hoje]))[0].id;
  await como(admin, "select public.salvar_despesa($1, $2, 'Aluguel do salão', 'aluguel', 900)", [aluguel, hoje]);
  let despesas = await como(admin, "select * from public.listar_despesas($1, $1)", [hoje]);
  assert.equal(despesas.length, 2, ok("dono lista as despesas"));
  assert.equal(
    despesas.find((d) => d.id === aluguel).descricao,
    "Aluguel do salão",
    ok("dono edita despesa"),
  );
  assert.equal(
    Number(despesas.find((d) => d.id === luz).valor),
    150.56,
    ok("valor arredondado para centavos e descrição sem espaços sobrando"),
  );
  await assert.rejects(
    () => como(barbeiroA, "select public.excluir_despesa($1)", [luz]),
    /Somente o dono/,
    ok("barbeiro não exclui despesa"),
  );

  // --- Resumo financeiro ---
  await assert.rejects(
    () => como(barbeiroA, "select public.resumo_financeiro($1, $1)", [hoje]),
    /Somente o dono/,
    ok("barbeiro não vê o financeiro"),
  );
  const resumo = (await como(admin, "select public.resumo_financeiro($1, $1) as r", [hoje]))[0].r;
  assert.equal(Number(resumo.servicos_avulsos), 100, ok("soma serviços avulsos (40 + 60)"));
  assert.equal(Number(resumo.servicos_plano), 0, ok("soma o que o cliente de plano pagou a mais"));
  assert.equal(Number(resumo.planos_recebidos), 59.9, ok("soma pagamentos de planos"));
  assert.equal(Number(resumo.qtd_balcao), 3, ok("conta atendimentos de balcão"));
  assert.equal(Number(resumo.despesas), 1050.56, ok("soma despesas"));
  assert.equal(Number(resumo.entradas), 159.9, ok("entradas = serviços + planos"));
  assert.equal(Number(resumo.saldo), -890.66, ok("saldo = entradas - despesas"));
  assert.equal(resumo.por_barbeiro.length, 2, ok("separa por barbeiro"));
  assert.equal(resumo.despesas_por_categoria[0].categoria, "aluguel", ok("despesas por categoria, maior primeiro"));
  await assert.rejects(
    () => como(admin, "select public.resumo_financeiro('2026-01-01', '2027-06-01')"),
    /até 1 ano/,
    ok("período limitado a 1 ano"),
  );

  await como(admin, "select public.excluir_despesa($1)", [luz]);
  despesas = await como(admin, "select * from public.listar_despesas($1, $1)", [hoje]);
  assert.equal(despesas.length, 1, ok("dono exclui despesa"));

  await como(admin, "select public.desfazer_atendimento_balcao($1)", [doDono.atendimento_id]);
  const depois = (await como(admin, "select public.resumo_financeiro($1, $1) as r", [hoje]))[0].r;
  assert.equal(Number(depois.servicos_avulsos), 40, ok("desfazer tira o valor do financeiro"));

  console.log(`PASS: ${verificacoes} verificações de balcão, despesas e financeiro.`);
}

principal().catch((erro) => {
  console.error(erro);
  process.exit(1);
});
