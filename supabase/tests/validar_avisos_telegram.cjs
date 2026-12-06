// Valida a migração 20261208000000_avisos_telegram.sql em um PostgreSQL
// descartável (PGlite), com dados fictícios.
// O pg_net e o Vault do Supabase são simulados: net.http_post só registra a
// chamada em uma tabela, e nenhuma mensagem real é enviada ao Telegram.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");
const { btree_gist } = require("@electric-sql/pglite/contrib/btree_gist");
const { pgcrypto } = require("@electric-sql/pglite/contrib/pgcrypto");

const pastaMigracoes = path.resolve(__dirname, "../migrations");
const barbeiro = "00000000-0000-4000-8000-000000000002";
const tokenFicticio = "123:TOKEN-FICTICIO";
let verificacoes = 0;
let horarioLivre = 0;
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

function proximoHorario() {
  const n = horarioLivre++;
  return (
    String(8 + Math.floor(n / 2)).padStart(2, "0") + ":" + (n % 2 ? "30" : "00")
  );
}

function agendar({ barbeiroId = 1, categoria = "avulso", codigo = null, horario } = {}) {
  return comoPapel("anon", null, async () => {
    const r = await db.query(
      `select * from public.criar_agendamento_com_resumo(
        'Lucimar', '(22) 98888-7777', $1, 1,
        timezone('America/Sao_Paulo', now())::date + 1, $2::time, $3, $4)`,
      [barbeiroId, horario || proximoHorario(), categoria, codigo],
    );
    return r.rows[0];
  });
}

async function chamadas() {
  return (await db.query("select url, body from net.chamadas order by id")).rows;
}

async function limparChamadas() {
  await db.exec("delete from net.chamadas");
}

async function principal() {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;

    -- Simulação do pg_net: registra a chamada em vez de fazer HTTP.
    create schema net;
    create table net.chamadas(id bigserial primary key, url text, body jsonb);
    create function net.http_post(
      url text, body jsonb default '{}', params jsonb default '{}',
      headers jsonb default '{}', timeout_milliseconds integer default 5000
    ) returns bigint language sql
      as $$ insert into net.chamadas(url, body) values (url, body) returning id $$;

    -- Simulação do Vault do Supabase.
    create schema vault;
    create table vault.segredos(name text primary key, decrypted_secret text);
    create view vault.decrypted_secrets as select name, decrypted_secret from vault.segredos;
  `);

  for (const nome of fs.readdirSync(pastaMigracoes).sort()) {
    if (nome.endsWith(".sql")) {
      await db.exec(fs.readFileSync(path.join(pastaMigracoes, nome), "utf8"));
    }
  }

  await db.query("insert into auth.users values ($1)", [barbeiro]);
  await db.exec(`
    insert into public.barbeiros(nome) values ('Barbeiro A'), ('Barbeiro B');
    insert into public.servicos(nome, duracao_minutos, preco, pontos) values ('Corte', 30, 40, 40);
    insert into public.horarios_trabalho(barbeiro_id, dia_semana, horario_inicio, horario_fim)
      select b, d, '08:00', '20:00' from generate_series(1, 2) b cross join generate_series(0, 6) d;
  `);
  await db.query(
    "insert into public.perfis(usuario_id, nome, tipo, barbeiro_id, ativo) values ($1, 'A', 'barbeiro', 1, true)",
    [barbeiro],
  );

  // Sem destinos e sem token: agenda normalmente e não chama o Telegram.
  assert.ok((await agendar()).id, ok("agendamento funciona sem Telegram configurado"));
  assert.equal((await chamadas()).length, 0, ok("sem destinos, nada é enviado"));

  await db.exec(`
    insert into public.telegram_destinos(chat_id, nome, barbeiro_id) values
      ('chat-a', 'Barbeiro A', 1),
      ('chat-b', 'Barbeiro B', 2),
      ('chat-dono', 'Dono', null);
    insert into public.telegram_destinos(chat_id, nome, barbeiro_id, ativo) values
      ('chat-desligado', 'Desligado', 1, false);
  `);

  // Destinos cadastrados, mas sem token: agenda e não envia.
  assert.ok((await agendar()).id, ok("sem token no Vault, o agendamento continua"));
  assert.equal((await chamadas()).length, 0, ok("sem token, nada é enviado"));

  await db.query(
    "insert into vault.segredos values ('telegram_bot_token', $1)",
    [tokenFicticio],
  );

  const avulso = await agendar({ barbeiroId: 1, horario: "14:00" });
  assert.ok(avulso.id, ok("agendamento avulso criado"));
  const enviados = await chamadas();
  assert.deepEqual(
    enviados.map((c) => c.body.chat_id).sort(),
    ["chat-a", "chat-dono"],
    ok("avisa o barbeiro do agendamento e o dono, não o outro barbeiro nem o desligado"),
  );
  assert.equal(
    enviados[0].url,
    "https://api.telegram.org/bot" + tokenFicticio + "/sendMessage",
    ok("usa a API do Telegram com o token do Vault"),
  );

  const texto = enviados[0].body.text;
  for (const trecho of [
    "Novo agendamento - Barbeiro A",
    "Cliente: Lucimar",
    "Serviço: Corte",
    "Horário: 14:00 às 14:30",
    "Tipo: avulso",
    "Valor: R$ 40,00",
    "WhatsApp: https://wa.me/5522988887777",
  ]) {
    assert.ok(texto.includes(trecho), ok("mensagem contém: " + trecho));
  }
  assert.match(
    texto,
    /Data: (domingo|segunda|terça|quarta|quinta|sexta|sábado), \d{2}\/\d{2}\/\d{4}/,
    ok("mensagem traz o dia da semana e a data"),
  );

  await limparChamadas();
  await assert.rejects(
    () => agendar({ barbeiroId: 1, horario: "14:00" }),
    /ocupado|indisponível/,
    ok("horário ocupado continua recusado"),
  );
  assert.equal(
    (await chamadas()).length,
    0,
    ok("agendamento recusado não gera aviso (a fila é desfeita junto)"),
  );

  // Plano: precisa de pagamento, código e o agendamento pelo plano.
  const plano = await db.query("select id from public.planos where codigo = 'cabelo'");
  const codigo = await comoPapel("authenticated", barbeiro, async () => {
    await db.query(
      "select * from public.registrar_pagamento_plano('Lucimar', '22988887777', $1, 'pix', true, $2)",
      [plano.rows[0].id, "10000000-0000-4000-8000-" + String(++operacao).padStart(12, "0")],
    );
    return (await db.query("select codigo from public.gerar_codigo_plano('22988887777')")).rows[0].codigo;
  });

  await limparChamadas();
  const errado = await agendar({ categoria: "plano", codigo: codigo === "000000" ? "111111" : "000000" });
  assert.ok(errado.erro, ok("código errado é recusado"));
  assert.equal((await chamadas()).length, 0, ok("código errado não gera aviso"));

  const pelo_plano = await agendar({ categoria: "plano", codigo });
  assert.ok(pelo_plano.id, ok("agendamento pelo plano criado"));
  assert.ok(
    (await chamadas())[0].body.text.includes("Tipo: plano Cabelo"),
    ok("mensagem do plano mostra o nome do plano"),
  );

  // Falha no envio (pg_net com erro) não pode impedir o agendamento.
  await db.exec(`
    create or replace function net.http_post(
      url text, body jsonb default '{}', params jsonb default '{}',
      headers jsonb default '{}', timeout_milliseconds integer default 5000
    ) returns bigint language plpgsql
      as $$ begin raise exception 'Telegram fora do ar (simulado)'; end $$;
  `);
  const comFalha = await agendar();
  assert.ok(comFalha.id, ok("erro no envio não impede o agendamento"));
  assert.equal(
    (await db.query("select count(*)::int as n from public.agendamentos where id = $1", [comFalha.id])).rows[0].n,
    1,
    ok("agendamento com falha no aviso fica gravado"),
  );

  await assert.rejects(
    () => comoPapel("anon", null, () => db.query("select * from public.telegram_destinos")),
    /permission denied/,
    ok("visitante não vê os chats do Telegram"),
  );
  await assert.rejects(
    () => comoPapel("authenticated", barbeiro, () => db.query("select * from public.telegram_destinos")),
    /permission denied/,
    ok("equipe pelo site também não vê os chats"),
  );
  await assert.rejects(
    () => comoPapel("anon", null, () => db.query("select public.enviar_telegram('x', 'spam')")),
    /permission denied/,
    ok("visitante não consegue mandar mensagens pelo bot"),
  );
  await assert.rejects(
    () => comoPapel("authenticated", barbeiro, () => db.query("select public.texto_aviso_agendamento(1)")),
    /permission denied/,
    ok("equipe pelo site não lê o texto de agendamentos por esta função"),
  );

  console.log(`PASS: ${verificacoes} verificações dos avisos no Telegram.`);
}

principal().catch((erro) => {
  console.error(erro);
  process.exit(1);
});
