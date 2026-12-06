// Valida a migração 20261206000000_codigo_do_plano.sql em um PostgreSQL
// descartável (PGlite), com dados fictícios.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");
const { btree_gist } = require("@electric-sql/pglite/contrib/btree_gist");
const { pgcrypto } = require("@electric-sql/pglite/contrib/pgcrypto");

const pastaMigracoes = path.resolve(__dirname, "../migrations");
const barbeiro = "00000000-0000-4000-8000-000000000002";
const telefone = "22988887777";
let verificacoes = 0;
let operacao = 0;
let horarioLivre = 0;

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

function proximoHorario() {
  const n = horarioLivre++;
  return (
    String(8 + Math.floor(n / 2)).padStart(2, "0") + ":" + (n % 2 ? "30" : "00")
  );
}

async function agendar(categoria, tel, codigo) {
  return comoPapel("anon", null, async () => {
    const r = await db.query(
      `select * from public.criar_agendamento_com_resumo(
        'Cliente fictício', $1, 1, 1,
        timezone('America/Sao_Paulo', now())::date + 1, $2::time, $3, $4)`,
      [tel, proximoHorario(), categoria, codigo],
    );
    return r.rows[0];
  });
}

function gerarCodigo(tel, somenteSeAusente = false) {
  return comoPapel("authenticated", barbeiro, async () => {
    const r = await db.query(
      "select * from public.gerar_codigo_plano($1, $2)",
      [tel, somenteSeAusente],
    );
    return r.rows[0];
  });
}

async function preparar() {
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

  await db.query("insert into auth.users values ($1)", [barbeiro]);
  await db.exec(`
    insert into public.barbeiros(nome) values ('Barbeiro A');
    insert into public.servicos(nome, duracao_minutos, preco, pontos)
      values ('Corte', 30, 40, 40);
    insert into public.horarios_trabalho(barbeiro_id, dia_semana, horario_inicio, horario_fim)
      select 1, d, '08:00', '20:00' from generate_series(0, 6) d;
  `);
  await db.query(
    "insert into public.perfis(usuario_id, nome, tipo, barbeiro_id, ativo) values ($1, 'A', 'barbeiro', 1, true)",
    [barbeiro],
  );

  const plano = await db.query(
    "select id from public.planos where codigo = 'cabelo'",
  );
  await comoPapel("authenticated", barbeiro, () =>
    db.query(
      "select * from public.registrar_pagamento_plano('Cliente fictício', $1, $2, 'pix', true, $3)",
      [
        "+55 (22) 98888-7777",
        plano.rows[0].id,
        "10000000-0000-4000-8000-" + String(++operacao).padStart(12, "0"),
      ],
    ),
  );
}

async function principal() {
  await preparar();

  await assert.rejects(
    () =>
      comoPapel("anon", null, () =>
        db.query(
          `select * from public.criar_agendamento('X', $1, 1, 1,
            current_date + 1, '10:00', 'plano')`,
          [telefone],
        ),
      ),
    /permission denied/,
    ok("visitante não chama mais a função interna sem código"),
  );

  await assert.rejects(
    () => comoPapel("anon", null, () => db.query("select public.gerar_codigo_plano($1)", [telefone])),
    /permission denied/,
    ok("visitante não gera código"),
  );

  await assert.rejects(
    () => comoPapel("anon", null, () => db.query("select * from public.tentativas_codigo_plano")),
    /permission denied/,
    ok("visitante não lê as tentativas"),
  );

  const semCodigoAinda = await agendar("plano", telefone, "123456");
  assert.match(
    semCodigoAinda.erro,
    /Telefone ou código do plano inválido/,
    ok("cliente sem código gerado não agenda pelo plano"),
  );

  const gerado = await gerarCodigo(telefone, true);
  assert.match(gerado.codigo, /^\d{6}$/, ok("código de 6 dígitos gerado"));
  assert.equal(gerado.nome_cliente, "Cliente fictício", ok("nome devolvido"));

  assert.equal(
    await gerarCodigo(telefone, true),
    undefined,
    ok("geração automática não troca código existente"),
  );

  const salvo = await db.query(
    "select codigo_plano_hash from public.clientes where id = 1",
  );
  assert.ok(
    salvo.rows[0].codigo_plano_hash &&
      !salvo.rows[0].codigo_plano_hash.includes(gerado.codigo),
    ok("banco guarda só o hash, não o código"),
  );

  const errado = gerado.codigo === "000000" ? "111111" : "000000";
  const resultadoErrado = await agendar("plano", telefone, errado);
  const resultadoDesconhecido = await agendar("plano", "21911112222", errado);
  assert.equal(resultadoErrado.id, null, ok("código errado não agenda"));
  assert.equal(
    resultadoErrado.erro,
    resultadoDesconhecido.erro,
    ok("telefone desconhecido e código errado têm a mesma mensagem"),
  );

  const certo = await agendar("plano", "(22) 98888-7777", gerado.codigo);
  assert.ok(certo.id && certo.erro === null, ok("código certo agenda pelo plano"));
  assert.equal(Number(certo.valor_cobrado), 0, ok("desconto do plano aplicado"));

  const zerado = await db.query(
    "select count(*)::int as n from public.tentativas_codigo_plano where telefone = $1",
    [telefone],
  );
  assert.equal(zerado.rows[0].n, 0, ok("acerto limpa as falhas do telefone"));

  for (let i = 0; i < 5; i++) {
    await agendar("plano", telefone, errado);
  }
  const bloqueado = await agendar("plano", telefone, gerado.codigo);
  assert.match(
    bloqueado.erro,
    /Muitas tentativas/,
    ok("5 erros bloqueiam até o código certo"),
  );

  const novo = await gerarCodigo(telefone);
  assert.notEqual(novo.codigo, undefined, ok("equipe gera novo código"));
  if (novo.codigo !== gerado.codigo) {
    assert.match(
      (await agendar("plano", telefone, gerado.codigo)).erro,
      /inválido/,
      ok("código antigo deixa de valer"),
    );
  }
  assert.ok(
    (await agendar("plano", telefone, novo.codigo)).id,
    ok("novo código desbloqueia e agenda"),
  );

  const avulso = await agendar("avulso", "21911112222", null);
  assert.ok(avulso.id && avulso.erro === null, ok("avulso continua sem código"));

  await assert.rejects(
    () => gerarCodigo("21933334444"),
    /Nenhum cliente com este telefone/,
    ok("painel avisa quando o telefone não tem cadastro"),
  );

  console.log(`PASS: ${verificacoes} verificações do código do plano.`);
}

principal().catch((erro) => {
  console.error(erro);
  process.exit(1);
});
