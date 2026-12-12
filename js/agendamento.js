const selectServico = document.getElementById("servico");

const selectBarbeiro = document.getElementById("barbeiro");

const selectHorario = document.getElementById("horario");

const formulario = document.getElementById("form-agendamento");

const mensagemFormulario = document.getElementById("mensagem-formulario");

const linkWhatsapp = document.getElementById("link-whatsapp");

const campoData = document.getElementById("data");

const botoesPlano = document.querySelectorAll(".botao-plano");

const selectCategoria = document.getElementById("categoria");

const cardAgendamento = document.querySelector(".card-agendamento");

const botaoAgendar = document.getElementById("botao-agendar");

const tituloFormulario = document.querySelector(".card-agendamento .titulo-formulario");
const confirmacao = document.getElementById("confirmacao-agendamento");
const confirmacaoTitulo = document.getElementById("confirmacao-titulo");
const confirmacaoSub = document.getElementById("confirmacao-sub");
const confirmacaoResumo = document.getElementById("confirmacao-resumo");
const confirmacaoAviso = document.getElementById("confirmacao-aviso");
const botaoNovoAgendamento = document.getElementById("novo-agendamento");

// Troca o formulário por um resumo do horário marcado.
function mostrarConfirmacao(dados) {
  const primeiroNome = dados.nome.trim().split(/\s+/)[0];

  confirmacaoTitulo.textContent = `Horário confirmado, ${primeiroNome}!`;

  // BARBEARIA vem de js/contatos.js (endereço editável num lugar só).
  if (typeof BARBEARIA !== "undefined") {
    confirmacaoSub.textContent =
      `Te esperamos na ${BARBEARIA.nome}, ${BARBEARIA.enderecoDestaque.charAt(0).toLowerCase()}${BARBEARIA.enderecoDestaque.slice(1)}.`;
  }

  const linhas = [
    ["Serviço", dados.servico],
    ["Barbeiro", dados.barbeiro],
    ["Dia", dados.dia],
    ["Horário", dados.horario],
    ["Valor", dados.valor],
  ];

  confirmacaoResumo.replaceChildren();

  for (const [rotulo, valor] of linhas) {
    const linha = document.createElement("div");
    const termo = document.createElement("dt");
    const descricao = document.createElement("dd");

    termo.textContent = rotulo;
    descricao.textContent = valor;
    linha.append(termo, descricao);
    confirmacaoResumo.appendChild(linha);
  }

  // O barbeiro já vê o horário na agenda (e recebe o aviso no Telegram),
  // então o WhatsApp aqui serve só para o cliente remarcar ou cancelar.
  if (dados.linkWhatsapp) {
    linkWhatsapp.href = dados.linkWhatsapp;
    linkWhatsapp.textContent = `Remarcar ou cancelar com ${dados.barbeiro}`;
    linkWhatsapp.hidden = false;
    confirmacaoAviso.textContent =
      `Seu horário já está na agenda do ${dados.barbeiro}, não precisa avisar. ` +
      "Se não puder vir, avise pelo WhatsApp.";
  } else {
    linkWhatsapp.hidden = true;
    confirmacaoAviso.textContent =
      `Seu horário já está na agenda do ${dados.barbeiro}. ` +
      "Se não puder vir, avise a barbearia.";
  }

  mensagemFormulario.textContent = "";
  formulario.hidden = true;
  tituloFormulario.hidden = true;
  confirmacao.hidden = false;

  cardAgendamento.scrollIntoView({ behavior: "smooth", block: "start" });
  // Leva o foco (e o leitor de tela) para o resumo.
  confirmacao.focus({ preventScroll: true });
}

botaoNovoAgendamento.addEventListener("click", function () {
  confirmacao.hidden = true;
  linkWhatsapp.hidden = true;
  formulario.hidden = false;
  tituloFormulario.hidden = false;

  cardAgendamento.scrollIntoView({ behavior: "smooth", block: "start" });
  selectServico.focus({ preventScroll: true });
});

const hoje = new Date();

const ano = hoje.getFullYear();
const mes = String(hoje.getMonth() + 1).padStart(2, "0");
const dia = String(hoje.getDate()).padStart(2, "0");

const dataMinima = `${ano}-${mes}-${dia}`;

campoData.min = dataMinima;

const campoCodigoPlano = document.getElementById("campo-codigo-plano");
const inputCodigoPlano = document.getElementById("codigo-plano");

// O código só aparece (e só é obrigatório) para quem agenda pelo plano.
function atualizarCampoCodigoPlano() {
  const ehPlano = selectCategoria.value === "plano";

  campoCodigoPlano.hidden = !ehPlano;
  inputCodigoPlano.required = ehPlano;

  if (!ehPlano) {
    inputCodigoPlano.value = "";
  }
}

selectCategoria.addEventListener("change", atualizarCampoCodigoPlano);

// Aceita só números no código, mesmo se o cliente colar com espaços.
inputCodigoPlano.addEventListener("input", function () {
  inputCodigoPlano.value = inputCodigoPlano.value.replace(/\D/g, "").slice(0, 6);
});

for (let i = 0; i < botoesPlano.length; i++) {
  botoesPlano[i].addEventListener("click", function () {
    // Se a confirmação de um agendamento anterior estiver na tela, volta ao formulário.
    if (formulario.hidden) {
      botaoNovoAgendamento.click();
    }

    selectCategoria.value = "plano";
    atualizarCampoCodigoPlano();

    // "start": no celular o formulário é mais alto que a tela; assim o
    // cliente vê o título e o primeiro campo.
    cardAgendamento.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  });
}
async function carregarServicos() {
  const { data: servicosDoBanco, error } = await clienteSupabase
    .from("servicos")
    .select("id, nome, duracao_minutos, preco, pontos")
    .eq("ativo", true)
    .eq("agendavel_online", true)
    .order("nome");

  if (error) {
    console.error("Erro ao carregar serviços:", error);

    mensagemFormulario.textContent = "Não foi possível carregar os serviços.";

    return;
  }

  for (let i = 0; i < servicosDoBanco.length; i++) {
    const servico = servicosDoBanco[i];

    const opcao = document.createElement("option");

    const precoFormatado = Number(servico.preco).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    });

    opcao.value = servico.nome;
    const precoInicial =
      servico.nome === "Reflexo (a partir de)" ||
      servico.nome === "Nevou (a partir de)";

    if (precoInicial) {
      const nomeServico = servico.nome.replace(" (a partir de)", "");

      opcao.textContent = `${nomeServico} — a partir de ${precoFormatado}`;
    } else {
      opcao.textContent = `${servico.nome} — ${precoFormatado}`;
    }

    opcao.dataset.id = servico.id;
    opcao.dataset.duracao = servico.duracao_minutos;
    opcao.dataset.preco = servico.preco;
    opcao.dataset.pontos = servico.pontos;

    selectServico.appendChild(opcao);
  }
}

carregarServicos();

async function carregarBarbeiros() {
  const { data: barbeirosDoBanco, error } = await clienteSupabase
    .from("barbeiros")
    .select("id, nome, whatsapp")
    .eq("ativo", true)
    .order("nome");

  if (error) {
    mensagemFormulario.textContent = "Não foi possivel carregar os barbeiros";
    return;
  }

  for (let i = 0; i < barbeirosDoBanco.length; i++) {
    const barbeiro = barbeirosDoBanco[i];

    const opcao = document.createElement("option");

    opcao.value = barbeiro.nome;

    opcao.textContent = barbeiro.nome;

    opcao.dataset.id = barbeiro.id;

    opcao.dataset.whatsapp = barbeiro.whatsapp;

    selectBarbeiro.appendChild(opcao);
  }
}
carregarBarbeiros();

campoData.addEventListener("change", atualizarHorarios);
selectBarbeiro.addEventListener("change", atualizarHorarios);
selectServico.addEventListener("change", atualizarHorarios);

// Deixa só os dígitos e garante o código do Brasil (55), formato exigido
// pelo wa.me. Retorna "" quando o número não parece válido.
function numeroWhatsapp(valor) {
  const digitos = String(valor || "").replace(/\D/g, "");

  if (digitos.length === 10 || digitos.length === 11) {
    return "55" + digitos;
  }

  if (
    (digitos.length === 12 || digitos.length === 13) &&
    digitos.startsWith("55")
  ) {
    return digitos;
  }

  return "";
}

// Cada busca de horários recebe um número. Se o cliente trocar a data ou o
// barbeiro antes da resposta chegar, a resposta antiga é ignorada.
let buscaHorariosAtual = 0;

async function atualizarHorarios() {
  const numeroDaBusca = ++buscaHorariosAtual;

  selectHorario.innerHTML = `<option value="">Selecione o horário</option>`;

  const dataSelecionada = campoData.value;
  const barbeiroSelecionado = selectBarbeiro.value;
  const servicoSelecionado = selectServico.value;

  if (
    dataSelecionada === "" ||
    barbeiroSelecionado === "" ||
    servicoSelecionado === ""
  ) {
    return;
  }

  selectHorario.options[0].textContent = "Carregando horários...";
  selectHorario.disabled = true;

  const opcaoBarbeiro = selectBarbeiro.options[selectBarbeiro.selectedIndex];

  const opcaoServico = selectServico.options[selectServico.selectedIndex];

  const barbeiroId = Number(opcaoBarbeiro.dataset.id);
  const servicoId = Number(opcaoServico.dataset.id);

  const { data: horariosDisponiveis, error } = await clienteSupabase.rpc(
    "listar_horarios_disponiveis",
    {
      p_barbeiro_id: barbeiroId,
      p_servico_id: servicoId,
      p_data: dataSelecionada,
    },
  );

  if (numeroDaBusca !== buscaHorariosAtual) {
    return;
  }

  selectHorario.disabled = false;
  selectHorario.options[0].textContent = "Selecione o horário";

  if (error) {
    console.error("Erro ao carregar horários:", error);
    mensagemFormulario.textContent = "Não foi possível carregar os horários.";
    return;
  }

  for (let i = 0; i < horariosDisponiveis.length; i++) {
    const horario = horariosDisponiveis[i].horario.slice(0, 5);

    const opcao = document.createElement("option");

    opcao.value = horario;
    opcao.textContent = horario;

    selectHorario.appendChild(opcao);
  }

  if (selectHorario.options.length === 1) {
    selectHorario.options[0].textContent = "Nenhum horário disponível";

    selectHorario.options[0].disabled = true;
  }
}

formulario.addEventListener("submit", async function (evento) {
  evento.preventDefault();

  if (botaoAgendar.disabled) {
    return;
  }

  botaoAgendar.disabled = true;
  botaoAgendar.textContent = "Salvando...";

  try {
    linkWhatsapp.hidden = true;
    linkWhatsapp.href = "#";
    const nome = document.getElementById("nome").value;
    const telefone = document.getElementById("telefone").value;
    const servico = document.getElementById("servico").value;
    const barbeiro = document.getElementById("barbeiro").value;
    const horario = document.getElementById("horario").value;
    const categoria = document.getElementById("categoria").value;
    const data = document.getElementById("data").value;
    const codigoPlano = inputCodigoPlano.value.trim();

    if (categoria === "plano" && !/^\d{6}$/.test(codigoPlano)) {
      mensagemFormulario.textContent =
        "Informe o código do plano com 6 dígitos. Se ainda não tem, peça na barbearia.";
      return;
    }

    const opcaoBarbeiroSelecionada =
      selectBarbeiro.options[selectBarbeiro.selectedIndex];

    const whatsappBarbeiro = numeroWhatsapp(
      opcaoBarbeiroSelecionada.dataset.whatsapp,
    );

    const opcaoServicoSelecionada =
      selectServico.options[selectServico.selectedIndex];

    const barbeiroId = Number(opcaoBarbeiroSelecionada.dataset.id);
    const servicoId = Number(opcaoServicoSelecionada.dataset.id);

    const digitosTelefone = telefone.replace(/\D/g, "");

    if (digitosTelefone.length < 10 || digitosTelefone.length > 13) {
      mensagemFormulario.textContent =
        "Informe um WhatsApp válido com DDD, por exemplo (22) 99999-9999.";
      return;
    }

    if (!horario) {
      mensagemFormulario.textContent = "Escolha um horário disponível.";
      return;
    }

    mensagemFormulario.textContent = "";

    const { data: agendamentoCriado, error } = await clienteSupabase.rpc(
      "criar_agendamento_com_resumo",
      {
        p_nome_cliente: nome,
        p_telefone: telefone,
        p_barbeiro_id: barbeiroId,
        p_servico_id: servicoId,
        p_data: data,
        p_horario_inicio: horario,
        p_categoria: categoria,
        p_codigo_plano: categoria === "plano" ? codigoPlano : null,
      },
    );

    if (error) {
      console.error("Erro ao criar agendamento:", error);

      // 23P01 = a restrição do banco recusou um horário sobreposto
      // (acontece se outra pessoa confirmou o mesmo horário segundos antes).
      mensagemFormulario.textContent =
        error.code === "23P01"
          ? "Este horário acabou de ser reservado. Escolha outro."
          : error.message;

      // Se o problema foi o horário, recarrega a lista para que o horário
      // recém-ocupado desapareça. Outros erros mantêm a escolha do cliente.
      if (
        error.code === "23P01" ||
        /horário|indisponível/i.test(error.message || "")
      ) {
        atualizarHorarios();
      }

      return;
    }

    const resumoAgendamento = agendamentoCriado[0];

    // Código do plano errado ou bloqueado: o banco devolve a mensagem na
    // coluna "erro" (em vez de um erro) para não desfazer a contagem de tentativas.
    if (resumoAgendamento.erro) {
      mensagemFormulario.textContent = resumoAgendamento.erro;
      return;
    }

    const moeda = (valor) =>
      Number(valor).toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL",
      });

    const valorCobradoFormatado = moeda(resumoAgendamento.valor_cobrado);

    let valorTexto = valorCobradoFormatado;

    if (categoria === "plano") {
      if (Number(resumoAgendamento.valor_cobrado) === 0) {
        valorTexto = "Coberto pelo plano";
      } else if (Number(resumoAgendamento.valor_desconto) > 0) {
        valorTexto = `${valorCobradoFormatado} (o plano cobriu ${moeda(resumoAgendamento.valor_desconto)})`;
      }
    }

    const [anoAgendamento, mesAgendamento, diaAgendamento] = data.split("-");

    const dataFormatada = `${diaAgendamento}/${mesAgendamento}/${anoAgendamento}`;

    // Ex.: "segunda-feira, 7 de dezembro".
    const diaPorExtenso = new Date(
      Number(anoAgendamento),
      Number(mesAgendamento) - 1,
      Number(diaAgendamento),
    ).toLocaleDateString("pt-BR", {
      weekday: "long",
      day: "numeric",
      month: "long",
    });

    const nomeServico = servico.replace(" (a partir de)", "");

    // Mensagem pronta para o cliente remarcar ou cancelar. O aviso do novo
    // agendamento já chega ao barbeiro pelo Telegram, sem o cliente fazer nada.
    const mensagemWhatsapp =
      `Olá, ${barbeiro}! Preciso remarcar ou cancelar meu horário na Barbearia Gb2corte.\n\n` +
      `Cliente: ${nome}\n` +
      `Serviço: ${nomeServico}\n` +
      `Data: ${dataFormatada}\n` +
      `Horário: ${horario}`;

    // Sem um número válido cadastrado, o botão não aparece: o agendamento
    // já está salvo no banco, aparece no painel e o barbeiro é avisado no Telegram.
    const linkDoBarbeiro = whatsappBarbeiro
      ? `https://wa.me/${whatsappBarbeiro}?text=` +
        encodeURIComponent(mensagemWhatsapp)
      : "";

    mostrarConfirmacao({
      nome,
      servico: nomeServico,
      barbeiro,
      dia: diaPorExtenso,
      horario,
      valor: valorTexto,
      linkWhatsapp: linkDoBarbeiro,
    });

    // Limpa a escolha anterior, mas mantém nome e WhatsApp para o cliente
    // não digitar de novo se quiser marcar outro horário.
    formulario.reset();
    document.getElementById("nome").value = nome;
    document.getElementById("telefone").value = telefone;
    atualizarCampoCodigoPlano();
    atualizarHorarios();
  } catch (erro) {
    console.error("Erro inesperado no agendamento:", erro);

    mensagemFormulario.textContent =
      "Não foi possível confirmar o resultado. Confira no painel antes de tentar novamente.";
  } finally {
    botaoAgendar.disabled = false;
    botaoAgendar.textContent = "Confirmar agendamento";
  }
});
