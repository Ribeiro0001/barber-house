# Banco de dados da Barber House

A aplicação usa PostgreSQL e Supabase Auth. O JavaScript consulta os catálogos públicos de serviços e barbeiros e chama funções do banco por `clienteSupabase.rpc(...)`.

## Estrutura versionada

O export de 25/10/2026 contém 12 tabelas, 90 colunas, 43 constraints, 17 índices associados a chaves, 6 políticas RLS, 2 triggers de tabela ativos e 16 funções no esquema `public`.

A migração inicial reconstrói os objetos da aplicação e seus privilégios. Ela inclui 15 funções. A função `rls_auto_enable` e o event trigger `ensure_rls`, presentes no export, pertencem à configuração de infraestrutura observada no projeto e ficam registrados no snapshot. A migração habilita RLS explicitamente nas 12 tabelas, sem reinstalar esse mecanismo global.

| Caminho | Conteúdo |
| --- | --- |
| `migrations/20261025000000_estrutura_inicial.sql` | Tabelas, identidades, constraints, funções, triggers, RLS e grants dos objetos da aplicação. |
| `migrations/20261031000000_ranking_apenas_planos.sql` | Ranking mensal restrito aos atendimentos de plano. |
| `migrations/20261031010000_conclusao_com_adicionais.sql` | Registro dos adicionais e validação do plano na conclusão. |
| `migrations/20261031020000_bloquear_conclusao_futura.sql` | Impede concluir uma reserva antes da data agendada. |
| `migrations/20261031030000_planos_vigencia_30_dias.sql` | Vigência por pagamento, ativação e renovação de 30 dias. |
| `migrations/20261102000000_pontos_por_cobertura.sql` | Pontos somente por componentes realizados e cobertos, sobrancelha a R$ 10 e cobrança de adicionais avulsos. |
| `migrations/20261102010000_catalogo_cinco_planos.sql` | Catálogo de cinco planos com preços e coberturas confirmados. |
| `migrations/20261205000000_impedir_conflitos_agenda.sql` | Restrição de exclusão contra agendamentos sobrepostos e trigger que serializa bloqueios com agendamentos. |
| `migrations/20261206000000_codigo_do_plano.sql` | Código do plano (hash), limite de tentativas e exigência do código para agendar pelo plano. |
| `migrations/20261206010000_planos_perto_de_vencer.sql` | Lista de planos perto de vencer para os lembretes do painel. |
| `migrations/20261207000000_revogar_permissoes_amplas.sql` | Remove permissões de tabela não usadas por `anon` e `authenticated`. |
| `migrations/20261208000000_avisos_telegram.sql` | Aviso no Telegram do barbeiro a cada novo agendamento (pg_net, token no Vault, tabela `telegram_destinos`). |
| `migrations/20261209000000_balcao_despesas_financeiro.sql` | Atendimento sem agendamento (balcão, avulso ou plano), tabela `despesas` e `resumo_financeiro`. Despesas e financeiro só para o dono (admin), sempre por funções. |
| `migrations/20261219000000_historico_financeiro.sql` | Histórico do financeiro: `listar_lancamentos_financeiro` (só o dono) lista cada entrada e despesa do período com quem registrou; a conclusão de agendamentos passa a guardar quem concluiu. |
| `migrations/20261219010000_pontos_do_plano.sql` | Pontos do plano: atendimento pelo plano vale os pontos cheios do plano (Barba 20, Cabelo 40, Cabelo e Sobrancelha 50, Cabelo e Barba 60, completo 70). Adicionais fora do plano são cobrados e não geram pontos. |
| `migrations/20261219020000_assinantes_ativos.sql` | Assinantes ativos: `listar_assinantes_ativos` (equipe) lista quem tem plano valendo hoje, com plano, validade e telefone. |
| `migrations/20261222000000_adicionais_do_catalogo.sql` | Adicionais do catálogo: na conclusão, qualquer serviço individual ativo pode ser adicional, menos o que o plano cobre e o que já está no serviço agendado. |
| `consultas/verificar_antes_de_aplicar.sql` | Conferência somente leitura antes das migrations de 05 a 07/12/2026. |
| `consultas/inventario_permissoes.sql` | Inventário somente leitura das permissões de `anon` e `authenticated`. |
| `consultas/configurar_telegram.sql` | Guia comentado do bot: token no Vault, cadastro dos chats, teste de envio e troca de destinos. |
| `consultas/aplicar_cinco_planos.sql` | Instalador manual das duas correções anteriores em uma única transação para o banco que já usa vigências de 30 dias. |
| `snapshots/20261025_funcoes.sql` | As 16 definições exportadas, com corpos preservados. |
| `snapshots/20261025_metadados.json` | Estrutura e permissões extraídas dos catálogos do PostgreSQL. |
| `snapshots/20261025_politicas_fornecidas.sql` | As duas políticas fornecidas inicialmente pelo autor, também confirmadas no export de metadados. |
| `consultas/exportar_metadados.sql` | Consulta de leitura usada para obter o estado do banco. |
| `tests/` | Testes de recriação e fluxos em PostgreSQL em memória, usando PGlite. |

Os snapshots SQL e JSON contêm definições da estrutura. A migração de vigência inclui uma atualização condicionada ao único pagamento legado previamente conferido, preservando seu valor e as datas cadastradas. O snapshot de funções, isoladamente, não é um instalador: a migração resolve a ordem das dependências.

## Modelo de dados

| Tabela | Responsabilidade |
| --- | --- |
| `barbeiros` | Profissionais e contatos. |
| `servicos` | Serviços, preços, duração e pontuação. |
| `horarios_trabalho` | Expediente de cada profissional por dia da semana. |
| `bloqueios` | Períodos de indisponibilidade. |
| `agendamentos` | Reservas e estado dos atendimentos. |
| `atendimentos` | Histórico de serviços concluídos. |
| `perfis` | Vínculo entre Supabase Auth, administrador e barbeiro. |
| `clientes` | Clientes associados aos planos, com o hash do código do plano. |
| `tentativas_codigo_plano` | Códigos errados por telefone e bloqueio temporário; acessada só por funções. |
| `planos` | Catálogo de planos mensais. |
| `plano_servicos` | Descontos por serviço em cada plano. |
| `assinaturas` | Plano contratado e período de vigência. |
| `pagamentos_planos` | Pagamento, período coberto, responsável pelo registro e identificação única da operação; mês de referência para fechamento. |

## Regras no banco

- `criar_agendamento` obtém duração, preço e pontos do serviço e valida o profissional, a categoria e a data.
- Para planos, verifica assinatura ativa, vigência, pagamento confirmado que cubra a data agendada e desconto do serviço.
- `criar_agendamento_com_resumo` é a única entrada do site para agendar. Para planos, confere o código do plano antes de chamar `criar_agendamento`, que deixou de ser exposta pela API. Retorna o preço normal, o desconto e o valor cobrado; um código errado ou bloqueado volta na coluna `erro`, sem lançar exceção, para não desfazer a contagem de tentativas.
- Cinco códigos errados para o mesmo telefone em 15 minutos bloqueiam novas tentativas por 15 minutos. Toda falha de código recebe a mesma mensagem. `gerar_codigo_plano` cria um novo código (só a equipe) e libera o bloqueio.
- O trigger `trg_validar_novo_agendamento` roda antes de cada inserção e valida expediente, bloqueios e sobreposição.
- A restrição `agendamentos_sem_sobreposicao` (extensão `btree_gist`) recusa no próprio banco dois agendamentos não cancelados do mesmo barbeiro com horários que se cruzam. Horários vizinhos, como 09:00–09:30 e 09:30–10:00, são aceitos.
- O trigger `trg_validar_bloqueio_sem_agendamentos` usa a mesma trava da linha do barbeiro que `criar_agendamento`, para um bloqueio e um agendamento simultâneos não passarem juntos.
- `listar_planos_perto_de_vencer` lista, só para a equipe, assinaturas ativas que vencem nos próximos dias ou venceram há poucos dias, a partir de `assinaturas.data_fim`.
- O trigger `trg_registrar_atendimento_concluido` registra a conclusão no histórico, protegido por uma chave única de agendamento.
- As funções do painel verificam perfil ativo e restringem ações ao administrador ou ao barbeiro responsável.
- O ranking considera somente os atendimentos de plano concluídos no mês, no fuso `America/Sao_Paulo`. Novos avulsos têm zero pontos no agendamento e na conclusão.
- Os adicionais de pezinho, barba e sobrancelha ficam registrados; itens já incluídos no serviço base são recusados.
- A conclusão revalida a assinatura e o período pago para a data atual. Reservas futuras não podem ser concluídas.

### Cobertura e pontuação

O catálogo confirmado na migração `20261102010000_catalogo_cinco_planos.sql` é:

| Plano | Valor por 30 dias | Componentes incluídos | Pontos ao realizar todos |
| --- | --- | --- | --- |
| Cabelo | R$ 59,90 | Corte | 40 |
| Cabelo e Barba | R$ 89,90 | Corte e barba | 60 |
| Cabelo e Sobrancelha | R$ 79,90 | Corte e sobrancelha | 50 |
| Cabelo, Barba e Sobrancelha | R$ 99,90 | Corte, barba e sobrancelha | 70 |
| Barba | R$ 49,90 | Barba | 20 |

Os nomes anteriores Essencial, Clássico e Premium são atualizados mantendo seus IDs: Cabelo, Cabelo e Sobrancelha, e o plano completo, respectivamente. Os dois planos adicionais são cadastrados sem apagar assinaturas. O valor de um pagamento antigo permanece registrado, mesmo quando o catálogo muda; novas ativações e renovações usam o preço atual. O código de cada plano evita duplicações quando a atualização é repetida. Planos ativos desconhecidos ou duplicados interrompem a atualização para revisão.

Cada componente realizado e coberto pontua uma única vez: corte 40, barba 20 e sobrancelha 10. No plano completo, um atendimento de somente barba gera 20 pontos. Componentes avulsos não pontuam, mesmo para um cliente com plano ativo. Pezinho fica fora da cobertura dos cinco planos. Combos com pigmentação pontuam apenas pelos componentes cobertos que contêm.

A sobrancelha avulsa custa R$ 10. O combo Corte + Sobrancelha que estava em zero passa a R$ 40. Descontos e valores são calculados no banco pela cobertura do plano; a prévia no navegador usa os dados de `listar_agendamentos_painel_v2`. Adicionais fora da cobertura são somados ao valor do atendimento na conclusão, usando o preço do catálogo. Concluir um atendimento não processa um pagamento bancário.

As novas funções preservam as validações de acesso, pagamento e vigência. Atendimentos já concluídos não são recalculados. Reservas existentes mantêm o preço base registrado; a nova regra de pontos é aplicada quando forem concluídas.


## Ativação e renovação por período

A vigência usa datas inclusivas no fuso de São Paulo. Uma nova ativação começa hoje e termina em hoje + 29 dias: são 30 dias contando o dia da ativação. A renovação antecipada do mesmo plano começa no dia seguinte ao último dia válido e soma mais 30 dias. Após o vencimento, um novo período começa na confirmação do novo pagamento.

Cada pagamento possui `vigencia_inicio` e `vigencia_fim`. A renovação mantém os períodos de pagamentos anteriores, mesmo ao estender a assinatura. `mes_referencia` acompanha o mês em que o pagamento foi registrado e deixa de limitar o uso do plano na virada do mês.

A migração preserva a assinatura legada de 02/10/2026 a 02/11/2026, sem encurtá-la para 30 dias. O preenchimento legado só acontece se identificadores, datas e valor corresponderem ao registro conferido. Outro pagamento confirmado sem período conhecido interrompe a migração; sua vigência deve ser conferida antes da aplicação. Um banco de desenvolvimento vazio também pode aplicar a migração.

Qualquer perfil ativo de administrador ou barbeiro pode usar:

- `listar_planos_painel()`: lista planos ativos e seus preços.
- `registrar_pagamento_plano(p_nome_cliente, p_telefone, p_plano_id, p_forma_pagamento, p_pagamento_recebido, p_chave_operacao)`: registra um pagamento recebido e ativa ou renova o plano. O valor vem do catálogo no banco, e a confirmação de recebimento deve ser verdadeira.

O telefone é normalizado para os dígitos nacionais com DDD, aceitando o prefixo brasileiro +55. Cadastros duplicados após essa normalização exigem correção. A função registra quem confirmou o pagamento; ela não processa Pix, cartão ou transferência bancária.

A interface deve gerar um UUID por pagamento com `crypto.randomUUID()` e manter a mesma `p_chave_operacao` quando repetir uma solicitação cujo resultado não chegou. Repetir a mesma operação retorna o pagamento já registrado. Uma chave reaproveitada com outro cliente, plano, forma de pagamento ou usuário é recusada.

A função usa bloqueios durante o registro e permite várias renovações no mesmo mês. A troca de plano durante uma vigência ativa permanece bloqueada, pois proporcionalidade e mudança de cobertura ainda não foram definidas.

O painel permite ativação e renovação após confirmar o recebimento do pagamento. O fluxo de agendamento com renovação pendente continua sendo uma etapa separada: o agendamento online ainda exige cobertura para a data selecionada.

## Preparar um banco de desenvolvimento vazio

1. Crie um novo projeto Supabase para desenvolvimento. Ele fornece `auth.users`, `auth.uid()` e os papéis `anon`, `authenticated` e `service_role`.
2. No SQL Editor desse projeto novo, execute todas as migrations em ordem de nome, começando por `migrations/20261025000000_estrutura_inicial.sql`, como `postgres` ou pelo mecanismo padrão de migrations do Supabase, que usa esse proprietário.
3. Cadastre dados de demonstração para serviços, barbeiros, expediente e planos. A migração cria a estrutura sem copiar os dados do projeto original.
4. Crie uma conta no Supabase Auth e, como proprietário do banco, associe seu UUID a um perfil administrativo ativo em `public.perfis`.
5. Configure a URL e a chave pública do novo projeto em `js/supabase.js` e execute o frontend com um servidor estático.

Esta migração inicial destina-se a um esquema sem as tabelas da aplicação. No projeto que já está funcionando, ela serve como baseline versionada; não deve ser executada novamente. O vínculo com o histórico remoto do Supabase CLI precisa ser feito separadamente antes de usar `db push` naquele projeto.

A migração inicial preserva os grants do export, incluindo privilégios amplos como `TRUNCATE`, `REFERENCES`, `TRIGGER` e `MAINTAIN`. A migração `20261207000000_revogar_permissoes_amplas.sql` os remove: `anon` e `authenticated` ficam só com `SELECT` em `servicos` e `barbeiros`, e a equipe com acesso a `perfis` conforme as políticas RLS. O resto passa por funções `SECURITY DEFINER`. `consultas/inventario_permissoes.sql` mostra as permissões reais do banco. As configurações globais, os defaults de papéis gerenciados, o conteúdo de Auth e as extensões do serviço ficam sob administração do Supabase.

O Supabase concede por padrão acesso de `anon` e `authenticated` a tabelas e funções novas no schema `public`. Por isso, cada nova migration deve revogar explicitamente o que não for público, como as migrations recentes fazem.

As funções antigas `listar_agendamentos_admin` e `listar_ranking_mensal` não verificam o usuário em seus corpos, mas o export confirma que `anon` e `authenticated` não podem executá-las. A migração preserva essa restrição.

## Validação local

Com Node.js e npm disponíveis, execute a partir da raiz do repositório:

```sh
npm ci --prefix supabase/tests
npm test --prefix supabase/tests
```

Os testes usam PostgreSQL 18.6 via PGlite 0.5.11 em memória. O banco de origem informado pelo export é PostgreSQL 17.6. Um adaptador mínimo de `auth.users` e `auth.uid()` é criado somente no banco descartável dos testes.

A verificação confere tabelas, colunas, constraints, índices, identidades, políticas, triggers e privilégios dos papéis em relação ao export. O teste `validar_banco.cjs` mantém a comparação da migração inicial com o snapshot e executa 28 verificações de fluxo desse estado original, incluindo:

- Catálogos públicos com somente registros ativos e bloqueio de acesso direto a clientes.
- Restrição de funções privadas para visitantes.
- Agendamento válido, sobreposição, expediente e data passada.
- Criação e desativação de bloqueios.
- Acesso ao painel e alteração de status por profissional.
- Registro único de conclusão e atualização do ranking.
- Desconto de plano pago e rejeição de plano sem pagamento confirmado.
- Liberação de horário após cancelamento.

`validar_planos_30_dias.cjs` aplica as migrations seguintes com dados fictícios e executa outras 36 verificações: preservação do legado, novas vigências, renovação antecipada e após vencimento, várias renovações no mesmo mês, agendamento na virada do mês, validação na conclusão, repetição da operação, normalização de telefone, preços e permissões. Uma verificação também confirma que pagamentos legados desconhecidos interrompem a migração com rollback.

`validar_pontos_cobertura.cjs` verifica a regra mais recente em outro banco descartável: componentes cobertos, adicionais avulsos, pigmentação, preços, prévia do painel, acesso e preservação do histórico. Também executa prévias com a função JavaScript real do formulário. `validar_bloqueios_painel.cjs` cobre os fluxos do painel de bloqueios com DOM e Supabase simulados.

`validar_cinco_planos.cjs` verifica o catálogo atual, os cinco preços, cada cobertura, a preservação dos pagamentos e assinaturas, renovação com novo valor, pontuação e cobrança de serviços e adicionais, os cards públicos, o seletor real do painel e os caminhos de instalação com ou sem a correção anterior de pontos.

Os testes seguintes aplicam todas as migrations em ordem e carregam as extensões `btree_gist` e `pgcrypto` do PGlite:

- `validar_conflitos_agenda.cjs`: 15 verificações de sobreposição, horários vizinhos, cancelamento, bloqueios e da restrição recusando conflitos mesmo sem o trigger. Também confirma que a migração para sem aplicar nada se já existirem sobreposições.
- `validar_codigo_plano.cjs`: 19 verificações do código do plano, incluindo hash, código certo e errado, mensagem única, bloqueio após cinco erros, novo código e permissões.
- `validar_planos_perto_de_vencer.cjs`: 9 verificações de permissões, período listado e saída da lista após renovação ou reativação.
- `validar_permissoes.cjs`: 22 verificações usando a própria consulta de inventário, garantindo que só o catálogo fica aberto e que o agendamento e o painel continuam funcionando.
- `validar_avisos_telegram.cjs`: 27 verificações de quem recebe o aviso, texto da mensagem, agendamento recusado sem aviso, falha no envio sem bloquear o agendamento e permissões. O pg_net e o Vault são simulados; nenhuma mensagem real é enviada.
- `validar_balcao_financeiro.cjs`: 49 verificações do atendimento na hora (avulso, plano, toque duplo, barbeiro só registra os seus, desfazer só no mesmo dia), despesas e resumo financeiro (só o dono, valores e permissões).
- `validar_pontos_do_plano.cjs`: 13 verificações dos pontos do plano: os 5 planos, adicional fora do plano cobrado sem pontos, Nevou no plano completo (70 pontos e R$ 110), avulso e atendimento na hora.
- `validar_assinantes_ativos.cjs`: 9 verificações dos assinantes ativos: só a equipe vê, entram os planos valendo hoje (inclusive o que vence hoje), ficam de fora vencidos, cancelados e clientes desativados.
- `validar_adicionais_catalogo.cjs`: 12 verificações dos adicionais do catálogo: lista filtrada, preços, pontos e recusa de combo, serviço desativado, nome fora do catálogo e adicional repetido.
- `validar_historico_financeiro.cjs`: 22 verificações do histórico do financeiro: só o dono vê, cada tipo de lançamento com quem registrou, conclusão guardando quem concluiu e somas batendo com `resumo_financeiro`.

Essa validação não cobre emissão de tokens pelo Supabase Auth, chamadas pela API HTTP ou concorrência entre conexões reais: o PGlite usa uma única conexão, e a corrida é simulada desligando o trigger. Os testes não se conectam ao projeto remoto.

## Atualizar o export

Execute `consultas/exportar_metadados.sql` em uma nova consulta no SQL Editor e exporte o resultado como CSV. A coluna `estrutura` contém o JSON com as definições e permissões. As funções são exportadas separadamente com `pg_get_functiondef`.

Os próximos ajustes do banco devem ser registrados em novas migrations, mantendo a migração inicial como registro do estado recebido.
