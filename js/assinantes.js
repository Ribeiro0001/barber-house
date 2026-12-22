// Assinantes ativos: lista quem tem plano valendo hoje, com atalho para o WhatsApp.
// Usa funções de planos.js (formatarDataPlano, numeroWhatsappCliente) e de
// vencimentos.js (descreverPrazo), que são carregados antes.
const listaAssinantes = document.getElementById("lista-assinantes");
const mensagemAssinantes = document.getElementById("mensagem-assinantes");

function criarItemAssinante(item) {
  const li = document.createElement("li");
  li.classList.add("item-vencimento");

  const titulo = document.createElement("p");
  titulo.classList.add("item-vencimento-titulo");
  titulo.textContent = item.nome_cliente + " — " + item.plano;

  const prazo = document.createElement("p");
  prazo.classList.add("prazo-vencimento");
  prazo.textContent =
    "Vence " +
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
    link.href = "https://wa.me/" + numero;
    link.textContent = "Conversar no WhatsApp";
    li.appendChild(link);
  }

  return li;
}

async function carregarAssinantes() {
  listaAssinantes.innerHTML = "";
  mensagemAssinantes.textContent = "Carregando...";

  try {
    const { data, error } = await clienteSupabase.rpc(
      "listar_assinantes_ativos",
    );

    if (error) {
      throw error;
    }

    if (!Array.isArray(data) || data.length === 0) {
      mensagemAssinantes.textContent = "Nenhum assinante ativo.";
      return;
    }

    mensagemAssinantes.textContent = data.length + " assinante(s) ativo(s).";

    for (const item of data) {
      listaAssinantes.appendChild(criarItemAssinante(item));
    }
  } catch (erro) {
    console.error("Erro ao carregar assinantes ativos:", erro);
    mensagemAssinantes.textContent =
      "Não foi possível carregar os assinantes ativos.";
  }
}
