// Aba "Financeiro" (só o dono): resumo do período e despesas.
// Quem decide o acesso é o banco: as funções recusam quem não é admin.

const campoFinanceiroInicio = document.getElementById("financeiro-inicio");
const campoFinanceiroFim = document.getElementById("financeiro-fim");
const mensagemFinanceiro = document.getElementById("mensagem-financeiro");
const finEntradas = document.getElementById("fin-entradas");
const finDespesas = document.getElementById("fin-despesas");
const finSaldo = document.getElementById("fin-saldo");
const finDetalhes = document.getElementById("fin-detalhes");
const finBarbeiros = document.getElementById("fin-barbeiros");
const finCategorias = document.getElementById("fin-categorias");

const formularioDespesa = document.getElementById("form-despesa");
const tituloDespesa = document.getElementById("titulo-despesa");
const campoDespesaData = document.getElementById("despesa-data");
const campoDespesaCategoria = document.getElementById("despesa-categoria");
const campoDespesaDescricao = document.getElementById("despesa-descricao");
const campoDespesaValor = document.getElementById("despesa-valor");
const botaoSalvarDespesa = document.getElementById("salvar-despesa");
const botaoCancelarEdicaoDespesa = document.getElementById("cancelar-edicao-despesa");
const mensagemDespesa = document.getElementById("mensagem-despesa");
const listaDespesas = document.getElementById("lista-despesas");

const moedaFinanceiro = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const nomesCategorias = {
  aluguel: "Aluguel",
  produtos: "Produtos",
  contas: "Contas",
  equipamentos: "Equipamentos e manutenção",
  equipe: "Pagamento da equipe",
  outros: "Outros",
};

let despesaEmEdicao = null;
let salvandoDespesa = false;
let versaoFinanceiro = 0;

function textoData(data) {
  return [
    data.getFullYear(),
    String(data.getMonth() + 1).padStart(2, "0"),
    String(data.getDate()).padStart(2, "0"),
  ].join("-");
}

function definirPeriodo(tipo) {
  const agora = new Date();
  let inicio = new Date(agora.getFullYear(), agora.getMonth(), 1);
  let fim = new Date(agora.getFullYear(), agora.getMonth() + 1, 0);

  if (tipo === "hoje") {
    inicio = agora;
    fim = agora;
  } else if (tipo === "mes-passado") {
    inicio = new Date(agora.getFullYear(), agora.getMonth() - 1, 1);
    fim = new Date(agora.getFullYear(), agora.getMonth(), 0);
  }

  campoFinanceiroInicio.value = textoData(inicio);
  campoFinanceiroFim.value = textoData(fim);

  document.querySelectorAll("[data-periodo]").forEach(function (botao) {
    botao.setAttribute("aria-pressed", String(botao.dataset.periodo === tipo));
  });
}

// "1.234,56", "150,5" ou "80" viram número; texto inválido vira NaN.
function lerValorEmReais(texto) {
  let limpo = String(texto || "").replace(/[R$\s]/g, "");

  if (limpo.includes(",")) {
    limpo = limpo.replace(/\./g, "").replace(",", ".");
  }

  return /^\d+(\.\d{1,2})?$/.test(limpo) ? Number(limpo) : NaN;
}

function textoErroFinanceiro(erro) {
  const texto = erro && erro.message ? erro.message : "";

  if (/dono|período|despesa|categoria|valor|data|Descreva/i.test(texto)) {
    return texto;
  }

  return "Não foi possível carregar agora. Confira a internet e tente de novo.";
}

// Linha do resumo. Com "lancamentos", a linha vira um <details>: tocar
// nela abre a lista do que entrou naquele total e quem registrou cada item.
function itemLista(rotulo, valor, extra, lancamentos) {
  const li = document.createElement("li");
  const nome = document.createElement("span");
  const numero = document.createElement("strong");

  nome.textContent = rotulo;
  if (extra) {
    const detalhe = document.createElement("small");

    detalhe.textContent = extra;
    nome.appendChild(document.createElement("br"));
    nome.appendChild(detalhe);
  }
  numero.textContent = valor;

  if (!lancamentos || lancamentos.length === 0) {
    li.append(nome, numero);
    return li;
  }

  const detalhes = document.createElement("details");
  const resumo = document.createElement("summary");
  const historico = document.createElement("ol");

  historico.className = "historico-financeiro";
  lancamentos.forEach(function (l) {
    historico.appendChild(itemHistorico(l));
  });

  resumo.append(nome, numero);
  detalhes.append(resumo, historico);
  li.className = "com-historico";
  li.appendChild(detalhes);
  return li;
}

const nomesOrigem = { na_hora: "Na hora", agendamento: "Agendado" };
const nomesFormaPagamento = { pix: "Pix", dinheiro: "Dinheiro", cartao: "Cartão" };

// Um lançamento: "Corte · R$ 30,00" e embaixo "19/12 às 14:32 · João · Eriky · Na hora · por Ana".
function itemHistorico(l) {
  const item = document.createElement("li");
  const titulo = document.createElement("span");
  const detalhe = document.createElement("small");
  const quando = new Date(l.registrado_em);
  const dia =
    l.tipo === "despesa"
      ? new Date(l.data + "T12:00:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })
      : quando.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }) +
        " às " +
        quando.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

  titulo.textContent =
    String(l.descricao || "").replace(" (a partir de)", "") +
    " · " +
    moedaFinanceiro.format(Number(l.valor));

  detalhe.textContent = [
    dia,
    l.cliente,
    l.barbeiro,
    nomesOrigem[l.origem],
    nomesFormaPagamento[l.forma_pagamento] || l.forma_pagamento,
    l.registrado_por ? "por " + l.registrado_por : "quem registrou não foi guardado",
  ]
    .filter(Boolean)
    .join(" · ");

  item.append(titulo, detalhe);
  return item;
}

async function carregarFinanceiro() {
  const inicio = campoFinanceiroInicio.value;
  const fim = campoFinanceiroFim.value;
  const versao = ++versaoFinanceiro;

  if (!inicio || !fim || fim < inicio) {
    mensagemFinanceiro.textContent = "Escolha um período válido.";
    return;
  }

  mensagemFinanceiro.textContent = "Carregando...";

  const [resumo, despesas, lancamentos] = await Promise.all([
    clienteSupabase.rpc("resumo_financeiro", { p_inicio: inicio, p_fim: fim }),
    clienteSupabase.rpc("listar_despesas", { p_inicio: inicio, p_fim: fim }),
    clienteSupabase.rpc("listar_lancamentos_financeiro", { p_inicio: inicio, p_fim: fim }),
  ]);

  if (versao !== versaoFinanceiro) {
    return;
  }

  // Sem o histórico (ex.: migração ainda não aplicada), o resumo aparece
  // como antes, só sem abrir os detalhes.
  if (lancamentos.error) {
    console.error("Erro ao listar lançamentos:", lancamentos.error);
  }

  if (resumo.error) {
    console.error("Erro no resumo financeiro:", resumo.error);
    mensagemFinanceiro.textContent = textoErroFinanceiro(resumo.error);
  } else {
    mensagemFinanceiro.textContent = "";
    mostrarResumo(resumo.data, lancamentos.error ? null : lancamentos.data || []);
  }

  if (despesas.error) {
    console.error("Erro ao listar despesas:", despesas.error);
    listaDespesas.innerHTML =
      '<li class="agenda-vazia">Não foi possível carregar as despesas.</li>';
  } else {
    mostrarDespesas(despesas.data || []);
  }
}

function mostrarResumo(r, lancamentos) {
  const saldo = Number(r.saldo);

  // Filtra os lançamentos de cada linha; null quando o histórico não carregou.
  function filtrar(condicao) {
    return lancamentos ? lancamentos.filter(condicao) : null;
  }

  const ehAtendimento = function (l) {
    return l.tipo === "avulso" || l.tipo === "plano";
  };

  finEntradas.textContent = moedaFinanceiro.format(Number(r.entradas));
  finDespesas.textContent = moedaFinanceiro.format(Number(r.despesas));
  finSaldo.textContent = moedaFinanceiro.format(saldo);
  finSaldo.closest(".cartao-financeiro").classList.toggle("saldo-negativo", saldo < 0);

  finDetalhes.replaceChildren(
    itemLista(
      "Serviços avulsos",
      moedaFinanceiro.format(Number(r.servicos_avulsos)),
      r.qtd_avulsos + " atendimento(s)",
      filtrar((l) => l.tipo === "avulso"),
    ),
    itemLista(
      "Planos vendidos e renovados",
      moedaFinanceiro.format(Number(r.planos_recebidos)),
      r.qtd_planos + " pagamento(s)",
      filtrar((l) => l.tipo === "pagamento_plano"),
    ),
    itemLista(
      "Extras pagos por clientes de plano",
      moedaFinanceiro.format(Number(r.servicos_plano)),
      r.qtd_plano + " atendimento(s) de plano",
      filtrar((l) => l.tipo === "plano"),
    ),
  );

  finBarbeiros.replaceChildren();
  if (r.por_barbeiro.length === 0) {
    finBarbeiros.appendChild(itemLista("Nenhum atendimento no período", "—"));
  }
  r.por_barbeiro.forEach(function (b) {
    finBarbeiros.appendChild(
      itemLista(
        b.nome,
        moedaFinanceiro.format(Number(b.valor)),
        b.atendimentos + " atendimento(s), " + b.atendimentos_plano + " de plano",
        filtrar((l) => ehAtendimento(l) && l.barbeiro === b.nome),
      ),
    );
  });

  finCategorias.replaceChildren();
  if (r.despesas_por_categoria.length === 0) {
    finCategorias.appendChild(itemLista("Nenhuma despesa no período", "—"));
  }
  r.despesas_por_categoria.forEach(function (c) {
    finCategorias.appendChild(
      itemLista(
        nomesCategorias[c.categoria] || c.categoria,
        moedaFinanceiro.format(Number(c.total)),
        null,
        filtrar((l) => l.tipo === "despesa" && l.categoria === c.categoria),
      ),
    );
  });
}

function mostrarDespesas(despesas) {
  listaDespesas.replaceChildren();

  if (despesas.length === 0) {
    listaDespesas.innerHTML = '<li class="agenda-vazia">Nenhuma despesa no período.</li>';
    return;
  }

  despesas.forEach(function (d) {
    const li = document.createElement("li");
    const titulo = document.createElement("h4");
    const detalhe = document.createElement("p");
    const acoes = document.createElement("div");
    const editar = document.createElement("button");
    const excluir = document.createElement("button");

    li.className = "card-bloqueio card-despesa";
    titulo.textContent = d.descricao + " · " + moedaFinanceiro.format(Number(d.valor));
    detalhe.className = "bloqueio-periodo";
    detalhe.textContent =
      new Date(d.data + "T12:00:00").toLocaleDateString("pt-BR") +
      " · " +
      (nomesCategorias[d.categoria] || d.categoria);

    acoes.className = "acoes-despesa";
    editar.type = "button";
    editar.className = "botao-secundario";
    editar.textContent = "Editar";
    editar.addEventListener("click", function () {
      editarDespesa(d);
    });

    excluir.type = "button";
    excluir.className = "botao-remover-bloqueio";
    excluir.textContent = "Excluir";
    excluir.addEventListener("click", function () {
      excluirDespesa(d, excluir);
    });

    acoes.append(editar, excluir);
    li.append(titulo, detalhe, acoes);
    listaDespesas.appendChild(li);
  });
}

function editarDespesa(d) {
  despesaEmEdicao = d.id;
  campoDespesaData.value = d.data;
  campoDespesaCategoria.value = d.categoria;
  campoDespesaDescricao.value = d.descricao;
  campoDespesaValor.value = Number(d.valor).toFixed(2).replace(".", ",");
  tituloDespesa.textContent = "Editar despesa";
  botaoSalvarDespesa.textContent = "Salvar alterações";
  botaoCancelarEdicaoDespesa.hidden = false;
  mensagemDespesa.textContent = "";
  formularioDespesa.scrollIntoView({ behavior: "smooth", block: "start" });
  campoDespesaDescricao.focus({ preventScroll: true });
}

function limparFormularioDespesa() {
  despesaEmEdicao = null;
  formularioDespesa.reset();
  campoDespesaData.value = textoData(new Date());
  tituloDespesa.textContent = "Lançar despesa";
  botaoSalvarDespesa.textContent = "Salvar despesa";
  botaoCancelarEdicaoDespesa.hidden = true;
}

async function excluirDespesa(d, botao) {
  const confirmado = window.confirm(
    'Excluir a despesa "' +
      d.descricao +
      '" de ' +
      moedaFinanceiro.format(Number(d.valor)) +
      "? Não dá para desfazer.",
  );

  if (!confirmado) {
    return;
  }

  botao.disabled = true;

  const { error } = await clienteSupabase.rpc("excluir_despesa", { p_id: d.id });

  if (error) {
    botao.disabled = false;
    mensagemDespesa.textContent = textoErroFinanceiro(error);
    mensagemDespesa.className = "mensagem-erro";
    return;
  }

  if (despesaEmEdicao === d.id) {
    limparFormularioDespesa();
  }

  mensagemDespesa.textContent = "Despesa excluída.";
  mensagemDespesa.className = "";
  await carregarFinanceiro();
}

formularioDespesa.addEventListener("submit", async function (evento) {
  evento.preventDefault();

  if (salvandoDespesa || !formularioDespesa.reportValidity()) {
    return;
  }

  const valor = lerValorEmReais(campoDespesaValor.value);

  if (!(valor > 0)) {
    mensagemDespesa.textContent = "Valor inválido. Exemplo: 150,90";
    mensagemDespesa.className = "mensagem-erro";
    campoDespesaValor.focus();
    return;
  }

  salvandoDespesa = true;
  botaoSalvarDespesa.disabled = true;

  const editando = despesaEmEdicao !== null;
  const { error } = await clienteSupabase.rpc("salvar_despesa", {
    p_id: despesaEmEdicao,
    p_data: campoDespesaData.value,
    p_descricao: campoDespesaDescricao.value,
    p_categoria: campoDespesaCategoria.value,
    p_valor: valor,
  });

  salvandoDespesa = false;
  botaoSalvarDespesa.disabled = false;

  if (error) {
    console.error("Erro ao salvar despesa:", error);
    mensagemDespesa.textContent = textoErroFinanceiro(error);
    mensagemDespesa.className = "mensagem-erro";
    return;
  }

  mensagemDespesa.textContent = editando ? "✓ Despesa atualizada." : "✓ Despesa lançada.";
  mensagemDespesa.className = "mensagem-sucesso";
  limparFormularioDespesa();
  await carregarFinanceiro();
});

botaoCancelarEdicaoDespesa.addEventListener("click", function () {
  limparFormularioDespesa();
  mensagemDespesa.textContent = "";
});

function iniciarFinanceiro() {
  document.querySelectorAll("[data-periodo]").forEach(function (botao) {
    botao.addEventListener("click", function () {
      definirPeriodo(botao.dataset.periodo);
      carregarFinanceiro();
    });
  });

  [campoFinanceiroInicio, campoFinanceiroFim].forEach(function (campo) {
    campo.addEventListener("change", function () {
      document.querySelectorAll("[data-periodo]").forEach(function (botao) {
        botao.setAttribute("aria-pressed", "false");
      });
      carregarFinanceiro();
    });
  });

  definirPeriodo("mes");
  limparFormularioDespesa();

  // Só busca os números quando o dono abre a aba (e a cada vez que abrir).
  // Precisa rodar antes de configurarAbas, que avisa qual aba abriu.
  document.addEventListener("aba-aberta", function (evento) {
    if (evento.detail === "aba-financeiro") {
      carregarFinanceiro();
    }
  });
}
