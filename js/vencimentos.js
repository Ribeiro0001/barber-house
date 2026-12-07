// Planos perto de vencer: lista os clientes e monta o lembrete do WhatsApp.
// Usa funções de planos.js (formatarDataPlano, moedaPlano,
// numeroWhatsappCliente e enderecoAgendamento), que é carregado antes.
const listaVencimentos = document.getElementById("lista-vencimentos");
const mensagemVencimentos = document.getElementById("mensagem-vencimentos");

// "hoje", "amanhã", "em 3 dias", "ontem", "há 2 dias"
function descreverPrazo(dias) {
  if (dias === 0) return "hoje";
  if (dias === 1) return "amanhã";
  if (dias > 1) return "em " + dias + " dias";
  if (dias === -1) return "ontem";
  return "há " + Math.abs(dias) + " dias";
}

function mensagemLembretePlano(item) {
  const dataFim = formatarDataPlano(item.data_fim);
  const preco = moedaPlano.format(Number(item.preco_mensal));
  const linhas = ["Olá, " + item.nome_cliente + "! Aqui é da Barbearia Gb2corte.", ""];

  if (item.dias_restantes >= 0) {
    linhas.push(
      "Passando para lembrar que seu plano " +
        item.plano +
        " vence " +
        descreverPrazo(item.dias_restantes) +
        " (" +
        dataFim +
        "). ⏰",
      "",
      "Para renovar por mais 30 dias (" +
        preco +
        "), é só responder esta mensagem ou passar na barbearia.",
      "Renovando antes do vencimento, os novos 30 dias começam depois do último dia do plano atual: você não perde nenhum dia.",
    );
  } else {
    linhas.push(
      "Seu plano " + item.plano + " venceu em " + dataFim + ".",
      "",
      "Para voltar a agendar pelo plano, é só renovar por mais 30 dias (" +
        preco +
        "). Responda esta mensagem ou passe na barbearia.",
    );
  }

  linhas.push(
    "",
    "Depois de renovar, continue usando o mesmo código do plano em " +
      enderecoAgendamento,
  );

  return linhas.join("\n");
}

function criarItemVencimento(item) {
  const li = document.createElement("li");
  li.classList.add("item-vencimento");

  const titulo = document.createElement("p");
  titulo.classList.add("item-vencimento-titulo");
  titulo.textContent = item.nome_cliente + " — " + item.plano;

  const prazo = document.createElement("p");
  prazo.classList.add(
    item.dias_restantes >= 0 ? "prazo-vencimento" : "prazo-vencido",
  );
  prazo.textContent =
    (item.dias_restantes >= 0 ? "Vence " : "Venceu ") +
    descreverPrazo(item.dias_restantes) +
    " (" +
    formatarDataPlano(item.data_fim) +
    ")";

  li.append(titulo, prazo);

  const numero = numeroWhatsappCliente(item.telefone);

  if (numero) {
    const link = document.createElement("a");
    link.classList.add("botao-whatsapp");
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.href =
      "https://wa.me/" +
      numero +
      "?text=" +
      encodeURIComponent(mensagemLembretePlano(item));
    link.textContent = "Enviar lembrete pelo WhatsApp";
    li.appendChild(link);
  } else {
    const aviso = document.createElement("p");
    aviso.textContent = "Telefone cadastrado inválido: avise pessoalmente.";
    li.appendChild(aviso);
  }

  return li;
}

async function carregarVencimentos() {
  listaVencimentos.innerHTML = "";
  mensagemVencimentos.textContent = "Carregando...";

  try {
    const { data, error } = await clienteSupabase.rpc(
      "listar_planos_perto_de_vencer",
      { p_dias_antes: 7, p_dias_depois: 7 },
    );

    if (error) {
      throw error;
    }

    if (!Array.isArray(data) || data.length === 0) {
      mensagemVencimentos.textContent = "Nenhum plano perto de vencer.";
      return;
    }

    mensagemVencimentos.textContent = data.length + " plano(s) para avisar.";

    for (const item of data) {
      listaVencimentos.appendChild(criarItemVencimento(item));
    }
  } catch (erro) {
    console.error("Erro ao carregar planos perto de vencer:", erro);
    mensagemVencimentos.textContent =
      "Não foi possível carregar os planos perto de vencer.";
  }
}
