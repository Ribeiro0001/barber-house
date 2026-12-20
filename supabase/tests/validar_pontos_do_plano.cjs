// Valida a migração 20261219010000_pontos_do_plano.sql em um PostgreSQL
// descartável (PGlite), com dados fictícios: atendimento pelo plano vale os
// pontos cheios do plano; o que está fora do plano é cobrado e não pontua.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");
const { btree_gist } = require("@electric-sql/pglite/contrib/btree_gist");
const { pgcrypto } = require("@electric-sql/pglite/contrib/pgcrypto");

const pastaMigracoes = path.resolve(__dirname, "../migrations");
const admin = "00000000-0000-4000-8000-000000000001";
const barbeiro = "00000000-0000-4000-8000-000000000002";
let verificacoes = 0;
let telefoneSeq = 10;

const db = new PGlite({ extensions: { btree_gist, pgcrypto } });

function ok(descricao) {
  verificacoes++;
  return descricao;
}

async function como(usuario, sql, params = []) {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [usuario]);
  await db.exec("set role authenticated");
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec("reset role");
  }
}

async function idServico(nome) {
  return (await db.query("select id from public.servicos where nome = $1", [nome])).rows[0].id;
}

async function idPlano(codigo) {
  return (await db.query("select id from public.planos where codigo = $1", [codigo])).rows[0].id;
}

// Cria um cliente com o plano pago e um agendamento de hoje cedo, e conclui
// com os adicionais. Devolve pontos e valor gravados.
async function concluir({ plano, servico, categoria = "plano", adicionais = [] }) {
  const telefone = "229000000" + String(telefoneSeq++).padStart(2, "0");
  if (plano) {
    await como(
      admin,
      "select * from public.registrar_pagamento_plano('Cliente', $1, $2, 'pix', true, gen_random_uuid())",
      [telefone, await idPlano(plano)],
    );
  }
  const servicoId = await idServico(servico);
  // Mesmo cálculo do agendamento real: preço do serviço menos o que o plano cobre.
  const preco = (
    await db.query(
      "select s.preco - coalesce(public.desconto_coberto_do_servico(s.id, $2), 0) as preco from public.servicos s where s.id = $1",
      [servicoId, plano ? await idPlano(plano) : null],
    )
  ).rows[0].preco;
  const hoje = (await db.query("select timezone('America/Sao_Paulo', now())::date as d")).rows[0].d;

  // Cada agendamento num horário diferente: o banco recusa horários sobrepostos.
  const minutos = (telefoneSeq - 10) * 30;
  const inicio = String(Math.floor(minutos / 60)).padStart(2, "0") + ":" + String(minutos % 60).padStart(2, "0");

  await db.exec("alter table public.agendamentos disable trigger trg_validar_novo_agendamento");
  const id = (
    await db.query(
      `insert into public.agendamentos(nome_cliente, telefone, barbeiro_id, servico_id, data,
         horario_inicio, horario_fim, duracao_minutos, preco_cobrado, pontos_gerados, categoria, status)
       values ('Cliente', $1, 1, $2, $3, $6::time, $6::time + interval '30 minutes', 30, $4, 0, $5, 'agendado')
       returning id`,
      [telefone, servicoId, hoje, preco, categoria, inicio],
    )
  ).rows[0].id;
  await db.exec("alter table public.agendamentos enable trigger trg_validar_novo_agendamento");

  await como(barbeiro, "select public.concluir_agendamento_com_adicionais($1, $2)", [id, adicionais]);
  const linha = (
    await db.query("select pontos_gerados, preco_cobrado from public.agendamentos where id = $1", [id])
  ).rows[0];
  return { pontos: linha.pontos_gerados, valor: Number(linha.preco_cobrado) };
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
  await db.query("insert into auth.users values ($1), ($2)", [admin, barbeiro]);
  await db.exec(`
    insert into public.barbeiros(nome) values ('Barbeiro');
    insert into public.servicos(nome, duracao_minutos, preco, pontos, agendavel_online) values
      ('Corte', 30, 30, 40, true),
      ('Barba', 30, 20, 20, true),
      ('Sobrancelha', 15, 10, 10, true),
      ('Pezinho', 15, 10, 10, true),
      ('Corte + Barba', 60, 50, 60, true),
      ('Nevou (a partir de)', 120, 100, 0, true);
  `);
  await db.query(
    `insert into public.perfis(usuario_id, nome, tipo, barbeiro_id, ativo) values
      ($1, 'Dono', 'admin', null, true),
      ($2, 'Barbeiro', 'barbeiro', 1, true)`,
    [admin, barbeiro],
  );

  // --- A função: pontos cheios de cada plano ---
  const esperado = { barba: 20, cabelo: 40, cabelo_sobrancelha: 50, cabelo_barba: 60, completo: 70 };
  const planos = (await db.query("select id, codigo from public.planos where ativo")).rows;
  for (const p of planos) {
    const pontos = (
      await db.query("select public.pontos_cobertos_do_servico($1, $2) as p", [await idServico("Nevou (a partir de)"), p.id])
    ).rows[0].p;
    assert.equal(pontos, esperado[p.codigo], ok(`plano ${p.codigo} vale ${esperado[p.codigo]} pontos`));
  }

  // --- Conclusões ---
  let r = await concluir({ plano: "cabelo", servico: "Corte" });
  assert.deepEqual(r, { pontos: 40, valor: 0 }, ok("Cabelo + corte: 40 pontos, nada a cobrar"));

  r = await concluir({ plano: "cabelo", servico: "Corte", adicionais: ["barba"] });
  assert.deepEqual(r, { pontos: 40, valor: 20 }, ok("Cabelo + barba como adicional: barba cobrada, não pontua"));

  r = await concluir({ plano: "cabelo_barba", servico: "Corte + Barba" });
  assert.deepEqual(r, { pontos: 60, valor: 0 }, ok("Cabelo e Barba + corte e barba: 60 pontos"));

  r = await concluir({
    plano: "completo",
    servico: "Nevou (a partir de)",
    adicionais: ["pezinho", "barba", "sobrancelha"],
  });
  assert.deepEqual(
    r,
    { pontos: 70, valor: 110 },
    ok("plano completo + Nevou e adicionais: 70 pontos, cobra Nevou e pezinho (R$ 110)"),
  );

  r = await concluir({ plano: "completo", servico: "Barba" });
  assert.equal(r.pontos, 70, ok("plano completo sempre vale 70, qualquer que seja o serviço agendado"));

  r = await concluir({ servico: "Corte", categoria: "avulso", adicionais: ["barba"] });
  assert.deepEqual(r, { pontos: 0, valor: 50 }, ok("avulso continua com 0 pontos e cobra tudo"));

  // --- Atendimento na hora pelo plano usa a mesma regra ---
  const tel = "22900000099";
  await como(
    admin,
    "select * from public.registrar_pagamento_plano('Na Hora', $1, $2, 'pix', true, gen_random_uuid())",
    [tel, await idPlano("cabelo_barba")],
  );
  const naHora = (
    await como(barbeiro, "select * from public.registrar_atendimento_balcao(null, $1, 'plano', '', $2)", [
      await idServico("Corte"),
      tel,
    ])
  )[0];
  assert.equal(naHora.pontos_gerados, 60, ok("na hora pelo plano Cabelo e Barba: 60 pontos"));

  // --- Plano inexistente não quebra ---
  const semPlano = (await db.query("select public.pontos_cobertos_do_servico(1, -1) as p")).rows[0].p;
  assert.equal(semPlano, 0, ok("plano inexistente vale 0"));

  console.log(`PASS: ${verificacoes} verificações dos pontos do plano.`);
}

principal().catch((erro) => {
  console.error(erro);
  process.exit(1);
});
