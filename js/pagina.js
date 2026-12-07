// Comportamento da página pública: contatos, menu, lista de serviços e
// animações discretas. O agendamento continua em js/agendamento.js.

// 1. Preenche textos e links a partir de js/contatos.js.
function preencherContatos() {
  const textos = {
    nome: BARBEARIA.nome,
    "endereco-destaque": BARBEARIA.enderecoDestaque,
    "endereco-rua": BARBEARIA.enderecoRua,
    "endereco-bairro": BARBEARIA.enderecoBairroCidade,
    cep: "CEP " + BARBEARIA.cep,
    "endereco-resumido": BARBEARIA.enderecoResumido,
    instagram: "@" + BARBEARIA.instagramUsuario,
    desenvolvedor: BARBEARIA.desenvolvedor,
    ano: String(new Date().getFullYear()),
  };

  document.querySelectorAll("[data-contato]").forEach(function (elemento) {
    const valor = textos[elemento.dataset.contato];

    if (valor) {
      elemento.textContent = valor;
    }
  });

  const links = {
    instagram: BARBEARIA.instagramUrl,
    maps:
      "https://www.google.com/maps/search/?api=1&query=" +
      encodeURIComponent(BARBEARIA.enderecoMaps),
    telegram: BARBEARIA.telegramUrl,
  };

  document.querySelectorAll("[data-link]").forEach(function (link) {
    const endereco = links[link.dataset.link];

    if (endereco) {
      link.href = endereco;
    } else {
      // Sem endereço configurado (ex.: Telegram), o link some da página.
      link.hidden = true;
    }
  });

  // Portfólio: vira link quando houver endereço; senão fica como texto.
  const portfolio = document.getElementById("portfolio");

  if (portfolio && BARBEARIA.portfolioUrl) {
    const link = document.createElement("a");

    link.href = BARBEARIA.portfolioUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Ver portfólio";
    portfolio.replaceChildren(link);
  }
}

// Botões "Quero assinar" dos planos: WhatsApp da barbearia com a mensagem
// pronta, ou o Direct do Instagram se o WhatsApp não estiver configurado.
function configurarBotoesAssinar() {
  const digitos = String(BARBEARIA.whatsappBarbearia || "").replace(/\D/g, "");
  const whatsapp =
    digitos.length === 10 || digitos.length === 11 ? "55" + digitos : digitos;

  document.querySelectorAll(".botao-assinar").forEach(function (botao) {
    if (whatsapp.length >= 12) {
      const texto =
        "Olá! Quero assinar o " +
        botao.dataset.planoNome +
        " da " +
        BARBEARIA.nome +
        ". Como faço?";

      botao.href = "https://wa.me/" + whatsapp + "?text=" + encodeURIComponent(texto);
    } else {
      botao.href = "https://ig.me/m/" + BARBEARIA.instagramUsuario;
    }

    botao.target = "_blank";
    botao.rel = "noopener noreferrer";
  });
}

// 2. Menu do celular.
function configurarMenu() {
  const botao = document.getElementById("botao-menu");
  const menu = document.getElementById("menu-principal");

  if (!botao || !menu) {
    return;
  }

  function fechar() {
    botao.setAttribute("aria-expanded", "false");
    menu.classList.remove("aberto");
  }

  botao.addEventListener("click", function () {
    const abrir = botao.getAttribute("aria-expanded") !== "true";

    botao.setAttribute("aria-expanded", String(abrir));
    menu.classList.toggle("aberto", abrir);
  });

  menu.querySelectorAll("a").forEach(function (link) {
    link.addEventListener("click", fechar);
  });

  document.addEventListener("keydown", function (evento) {
    if (evento.key === "Escape" && menu.classList.contains("aberto")) {
      fechar();
      botao.focus();
    }
  });
}

// 3. Tabela de serviços e preços, lida do banco (os mesmos do formulário).
function formatarPreco(valor) {
  return Number(valor).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

async function carregarTabelaServicos() {
  const lista = document.getElementById("lista-servicos");

  if (!lista || typeof clienteSupabase === "undefined") {
    return;
  }

  const { data, error } = await clienteSupabase
    .from("servicos")
    .select("nome, duracao_minutos, preco")
    .eq("ativo", true)
    .eq("agendavel_online", true)
    .order("nome");

  lista.replaceChildren();

  if (error || !data || data.length === 0) {
    const aviso = document.createElement("li");

    aviso.className = "servico-aviso";
    aviso.textContent = error
      ? "Não foi possível carregar os serviços agora. Os valores aparecem também no formulário de agendamento."
      : "Nenhum serviço disponível no momento.";
    lista.appendChild(aviso);
    return;
  }

  data.forEach(function (servico) {
    const aPartirDe = servico.nome.endsWith(" (a partir de)");
    const nome = servico.nome.replace(" (a partir de)", "");

    const item = document.createElement("li");
    const textos = document.createElement("div");
    const titulo = document.createElement("span");
    const duracao = document.createElement("span");
    const pontilhado = document.createElement("span");
    const preco = document.createElement("span");

    titulo.className = "servico-nome";
    titulo.textContent = nome;
    duracao.className = "servico-duracao";
    duracao.textContent = servico.duracao_minutos + " min";
    pontilhado.className = "servico-pontilhado";
    pontilhado.setAttribute("aria-hidden", "true");
    preco.className = "servico-preco";
    preco.textContent = (aPartirDe ? "a partir de " : "") + formatarPreco(servico.preco);

    textos.append(titulo, duracao);
    item.append(textos, pontilhado, preco);
    lista.appendChild(item);
  });
}

// 4. Seções aparecem com um leve deslize ao entrar na tela.
function configurarAnimacoes() {
  const reduzir = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (reduzir || !("IntersectionObserver" in window)) {
    return;
  }

  document.documentElement.classList.add("com-animacao");

  const observador = new IntersectionObserver(
    function (entradas) {
      entradas.forEach(function (entrada) {
        if (entrada.isIntersecting) {
          entrada.target.classList.add("visivel");
          observador.unobserve(entrada.target);
        }
      });
    },
    { threshold: 0.12 },
  );

  document.querySelectorAll(".revelar").forEach(function (elemento) {
    observador.observe(elemento);
  });
}

preencherContatos();
configurarBotoesAssinar();
configurarMenu();
configurarAnimacoes();
carregarTabelaServicos();
