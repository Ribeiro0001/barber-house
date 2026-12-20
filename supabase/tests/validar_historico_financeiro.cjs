// Valida a migração 20261219000000_historico_financeiro.sql em um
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
let verificacoes = 0;

const db = new PGlite({ extensions: { btree_gist, pgcrypto } });

function ok(descricao) {
  verificacoes++;
  return descricao;
}

async function comoPapel(papel, usuario, acao) {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [usuario || ""]);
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
  await db.query("insert into auth.users values ($1), ($2)", [admin, barbeiroA]);
  await db.exec(`
    insert into public.barbeiros(nome) values ('Barbeiro A');
    insert into public.servicos(nome, duracao_minutos, preco, pontos, agendavel_online) values
      ('Corte', 30, 40, 40, true);
  `);
  await db.query(
    `insert into public.perfis(usuario_id, nome, tipo, barbeiro_id, ativo) values
      ($1, 'Dono', 'admin', null, true),
      ($2, 'Ana', 'barbeiro', 1, true)`,
    [admin, barbeiroA],
  );
  const hoje = (await db.query("select timezone('America/Sao_Paulo', now())::date as d")).rows[0].d;

  // --- Permissões ---
  await assert.rejects(
    () => comoPapel("anon", null, () => db.query("select * from public.listar_lancamentos_financeiro(current_date, current_date)")),
    /permission denied/,
    ok("visitante não vê o histórico"),
  );
  await assert.rejects(
    () => como(barbeiroA, "select * from public.listar_lancamentos_financeiro(current_date, current_date)"),
    /Somente o dono/,
    ok("barbeiro não vê o histórico"),
  );
  await assert.rejects(
    () => como(admin, "select * from public.listar_lancamentos_financeiro(current_date, current_date - 1)"),
    /período/,
    ok("período invertido é recusado"),
  );

  // --- Lançamentos de cada tipo ---
  const planoCabelo = (await db.query("select id from public.planos where codigo = 'cabelo'")).rows[0].id;
  await como(
    admin,
    "select * from public.registrar_pagamento_plano('Cliente Plano', '(22) 90000-0001', $1, 'pix', true, '10000000-0000-4000-8000-000000000001')",
    [planoCabelo],
  );
  await como(barbeiroA, "select * from public.registrar_atendimento_balcao(null, 1, 'avulso', 'João')");
  await como(admin, "select * from public.salvar_despesa(null, $1, 'Água', 'produtos', 5)", [hoje]);

  // Agendamento de hoje (cedo) concluído pelo barbeiro: o trigger deve guardar quem concluiu.
  await db.exec("alter table public.agendamentos disable trigger trg_validar_novo_agendamento");
  const agendamento = (
    await db.query(
      `insert into public.agendamentos(nome_cliente, telefone, barbeiro_id, servico_id, data,
         horario_inicio, horario_fim, duracao_minutos, preco_cobrado, pontos_gerados, categoria, status)
       values ('Maria', '22900000002', 1, 1, $1, '00:00', '00:30', 30, 40, 0, 'avulso', 'agendado')
       returning id`,
      [hoje],
    )
  ).rows[0].id;
  await db.exec("alter table public.agendamentos enable trigger trg_validar_novo_agendamento");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [barbeiroA]);
  await db.query("update public.agendamentos set status = 'concluido' where id = $1", [agendamento]);
  const concluido = (
    await db.query("select registrado_por from public.atendimentos where agendamento_id = $1", [agendamento])
  ).rows[0];
  assert.equal(concluido.registrado_por, barbeiroA, ok("conclusão guarda quem concluiu"));

  const lista = await como(admin, "select * from public.listar_lancamentos_financeiro($1, $1)", [hoje]);
  const porTipo = (tipo) => lista.filter((l) => l.tipo === tipo);

  assert.equal(lista.length, 4, ok("traz os 4 lançamentos do dia"));
  assert.equal(porTipo("pagamento_plano").length, 1, ok("traz o pagamento do plano"));
  assert.equal(porTipo("pagamento_plano")[0].registrado_por, "Dono", ok("pagamento mostra quem registrou"));
  assert.equal(porTipo("pagamento_plano")[0].cliente, "Cliente Plano", ok("pagamento mostra o cliente"));
  assert.equal(porTipo("pagamento_plano")[0].forma_pagamento, "pix", ok("pagamento mostra a forma"));
  assert.equal(porTipo("pagamento_plano")[0].descricao, "Cabelo", ok("pagamento mostra o plano"));

  const naHora = porTipo("avulso").find((l) => l.origem === "na_hora");
  const agendado = porTipo("avulso").find((l) => l.origem === "agendamento");
  assert.equal(naHora.registrado_por, "Ana", ok("na hora mostra quem registrou"));
  assert.equal(naHora.cliente, "João", ok("na hora mostra o cliente"));
  assert.equal(naHora.barbeiro, "Barbeiro A", ok("na hora mostra o barbeiro"));
  assert.equal(agendado.registrado_por, "Ana", ok("agendamento concluído mostra quem concluiu"));
  assert.equal(Number(agendado.valor), 40, ok("valor do atendimento"));

  assert.equal(porTipo("despesa")[0].registrado_por, "Dono", ok("despesa mostra quem lançou"));
  assert.equal(porTipo("despesa")[0].categoria, "produtos", ok("despesa mostra a categoria"));

  // A lista bate com os totais do resumo.
  const resumo = (await como(admin, "select public.resumo_financeiro($1, $1) as r", [hoje]))[0].r;
  const soma = (tipo) => porTipo(tipo).reduce((t, l) => t + Number(l.valor), 0);
  assert.equal(soma("avulso"), Number(resumo.servicos_avulsos), ok("soma dos avulsos bate com o resumo"));
  assert.equal(soma("pagamento_plano"), Number(resumo.planos_recebidos), ok("soma dos planos bate com o resumo"));
  assert.equal(soma("despesa"), Number(resumo.despesas), ok("soma das despesas bate com o resumo"));

  // Atendimento antigo sem quem registrou continua aparecendo.
  await db.query("update public.atendimentos set registrado_por = null where agendamento_id = $1", [agendamento]);
  const antigo = (await como(admin, "select * from public.listar_lancamentos_financeiro($1, $1)", [hoje])).find(
    (l) => l.origem === "agendamento",
  );
  assert.equal(antigo.registrado_por, null, ok("lançamento antigo aparece sem nome"));

  // Fora do período não aparece.
  const ontem = await como(admin, "select * from public.listar_lancamentos_financeiro($1::date - 1, $1::date - 1)", [hoje]);
  assert.equal(ontem.length, 0, ok("outro dia não traz nada"));

  console.log(`PASS: ${verificacoes} verificações do histórico do financeiro.`);
}

principal().catch((erro) => {
  console.error(erro);
  process.exit(1);
});
