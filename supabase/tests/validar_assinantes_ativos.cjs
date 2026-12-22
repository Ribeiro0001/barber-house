// Valida a migração 20261219020000_assinantes_ativos.sql em um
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
    (await db.query("select * from public.listar_assinantes_ativos()")).rows,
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

  const venceEm3 = await pagar("Bruno Vence Logo", "22900000001");
  const longe = await pagar("Ana Ainda Longe", "22900000002");
  const vencido = await pagar("Carlos Venceu", "22900000003");
  const inativo = await pagar("Diego Inativo", "22900000004");
  const cancelado = await pagar("Eva Cancelada", "22900000005");
  const venceHoje = await pagar("Fabio Vence Hoje", "22900000006");
  await moverValidade(venceEm3.assinatura_id, 3);
  await moverValidade(longe.assinatura_id, 20);
  await moverValidade(vencido.assinatura_id, -1);
  await moverValidade(venceHoje.assinatura_id, 0);
  await db.query(
    "update public.clientes set ativo = false where id = (select cliente_id from public.assinaturas where id = $1)",
    [inativo.assinatura_id],
  );
  await db.query("update public.assinaturas set status = 'cancelada' where id = $1", [
    cancelado.assinatura_id,
  ]);

  await assert.rejects(
    () =>
      comoPapel("anon", null, () =>
        db.query("select * from public.listar_assinantes_ativos()"),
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
      ["Ana Ainda Longe", 20],
      ["Bruno Vence Logo", 3],
      ["Fabio Vence Hoje", 0],
    ],
    ok("lista só planos valendo hoje (inclui o que vence hoje), em ordem de nome"),
  );
  assert.ok(
    !lista.some((l) => l.nome_cliente === "Carlos Venceu"),
    ok("plano vencido não aparece"),
  );
  assert.ok(
    !lista.some((l) => l.nome_cliente === "Diego Inativo"),
    ok("cliente desativado não aparece"),
  );
  assert.ok(
    !lista.some((l) => l.nome_cliente === "Eva Cancelada"),
    ok("assinatura cancelada não aparece"),
  );
  assert.equal(lista[0].plano, "Cabelo", ok("traz o nome do plano"));
  assert.equal(lista[0].telefone, "22900000002", ok("traz o telefone"));

  await pagar("Carlos Venceu", "22900000003");
  assert.ok(
    (await listar()).some((l) => l.nome_cliente === "Carlos Venceu"),
    ok("quem renova depois de vencer volta para a lista"),
  );

  console.log(`PASS: ${verificacoes} verificações dos assinantes ativos.`);
}

principal().catch((erro) => {
  console.error(erro);
  process.exit(1);
});
