// Valida a migração 20261206010000_planos_perto_de_vencer.sql em um
// PostgreSQL descartável (PGlite), com dados fictícios.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");
const { btree_gist } = require("@electric-sql/pglite/contrib/btree_gist");
const { pgcrypto } = require("@electric-sql/pglite/contrib/pgcrypto");

const pastaMigracoes = path.resolve(__dirname, "../migrations");
const barbeiro = "00000000-0000-4000-8000-000000000002";
const semPerfil = "00000000-0000-4000-8000-000000000009";
let verificacoes = 0;
let operacao = 0;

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

async function pagar(nome, telefone) {
  const plano = await db.query(
    "select id from public.planos where codigo = 'cabelo'",
  );
  return comoPapel("authenticated", barbeiro, async () => {
    const r = await db.query(
      "select * from public.registrar_pagamento_plano($1, $2, $3, 'pix', true, $4)",
      [
        nome,
        telefone,
        plano.rows[0].id,
        "10000000-0000-4000-8000-" + String(++operacao).padStart(12, "0"),
      ],
    );
    return r.rows[0];
  });
}

// Muda a validade da assinatura e do pagamento, simulando o passar dos dias.
async function moverValidade(assinaturaId, diasAPartirDeHoje) {
  await db.query(
    `update public.assinaturas set
       data_inicio = timezone('America/Sao_Paulo', now())::date + $2::int - 29,
       data_fim = timezone('America/Sao_Paulo', now())::date + $2::int
     where id = $1`,
    [assinaturaId, diasAPartirDeHoje],
  );
  await db.query(
    `update public.pagamentos_planos set
       vigencia_inicio = timezone('America/Sao_Paulo', now())::date + $2::int - 29,
       vigencia_fim = timezone('America/Sao_Paulo', now())::date + $2::int
     where assinatura_id = $1`,
    [assinaturaId, diasAPartirDeHoje],
  );
}

function listar(usuario = barbeiro) {
  return comoPapel("authenticated", usuario, async () =>
    (await db.query("select * from public.listar_planos_perto_de_vencer()")).rows,
  );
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
  await db.query("insert into auth.users values ($1), ($2)", [barbeiro, semPerfil]);
  await db.exec(`
    insert into public.barbeiros(nome) values ('Barbeiro A');
    insert into public.servicos(nome, duracao_minutos, preco, pontos) values ('Corte', 30, 40, 40);
  `);
  await db.query(
    "insert into public.perfis(usuario_id, nome, tipo, barbeiro_id, ativo) values ($1, 'A', 'barbeiro', 1, true)",
    [barbeiro],
  );

  const venceEm3 = await pagar("Vence Logo", "22900000001");
  const venceu2 = await pagar("Venceu Ontem", "22900000002");
  const longe = await pagar("Ainda Longe", "22900000003");
  const antigo = await pagar("Venceu Faz Tempo", "22900000004");
  await moverValidade(venceEm3.assinatura_id, 3);
  await moverValidade(venceu2.assinatura_id, -2);
  await moverValidade(longe.assinatura_id, 20);
  await moverValidade(antigo.assinatura_id, -10);

  await assert.rejects(
    () =>
      comoPapel("anon", null, () =>
        db.query("select * from public.listar_planos_perto_de_vencer()"),
      ),
    /permission denied/,
    ok("visitante não vê a lista"),
  );

  await assert.rejects(
    () => listar(semPerfil),
    /Usuário não autorizado/,
    ok("usuário sem perfil da equipe não vê a lista"),
  );

  const lista = await listar();
  assert.deepEqual(
    lista.map((l) => [l.nome_cliente, l.dias_restantes]),
    [
      ["Venceu Ontem", -2],
      ["Vence Logo", 3],
    ],
    ok("lista só os que vencem em até 7 dias ou venceram há até 7 dias"),
  );
  assert.equal(lista[1].plano, "Cabelo", ok("traz o nome do plano"));
  assert.equal(Number(lista[1].preco_mensal), 59.9, ok("traz o preço atual"));
  assert.equal(lista[1].telefone, "22900000001", ok("traz o telefone"));

  const renovado = await pagar("Vence Logo", "22900000001");
  assert.equal(
    renovado.renovacao_antecipada,
    true,
    ok("renovação antecipada pelo fluxo normal"),
  );
  assert.deepEqual(
    (await listar()).map((l) => l.nome_cliente),
    ["Venceu Ontem"],
    ok("quem renova sai da lista"),
  );

  await pagar("Venceu Ontem", "22900000002");
  assert.deepEqual(
    await listar(),
    [],
    ok("quem reativa depois de vencer também sai da lista"),
  );

  console.log(`PASS: ${verificacoes} verificações dos planos perto de vencer.`);
}

principal().catch((erro) => {
  console.error(erro);
  process.exit(1);
});
