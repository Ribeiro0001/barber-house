# Barber House — Barbearia Gb2corte

Sistema web de agendamento e acompanhamento de atendimentos para uma barbearia real, a Barbearia Gb2corte (Cidade Praiana, Rio das Ostras — RJ).

Site: https://ribeiro0001.github.io/barber-house/ Projeto em desenvolvimento, com frontend em HTML, CSS e JavaScript e backend gerenciado no Supabase.

## Problema e proposta

Os atendimentos e planos eram registrados em um caderno, enquanto os agendamentos ficavam em outro aplicativo. A proposta é reunir agenda, planos e acompanhamento da produtividade em um único sistema.

## Implementação atual

**Página pública (clientes)**

- Página da Gb2corte: serviços e preços lidos do banco, planos, Instagram e localização com link para o Google Maps. Contatos centralizados em `js/contatos.js`.
- Planos de 30 dias com o passo a passo para assinar e formulário de agendamento: serviço, barbeiro, data e horário.
- Horários livres calculados no banco a partir do expediente, dos bloqueios e dos agendamentos existentes.
- Agendamento avulso ou pelo plano, com valor calculado no banco.
- Agendamento pelo plano exige o WhatsApp do cliente e o **código do plano** de 6 dígitos.
- Tela de confirmação com o resumo do agendamento e um botão de WhatsApp para o cliente remarcar ou cancelar com o barbeiro (o aviso do novo horário já chega pelo Telegram).
- Aviso automático no **Telegram** do barbeiro a cada novo agendamento (e, se cadastrado, do dono).

**Painel (equipe)**

- Login por e-mail e senha usando Supabase Auth, com acesso por perfil (admin ou barbeiro). O login fica guardado no aparelho.
- Pode ser instalado na tela inicial do celular como app (`equipe.webmanifest`): abre direto na agenda, em tela cheia.
- Painel em abas: **Agenda**, **Na hora**, **Planos** e **Financeiro** (só o dono).
- Agenda com filtros por data, profissional e status; conclusão com adicionais e cancelamento.
- Aviso para conferir a identidade do cliente ao concluir um atendimento pelo plano.
- Ativação e renovação de planos após o pagamento recebido, com mensagem pronta para o cliente pelo WhatsApp (validade, código e como agendar).
- Geração de um novo código do plano quando o cliente esquecer.
- Lista de **planos perto de vencer** (próximos 7 dias ou vencidos há até 7 dias), com lembrete pronto pelo WhatsApp.
- Lista de **assinantes ativos** (quem tem plano valendo hoje), com validade e atalho para o WhatsApp.
- Ranking de pontos e cadastro, listagem e desativação de bloqueios de horário.
- **Atendimento na hora**: registra quem chegou sem agendamento (avulso ou de plano). O banco confere o plano pelo telefone e calcula valor e pontos; não ocupa horário na agenda.
- **Despesas e financeiro** (só o dono): lançamento, edição e exclusão de despesas; resumo do período com entradas (serviços e planos), despesas, saldo e totais por barbeiro. Cada linha do resumo abre o histórico dos lançamentos, com data, cliente, barbeiro e quem registrou.

As mensagens de WhatsApp usam links `wa.me`: o WhatsApp abre com o texto preenchido e quem envia é a pessoa. A única mensagem automática é o aviso de novo agendamento para a equipe no Telegram, enviado pelo banco com um bot cujo token fica no Vault do Supabase (veja `supabase/consultas/configurar_telegram.sql`). Um problema nesse aviso nunca impede o agendamento.

**Regras e proteções no banco**

- O banco recusa dois agendamentos sobrepostos para o mesmo barbeiro, mesmo que cheguem ao mesmo tempo (restrição de exclusão em `agendamentos`).
- Bloqueios e agendamentos do mesmo barbeiro são gravados um de cada vez, para um não passar por cima do outro.
- O código do plano é guardado apenas como hash. Cinco códigos errados em 15 minutos bloqueiam novas tentativas para aquele telefone, e toda falha recebe a mesma mensagem, sem revelar quem tem plano.
- Visitantes só leem diretamente o catálogo (`servicos` e `barbeiros`). Todo o resto passa por funções do banco que conferem o perfil de quem chama.
- Despesas e financeiro só respondem ao perfil admin; a tabela `despesas` não é acessível diretamente por nenhum papel público.

As funções SQL incluem regras de assinatura, vigência de 30 dias, pagamento, pontuação, duração do serviço e acesso por perfil. Triggers validam novos agendamentos, bloqueios, a data de conclusão e a cobertura dos planos, e registram os atendimentos concluídos. A estrutura do banco, as migrations e os testes estão documentados em [supabase/](supabase/README.md).

## Tecnologias e responsabilidades

| Tecnologia | Uso no projeto |
| --- | --- |
| HTML e CSS | Estrutura das páginas, formulários e layout responsivo. |
| JavaScript | Eventos, validações de interface, filtros e exibição dos dados. |
| Supabase Auth | Autenticação e sessão dos usuários do painel. |
| Supabase JS | Consultas às tabelas e chamadas de funções com `rpc()`. |
| PostgreSQL | Persistência dos dados relacionais e políticas de acesso. |
| SQL e PL/pgSQL | Consultas, funções, regras de agendamento e funções de trigger. |

Os dados de negócio ficam no PostgreSQL. O projeto não possui um servidor Node.js próprio nesta versão.

## Organização do código

| Caminho | Responsabilidade |
| --- | --- |
| `index.html` | Página pública e formulário de agendamento. |
| `login.html` | Autenticação da equipe. |
| `agenda.html` | Painel em abas: agenda, atendimento na hora, planos e financeiro. |
| `equipe.webmanifest` | Configuração do painel como app na tela inicial do celular. |
| `css/style.css` | Estilos das páginas. |
| `js/supabase.js` | Configuração do cliente Supabase (URL e chave pública). |
| `js/contatos.js` | Endereço, Instagram e demais contatos da página pública. |
| `js/pagina.js` | Menu, lista de serviços e animações da página pública. |
| `js/agendamento.js` | Catálogos, horários, código do plano e envio do agendamento. |
| `js/login.js` | Envio das credenciais e tratamento do login. |
| `js/agenda.js` | Sessão, perfil, filtros e ações do painel. |
| `js/planos.js` | Ativação e renovação de planos, código do plano e mensagens de WhatsApp. |
| `js/vencimentos.js` | Lista de planos perto de vencer e lembretes de WhatsApp. |
| `js/assinantes.js` | Lista de assinantes ativos na aba Planos. |
| `js/abas.js` | Troca de abas do painel. |
| `js/balcao.js` | Atendimento na hora (sem agendamento). |
| `js/financeiro.js` | Resumo financeiro e despesas (só o dono). |
| `js/app.js` | Dica para instalar o painel na tela inicial. |
| `supabase/` | Migrations, consultas de conferência, testes e documentação do banco. |

## Executar o frontend

1. Clone o repositório e abra a pasta no VS Code.
2. Configure em `js/supabase.js` a URL e a chave pública de um projeto Supabase com o banco correspondente.
3. Sirva a pasta com uma ferramenta como Live Server e abra `index.html`.
4. Para acessar o painel, utilize um usuário do Supabase Auth associado a um perfil ativo em `public.perfis`.

O cliente Supabase JS é carregado por CDN e exige conexão com a internet. A chave utilizada no navegador deve ser pública; chaves secretas e credenciais do banco ficam fora do frontend.

Para preparar um banco de desenvolvimento vazio, siga as instruções de [instalação e testes do banco](supabase/README.md). As migrations e os principais fluxos são testados em um PostgreSQL local em memória, com dados fictícios (`npm test --prefix supabase/tests`).

## Publicação

O site é publicado pelo GitHub Pages a partir da branch `main`: um `git push` atualiza o site em cerca de 1 a 2 minutos. Os arquivos CSS e JS são referenciados com `?v=` nos HTML; aumente esse número quando alterá-los, para o navegador não usar a versão antiga.

Quando uma mudança envolve banco e site juntos:

1. Rode as consultas de conferência de `supabase/consultas/` no SQL Editor (são somente leitura).
2. Aplique as novas migrations no SQL Editor, em ordem de nome, num horário sem movimento.
3. Faça o `git push` logo em seguida, para site e banco ficarem compatíveis.
4. Teste no site real um agendamento avulso, um pelo plano e as ações do painel.

## Próximas entregas

- Testar a concorrência real (duas confirmações no mesmo horário ao mesmo tempo) no Supabase.
- Recriar o banco em um projeto Supabase de desenvolvimento, para testar mudanças sem usar a produção.
- Registrar a forma de pagamento (Pix, dinheiro, cartão) dos atendimentos, para o fechamento do caixa.
- Registrar no painel quais lembretes de vencimento já foram enviados.
- Definir as regras de troca de plano durante uma vigência ativa.
- Evoluir o controle dos planos e a distribuição dos valores entre os barbeiros.
