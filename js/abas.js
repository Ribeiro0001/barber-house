// Abas do painel: mostra uma parte por vez (Agenda, Na hora, Planos e,
// para o dono, Financeiro). A aba aberta fica no endereço (#aba-balcao),
// então recarregar a página mantém a mesma aba.

function configurarAbas(ehDono) {
  const links = Array.from(document.querySelectorAll(".abas-painel a"));
  const conteudos = Array.from(document.querySelectorAll(".conteudo-aba"));
  const abaFinanceiro = document.getElementById("aba-financeiro");

  if (ehDono) {
    links.forEach(function (link) {
      if (link.dataset.aba === "aba-financeiro") {
        link.hidden = false;
      }
    });
  } else if (abaFinanceiro) {
    // Barbeiro não vê a aba; o banco também recusa os dados (só o dono).
    abaFinanceiro.remove();
  }

  const abasValidas = links
    .filter(function (link) {
      return !link.hidden;
    })
    .map(function (link) {
      return link.dataset.aba;
    });

  function mostrarAba(id) {
    const aba = abasValidas.includes(id) ? id : "aba-agenda";

    conteudos.forEach(function (conteudo) {
      conteudo.hidden = conteudo.id !== aba;
    });

    links.forEach(function (link) {
      if (link.dataset.aba === aba) {
        link.setAttribute("aria-current", "page");
      } else {
        link.removeAttribute("aria-current");
      }
    });

    document.dispatchEvent(new CustomEvent("aba-aberta", { detail: aba }));
  }

  links.forEach(function (link) {
    link.addEventListener("click", function (evento) {
      evento.preventDefault();
      history.replaceState(null, "", "#" + link.dataset.aba);
      mostrarAba(link.dataset.aba);
    });
  });

  window.addEventListener("hashchange", function () {
    mostrarAba(location.hash.slice(1));
  });

  mostrarAba(location.hash.slice(1));
}
