// Valida a migração 20261205000000_impedir_conflitos_agenda.sql em um
// PostgreSQL descartável (PGlite), com dados fictícios.
// Observação: o PGlite usa uma única conexão, então este teste simula a
// corrida desligando o trigger de validação; ele não abre duas conexões reais.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");
const { btree_gist } = require("@electric-sql/pglite/contrib/btree_gist");
const { pgcrypto } = require("@electric-sql/pglite/contrib/pgcrypto");

const root = path.resolve(__dirname, "..");
const pastaMigracoes = path.join(root, "migrations");
const novaMigracao = "20261205000000_impedir_conflitos_agenda.sql";
const admin = "00000000-0000-4000-8000-000000000001";
let verificacoes = 0;

function ok(descricao) {
  verificacoes++;
  return descricao;
}

async function criarBanco({ incluirNova }) {
  const db = new PGlite({ extensions: { btree_gist, pgcrypto } });
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  `);

  const arquivos = fs
    .readdirSync(pastaMigracoes)
    .filter((nome) => nome.endsWith(".sql"))
    .sort()
    .filter((nome) => incluirNova || nome !== novaMigracao);

  for (const nome of arquivos) {
    await db.exec(fs.readFileSync(path.join(pastaMigracoes, nome), "utf8"));
  }

  await db.query("insert into auth.users values ($1)", [admin]);
  await db.exec(`
    insert into public.barbeiros(nome) values ('Barbeiro A'), ('Barbeiro B');
    insert into public.servicos(nome, duracao_minutos, preco, pontos)
      values ('Corte', 30, 30, 0);
    insert into public.horarios_trabalho(barbeiro_id, dia_semana, horario_inicio, horario_fim)
      select b, d, '08:00', '20:00'
      from generate_series(1, 2) b cross join generate_series(0, 6) d;
  `);
  await db.query(
    "insert into public.perfis(usuario_id, nome, tipo, barbeiro_id, ativo) values ($1, 'Adm', 'admin', null, true)",
    [admin],
  );
  return db;
}

async function comoPapel(db, papel, usuario, acao) {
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

function agendar(db, barbeiro, horario) {
  return comoPapel(db, "anon", null, async () => {
    const r = await db.query(
      `select * from public.criar_agendamento_com_resumo(
        'Cliente fictício', '22900000000', $1, 1,
        timezone('America/Sao_Paulo', now())::date + 1, $2::time, 'avulso')`,
      [barbeiro, horario],
    );
    return r.rows[0];
  });
}

// Inserção direta, sem o trigger de validação: simula duas confirmações
// simultâneas que passariam juntas pela verificação do trigger.
async function inserirSemTrigger(db, barbeiro, inicio, fim) {
  await db.exec(
    "alter table public.agendamentos disable trigger trg_validar_novo_agendamento",
  );
  try {
    await db.query(
      `insert into public.agendamentos(nome_cliente, telefone, barbeiro_id, servico_id,
        data, horario_inicio, horario_fim, duracao_minutos, preco_cobrado,
        pontos_gerados, categoria, status)
       values ('Corrida', '22900000001', $1, 1,
        timezone('America/Sao_Paulo', now())::date + 1, $2::time, $3::time,
        30, 30, 0, 'avulso', 'agendado')`,
      [barbeiro, inicio, fim],
    );
  } finally {
    await db.exec(
      "alter table public.agendamentos enable trigger trg_validar_novo_agendamento",
    );
  }
}

async function principal() {
  const db = await criarBanco({ incluirNova: true });

  const restricao = await db.query(
    "select 1 from pg_constraint where conname = 'agendamentos_sem_sobreposicao'",
  );
  assert.equal(restricao.rows.length, 1, ok("restrição de exclusão criada"));

  const primeiro = await agendar(db, 1, "10:00");
  assert.ok(primeiro.id, ok("agendamento válido é aceito"));

  await assert.rejects(
    () => agendar(db, 1, "10:00"),
    /ocupado|indisponível/,
    ok("mesmo horário é recusado com mensagem amigável"),
  );

  await assert.rejects(
    () => agendar(db, 1, "09:45"),
    /ocupado|indisponível/,
    ok("sobreposição parcial é recusada"),
  );

  assert.ok(
    (await agendar(db, 1, "10:30")).id,
    ok("horário vizinho (termina quando o outro começa) é aceito"),
  );

  assert.ok(
    (await agendar(db, 2, "10:00")).id,
    ok("outro barbeiro no mesmo horário é aceito"),
  );

  await assert.rejects(
    () => inserirSemTrigger(db, 1, "10:10", "10:40"),
    (erro) => erro.code === "23P01",
    ok("restrição do banco recusa sobreposição mesmo sem o trigger"),
  );

  await comoPapel(db, "authenticated", admin, () =>
    db.query("select public.atualizar_status_agendamento($1, 'cancelado')", [
      primeiro.id,
    ]),
  );
  assert.ok(
    (await agendar(db, 1, "10:00")).id,
    ok("cancelamento libera o horário"),
  );

  await assert.rejects(
    () =>
      db.query(
        `insert into public.bloqueios(barbeiro_id, data, horario_inicio, horario_fim, motivo)
         values (1, timezone('America/Sao_Paulo', now())::date + 1, '10:15', '11:00', 'Teste')`,
      ),
    /Existem agendamentos nesse período/,
    ok("bloqueio sobre agendamento é recusado pelo trigger"),
  );

  await assert.rejects(
    () =>
      db.query(
        `insert into public.bloqueios(barbeiro_id, data, dia_inteiro, horario_inicio, horario_fim, motivo)
         values (1, timezone('America/Sao_Paulo', now())::date + 1, true, '00:00', '23:59:59', 'Folga')`,
      ),
    /Existem agendamentos nesse período/,
    ok("bloqueio de dia inteiro sobre agendamento é recusado"),
  );

  const bloqueioId = await comoPapel(db, "authenticated", admin, async () => {
    const r = await db.query(
      `select public.criar_bloqueio(1, timezone('America/Sao_Paulo', now())::date + 1,
        false, '15:00', '16:00', 'Almoço') as id`,
    );
    return r.rows[0].id;
  });
  assert.ok(bloqueioId, ok("bloqueio em período livre continua funcionando"));

  await assert.rejects(
    () => agendar(db, 1, "15:00"),
    /indisponível/,
    ok("agendamento dentro do bloqueio continua recusado"),
  );

  const horarios = await comoPapel(db, "anon", null, async () =>
    (
      await db.query(
        `select horario::text from public.listar_horarios_disponiveis(1, 1,
          timezone('America/Sao_Paulo', now())::date + 1)`,
      )
    ).rows.map((linha) => linha.horario.slice(0, 5)),
  );
  assert.ok(
    !horarios.includes("10:00") &&
      !horarios.includes("15:00") &&
      horarios.includes("11:00"),
    ok("lista de horários livres exclui ocupados e bloqueados"),
  );

  await db.close();

  // Banco que já tem uma sobreposição: a migração deve parar sem aplicar nada.
  const legado = await criarBanco({ incluirNova: false });
  await inserirSemTrigger(legado, 1, "09:00", "09:30");
  await inserirSemTrigger(legado, 1, "09:15", "09:45");
  await assert.rejects(
    () =>
      legado.exec(
        fs.readFileSync(path.join(pastaMigracoes, novaMigracao), "utf8"),
      ),
    /1 pares de agendamentos sobrepostos/,
    ok("migração para quando já existem sobreposições"),
  );
  await legado.exec("rollback");
  const semRestricao = await legado.query(
    "select 1 from pg_constraint where conname = 'agendamentos_sem_sobreposicao'",
  );
  assert.equal(
    semRestricao.rows.length,
    0,
    ok("nada é aplicado quando a migração para"),
  );
  await legado.close();

  console.log(
    `PASS: ${verificacoes} verificações de conflitos de horário e bloqueios.`,
  );
}

principal().catch((erro) => {
  console.error(erro);
  process.exit(1);
});
