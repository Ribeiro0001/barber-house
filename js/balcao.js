// Aba "Na hora": registra atendimentos de quem chegou sem agendamento.
// O banco (registrar_atendimento_balcao) confere o plano e calcula o valor;
// esta tela só coleta os dados e mostra uma prévia.

const formularioBalcao = document.getElementById("form-balcao");
const selectBalcaoBarbeiro = document.getElementById("balcao-barbeiro");
const campoBalcaoBarbeiro = document.getElementById("campo-balcao-barbeiro");
const selectBalcaoServico = document.getElementById("balcao-servico");
const campoBalcaoTelefone = document.getElementById("balcao-telefone");
const avisoTelefoneOpcional = document.getElementById("balcao-telefone-opcional");
const campoBalcaoNome = document.getElementById("balcao-nome");
const previaBalcao = document.getElementById("balcao-previa");
const botaoSalvarBalcao = document.getElementById("salvar-balcao");
const mensagemBalcao = document.getElementById("mensagem-balcao");
const listaBalcao = document.getElementById("lista-balcao");
const totalBalcao = document.getElementById("total-balcao");

const moedaBalcao = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

let servicosBalcao = [];
let barbeiroDoPerfilBalcao = null;
let salvandoBalcao = false;
let versaoPreviaBalcao = 0;
let temporizadorPreviaBalcao = null;

function dataDeHojeBalcao() {
  const agora = new Date();

  return [
    agora.getFullYear(),
    String(agora.getMonth() + 1).padStart(2, "0"),
    String(agora.getDate()).padStart(2, "0"),
  ].join("-");
}

function tipoBalcao() {
  return formularioBalcao.querySelector('input[name="tipo-balcao"]:checked').value;
}

function telefoneValidoBalcao(valor) {
  let digitos = String(valor || "").replace(/\D/g, "");

  if ((digitos.length === 12 || digitos.length === 13) && digitos.startsWith("55")) {
    digitos = digitos.slice(2);
  }

  return digitos.length === 10 || digitos.length === 11;
}

function textoErroBalcao(erro) {
  const texto = erro && erro.message ? erro.message : "";

  // Mensagens escritas pelo banco para a equipe podem ser mostradas.
  if (/plano|telefone|WhatsApp|barbeiro|serviço|registrado|desfazer|nome/i.test(texto)) {
    return texto;
  }

  return "Não foi possível concluir agora. Confira a internet e tente de novo.";
}

async function iniciarBalcao(perfil) {
  if (perfil.tipo === "admin") {
    const { data, error } = await clienteSupabase
      .from("barbeiros")
      .select("id, nome")
      .eq("ativo", true)
      .order("nome");

    if (!error) {
      data.forEach(function (barbeiro) {
        const opcao = document.createElement("option");

        opcao.value = String(barbeiro.id);
        opcao.textContent = barbeiro.nome;
        selectBalcaoBarbeiro.appendChild(opcao);
      });
    }

    selectBalcaoBarbeiro.required = true;
  } else {
    barbeiroDoPerfilBalcao = perfil.barbeiro_id;
    campoBalcaoBarbeiro.hidden = true;
  }

  // Todos os serviços ativos, inclusive os que não aparecem no site.
  const { data: servicos, error: erroServicos } = await clienteSupabase
    .from("servicos")
    .select("id, nome, preco")
    .eq("ativo", true)
    .order("nome");

  selectBalcaoServico.replaceChildren();

  if (erroServicos || !servicos || servicos.length === 0) {
    const opcao = document.createElement("option");

    opcao.value = "";
    opcao.textContent = "Não foi possível carregar os serviços";
    selectBalcaoServico.appendChild(opcao);
    return;
  }

  servicosBalcao = servicos;

  const vazia = document.createElement("option");

  vazia.value = "";
  vazia.textContent = "Selecione o serviço";
  selectBalcaoServico.appendChild(vazia);

  servicos.forEach(function (servico) {
    const opcao = document.createElement("option");

    opcao.value = String(servico.id);
    opcao.textContent =
      servico.nome.replace(" (a partir de)", "") +
      " — " +
      moedaBalcao.format(Number(servico.preco));
    selectBalcaoServico.appendChild(opcao);
  });

  botaoSalvarBalcao.disabled = false;
  atualizarTipoBalcao();
  await carregarListaBalcao();
}

function atualizarTipoBalcao() {
  const plano = tipoBalcao() === "plano";

  campoBalcaoTelefone.required = plano;
  avisoTelefoneOpcional.hidden = plano;
  agendarPreviaBalcao();
}

function agendarPreviaBalcao() {
  clearTimeout(temporizadorPreviaBalcao);
  temporizadorPreviaBalcao = setTimeout(atualizarPreviaBalcao, 350);
}

async function atualizarPreviaBalcao() {
  const versao = ++versaoPreviaBalcao;
  const servico = servicosBalcao.find(function (item) {
    return String(item.id) === selectBalcaoServico.value;
  });

  previaBalcao.className = "balcao-previa";

  if (tipoBalcao() === "avulso") {
    previaBalcao.textContent = servico
      ? "Cobrar " + moedaBalcao.format(Number(servico.preco)) + "."
      : "";
    return;
  }

  if (!telefoneValidoBalcao(campoBalcaoTelefone.value)) {
    previaBalcao.textContent = "Digite o WhatsApp do cliente para conferir o plano.";
    return;
  }

  previaBalcao.textContent = "Conferindo o plano...";

  const { data, error } = await clienteSupabase.rpc("consultar_plano_cliente", {
    p_telefone: campoBalcaoTelefone.value,
    p_servico_id: servico ? Number(servico.id) : null,
  });

  if (versao !== versaoPreviaBalcao) {
    return; // O usuário já mudou algo; vale a prévia mais nova.
  }

  if (error) {
    previaBalcao.textContent = textoErroBalcao(error);
    previaBalcao.classList.add("previa-erro");
    return;
  }

  if (!data || data.length === 0) {
    previaBalcao.textContent =
      "Nenhum plano válido hoje para este número. Confira o número ou registre como avulso.";
    previaBalcao.classList.add("previa-erro");
    return;
  }

  const plano = data[0];
  const validade = new Date(plano.valido_ate + "T12:00:00").toLocaleDateString("pt-BR");
  let texto =
    "Plano " + plano.plano_nome + " de " + plano.cliente_nome + ", válido até " + validade + ".";

  if (plano.valor_a_cobrar !== null && plano.valor_a_cobrar !== undefined) {
    const valor = Number(plano.valor_a_cobrar);

    texto +=
      valor > 0
        ? " Cobrar " + moedaBalcao.format(valor) + " (parte fora do plano)."
        : " Nada a cobrar: coberto pelo plano.";
  }

  previaBalcao.textContent = texto + " Confira se é o próprio cliente.";
  previaBalcao.classList.add("previa-ok");
}

formularioBalcao.addEventListener("change", function (evento) {
  if (evento.target.name === "tipo-balcao") {
    atualizarTipoBalcao();
  } else if (evento.target === selectBalcaoServico) {
    agendarPreviaBalcao();
  }
});

campoBalcaoTelefone.addEventListener("input", function () {
  if (tipoBalcao() === "plano") {
    agendarPreviaBalcao();
  }
});

formularioBalcao.addEventListener("submit", async function (evento) {
  evento.preventDefault();

  if (salvandoBalcao) {
    return;
  }

  mensagemBalcao.className = "";
  mensagemBalcao.textContent = "";

  if (!formularioBalcao.reportValidity()) {
    return;
  }

  if (campoBalcaoTelefone.value.trim() && !telefoneValidoBalcao(campoBalcaoTelefone.value)) {
    mensagemBalcao.textContent = "Telefone inválido. Use DDD + número.";
    mensagemBalcao.className = "mensagem-erro";
    campoBalcaoTelefone.focus();
    return;
  }

  salvandoBalcao = true;
  botaoSalvarBalcao.disabled = true;
  botaoSalvarBalcao.textContent = "Registrando...";

  try {
    const { data, error } = await clienteSupabase.rpc("registrar_atendimento_balcao", {
      p_barbeiro_id: barbeiroDoPerfilBalcao || Number(selectBalcaoBarbeiro.value) || null,
      p_servico_id: Number(selectBalcaoServico.value),
      p_categoria: tipoBalcao(),
      p_nome_cliente: campoBalcaoNome.value,
      p_telefone: campoBalcaoTelefone.value,
    });

    if (error) {
      throw error;
    }

    const registro = data[0];
    const valor = Number(registro.preco_cobrado);
    let texto =
      "✓ Registrado: " +
      registro.servico_nome.replace(" (a partir de)", "") +
      (registro.nome_cliente ? " para " + registro.nome_cliente : "") +
      ". ";

    if (registro.plano_nome) {
      texto +=
        valor > 0
          ? "Cobrar " + moedaBalcao.format(valor) + " (fora do Plano " + registro.plano_nome + ")."
          : "Coberto pelo Plano " + registro.plano_nome + ", nada a cobrar.";
    } else {
      texto += "Cobrar " + moedaBalcao.format(valor) + ".";
    }

    mensagemBalcao.textContent = texto;
    mensagemBalcao.className = "mensagem-sucesso";

    // Mantém tipo e barbeiro; limpa os dados do cliente.
    selectBalcaoServico.value = "";
    campoBalcaoTelefone.value = "";
    campoBalcaoNome.value = "";
    previaBalcao.textContent = "";

    await carregarListaBalcao();
    atualizarRankingPainel();
  } catch (erro) {
    console.error("Erro ao registrar atendimento na hora:", erro);
    mensagemBalcao.textContent = textoErroBalcao(erro);
    mensagemBalcao.className = "mensagem-erro";
  } finally {
    salvandoBalcao = false;
    botaoSalvarBalcao.disabled = false;
    botaoSalvarBalcao.textContent = "Registrar atendimento";
  }
});

async function carregarListaBalcao() {
  const { data, error } = await clienteSupabase.rpc("listar_atendimentos_balcao", {
    p_data: dataDeHojeBalcao(),
  });

  listaBalcao.replaceChildren();

  if (error) {
    console.error("Erro ao listar atendimentos na hora:", error);
    totalBalcao.textContent = "";
    listaBalcao.innerHTML =
      '<p class="agenda-vazia">Não foi possível carregar a lista.</p>';
    return;
  }

  if (!data || data.length === 0) {
    totalBalcao.textContent = "";
    listaBalcao.innerHTML =
      '<p class="agenda-vazia">Nenhum atendimento na hora registrado hoje.</p>';
    return;
  }

  const soma = data.reduce(function (total, item) {
    return total + Number(item.preco_cobrado);
  }, 0);

  totalBalcao.textContent = data.length + " atendimento(s) · " + moedaBalcao.format(soma);

  data.forEach(function (item) {
    const card = document.createElement("article");
    const titulo = document.createElement("h4");
    const detalhe = document.createElement("p");
    const hora = new Date(item.realizado_em).toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    });

    card.className = "card-bloqueio card-balcao";
    titulo.textContent =
      hora + " · " + item.servico_nome.replace(" (a partir de)", "");
    detalhe.className = "bloqueio-periodo";
    detalhe.textContent = [
      item.nome_cliente || "Cliente sem nome",
      item.categoria === "plano" ? "Plano" : "Avulso",
      moedaBalcao.format(Number(item.preco_cobrado)),
      campoBalcaoBarbeiro.hidden ? null : item.barbeiro_nome,
    ]
      .filter(Boolean)
      .join(" · ");

    card.append(titulo, detalhe);

    if (item.pode_desfazer) {
      const botao = document.createElement("button");

      botao.type = "button";
      botao.className = "botao-remover-bloqueio";
      botao.textContent = "Desfazer";
      botao.addEventListener("click", function () {
        desfazerBalcao(item, botao);
      });
      card.appendChild(botao);
    }

    listaBalcao.appendChild(card);
  });
}

async function desfazerBalcao(item, botao) {
  const confirmado = window.confirm(
    "Desfazer o registro de " +
      item.servico_nome.replace(" (a partir de)", "") +
      (item.nome_cliente ? " de " + item.nome_cliente : "") +
      "? Ele sai do financeiro e do ranking.",
  );

  if (!confirmado) {
    return;
  }

  botao.disabled = true;

  const { error } = await clienteSupabase.rpc("desfazer_atendimento_balcao", {
    p_atendimento_id: item.id,
  });

  if (error) {
    botao.disabled = false;
    mensagemBalcao.textContent = textoErroBalcao(error);
    mensagemBalcao.className = "mensagem-erro";
    return;
  }

  mensagemBalcao.textContent = "Registro desfeito.";
  mensagemBalcao.className = "";
  await carregarListaBalcao();
  atualizarRankingPainel();
}

// Um atendimento de plano na hora muda os pontos do mês. Sem isto, o
// ranking da aba Agenda só mostraria a mudança ao recarregar a página.
// carregarRanking fica em js/agenda.js, carregado na mesma página.
function atualizarRankingPainel() {
  if (typeof carregarRanking === "function") {
    carregarRanking();
  }
}
