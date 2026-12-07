// Dica para instalar o painel na tela inicial do celular (modo app).
// A configuração do app (nome, ícone, página inicial) está em equipe.webmanifest.
// Não aparece se o painel já estiver aberto como app ou se a pessoa fechou a dica.

(function () {
  const dica = document.getElementById("dica-instalar");
  const texto = document.getElementById("dica-instalar-texto");
  const botaoInstalar = document.getElementById("botao-instalar");
  const botaoFechar = document.getElementById("fechar-dica-instalar");
  const chaveFechada = "gb2corte-dica-instalar-fechada";

  const jaEhApp =
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;

  let fechada = false;
  try {
    fechada = localStorage.getItem(chaveFechada) === "1";
  } catch (erro) {
    // Sem acesso ao armazenamento: só mostra a dica normalmente.
  }

  if (!dica || jaEhApp || fechada) {
    return;
  }

  const ehIphone =
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const ehCelular = ehIphone || /android|mobile/i.test(navigator.userAgent);
  let pedidoInstalacao = null;

  function mostrar(mensagem) {
    if (mensagem) {
      texto.textContent = mensagem;
    }
    dica.hidden = false;
  }

  function fechar() {
    dica.hidden = true;
    try {
      localStorage.setItem(chaveFechada, "1");
    } catch (erro) {
      // Ignora: a dica volta a aparecer na próxima vez.
    }
  }

  // Android (Chrome, Edge, Samsung): o navegador oferece instalar com um botão.
  window.addEventListener("beforeinstallprompt", function (evento) {
    evento.preventDefault();
    pedidoInstalacao = evento;
    botaoInstalar.hidden = false;
    mostrar(
      "Instale o painel na tela inicial. Ele abre direto aqui, sem precisar entrar de novo.",
    );
  });

  botaoInstalar.addEventListener("click", async function () {
    if (!pedidoInstalacao) {
      return;
    }
    pedidoInstalacao.prompt();
    const escolha = await pedidoInstalacao.userChoice;
    pedidoInstalacao = null;
    if (escolha.outcome === "accepted") {
      dica.hidden = true;
    }
  });

  window.addEventListener("appinstalled", function () {
    dica.hidden = true;
  });

  botaoFechar.addEventListener("click", fechar);

  if (ehIphone) {
    // O Safari não tem botão de instalar: explica o caminho manual.
    mostrar(
      "No Safari, toque em Compartilhar (quadrado com a seta para cima) e depois em “Adicionar à Tela de Início”. Na primeira vez que abrir pelo ícone, entre uma vez.",
    );
  } else if (ehCelular) {
    // Se o navegador não oferecer o botão (ex.: aberto pelo WhatsApp),
    // explica como fazer pelo Chrome.
    setTimeout(function () {
      if (!pedidoInstalacao) {
        mostrar(
          "Abra este endereço no Chrome, toque no menu ⋮ e depois em “Adicionar à tela inicial”. Links abertos pelo WhatsApp ou Instagram não guardam o login.",
        );
      }
    }, 2000);
  }
})();
