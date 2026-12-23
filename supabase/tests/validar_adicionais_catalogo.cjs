// Valida a migração 20261222000000_adicionais_do_catalogo.sql em um PostgreSQL
// descartável (PGlite), com dados fictícios: adicionais vêm dos serviços
// individuais do catálogo, sem o que o plano cobre e sem o que já está no
// serviço agendado; o que é cobrado usa o preço do catálogo.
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

// Cria um cliente (com o plano pago, se houver) e um agendamento de hoje cedo.
async function criar({ plano, servico, categoria = "plano" }) {
  const telefone = "229000000" + String(telefoneSeq++).padStart(2, "0");
  let assinaturaId = null;
  if (plano) {
    assinaturaId = (await como(
      admin,
      "select * from public.registrar_pagamento_plano('Cliente', $1, $2, 'pix', true, gen_random_uuid())",
      [telefone, await idPlano(plano)],
    ))[0].assinatura_id;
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
         horario_inicio, horario_fim, duracao_minutos, preco_cobrado, pontos_gerados, categoria, status, assinatura_id)
       values ('Cliente', $1, 1, $2, $3, $6::time, $6::time + interval '30 minutes', 30, $4, 0, $5, 'agendado', $7)
       returning id`,
      [telefone, servicoId, hoje, preco, categoria, inicio, assinaturaId],
    )
  ).rows[0].id;
  await db.exec("alter table public.agendamentos enable trigger trg_validar_novo_agendamento");
  return id;
}

// O que a janela de concluir recebe do painel para este agendamento.
async function adicionaisDoPainel(id) {
  const linhas = await como(barbeiro, "select * from public.listar_agendamentos_painel_v2() where id = $1", [id]);
  return linhas[0].precos_adicionais;
}

// Conclui com os adicionais. Devolve pontos e valor gravados.
async function concluir(id, adicionais = []) {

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
      ('Nevou (a partir de)', 120, 100, 0, true),
      ('Reflexo (a partir de)', 60, 80, 0, true),
      ('1 Pente', 30, 15, 0, true),
      ('Pezinho + Sobrancelha', 30, 20, 0, true),
      ('Desativado', 30, 50, 0, true);
    update public.servicos set ativo = false where nome = 'Desativado';
  `);
  await db.query(
    `insert into public.perfis(usuario_id, nome, tipo, barbeiro_id, ativo) values
      ($1, 'Dono', 'admin', null, true),
      ($2, 'Barbeiro', 'barbeiro', 1, true)`,
    [admin, barbeiro],
  );


  const nomes = (lista) => lista.map((a) => a.nome);
  const erro = /Lista de adicionais inválida ou repetida/;

  // --- Lista que a janela recebe ---
  let id = await criar({ servico: "Corte", categoria: "avulso" });
  let lista = await adicionaisDoPainel(id);
  assert.deepEqual(
    nomes(lista),
    ["1 Pente", "Barba", "Nevou (a partir de)", "Pezinho", "Reflexo (a partir de)", "Sobrancelha"],
    ok("avulso de Corte: todos os individuais ativos, menos o próprio Corte, sem combos nem desativados"),
  );
  assert.deepEqual(
    lista.find((a) => a.nome === "Nevou (a partir de)"),
    { codigo: "nevou (a partir de)", nome: "Nevou (a partir de)", preco: 100 },
    ok("cada adicional traz código, nome e preço do catálogo"),
  );
  let r = await concluir(id, ["barba", "nevou (a partir de)"]);
  assert.deepEqual(r, { pontos: 0, valor: 150 }, ok("avulso: cobra Corte + Barba + Nevou (R$ 150)"));

  id = await criar({ plano: "completo", servico: "Nevou (a partir de)" });
  lista = await adicionaisDoPainel(id);
  assert.deepEqual(
    nomes(lista),
    ["1 Pente", "Pezinho", "Reflexo (a partir de)"],
    ok("plano completo + Nevou: some o que o plano cobre (corte, barba, sobrancelha) e o próprio Nevou"),
  );
  r = await concluir(id, ["pezinho", "reflexo (a partir de)"]);
  assert.deepEqual(r, { pontos: 70, valor: 190 }, ok("plano completo + Nevou + pezinho + reflexo: 70 pontos, R$ 190"));

  id = await criar({ plano: "cabelo", servico: "Corte + Barba" });
  lista = await adicionaisDoPainel(id);
  assert.ok(
    !nomes(lista).includes("Corte") && !nomes(lista).includes("Barba"),
    ok("Corte + Barba agendado: Corte e Barba não aparecem como adicional"),
  );

  // --- O banco recusa o que a tela não oferece ---
  id = await criar({ servico: "Corte", categoria: "avulso" });
  await assert.rejects(() => concluir(id, ["pezinho + sobrancelha"]), erro, ok("combo não é aceito como adicional"));
  await assert.rejects(() => concluir(id, ["desativado"]), erro, ok("serviço desativado não é aceito"));
  await assert.rejects(() => concluir(id, ["qualquer coisa"]), erro, ok("nome fora do catálogo não é aceito"));
  await assert.rejects(() => concluir(id, ["barba", "barba"]), erro, ok("adicional repetido não é aceito"));
  await assert.rejects(
    () => concluir(id, ["corte"]),
    /já faz parte do serviço agendado/,
    ok("o próprio serviço agendado não vira adicional"),
  );

  id = await criar({ plano: "cabelo", servico: "Corte" });
  r = await concluir(id, ["barba"]);
  assert.deepEqual(r, { pontos: 40, valor: 20 }, ok("regra antiga continua: Cabelo + barba cobra a barba e vale 40"));

  console.log(`PASS: ${verificacoes} verificações dos adicionais do catálogo.`);
}

principal().catch((erro) => {
  console.error(erro);
  process.exit(1);
});
