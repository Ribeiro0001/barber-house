# Barber House — instruções do projeto

## Objetivo
Preparar o sistema para uso real em uma barbearia, priorizando agendamentos, facilidade de uso no celular e uma administração simples.

Sou estudante de Ciência da Computação, aprendendo HTML, CSS e JavaScript. Quero colocar o projeto para funcionar e entender as alterações feitas.

## Antes de implementar
- Examine os arquivos, as dependências e a estrutura do projeto.
- Identifique o que já funciona, o que está incompleto e os erros encontrados.
- Confira a integração com o Supabase e a estrutura do banco disponível.
- Não invente tabelas, colunas, credenciais ou funcionalidades existentes.
- Se não conseguir acessar algum recurso, explique a limitação e peça somente o necessário para continuar.

## Como trabalhar
- Preserve funcionalidades existentes e siga os padrões do projeto.
- Faça alterações pequenas, organizadas e fáceis de revisar.
- Evite reescrever o sistema inteiro ou adicionar dependências sem necessidade.
- Resolva decisões técnicas rotineiras com autonomia.
- Peça confirmação antes de excluir dados reais, alterar produção, gerar custos ou executar mudanças irreversíveis.
- Não faça deploy nem envie mensagens reais aos clientes sem autorização.

## Prioridades
1. Validar o fluxo de agendamento: serviço, barbeiro, data e horário.
2. Conferir disponibilidade e impedir conflitos de horário, inclusive no banco.
3. Garantir que a administração consiga consultar e gerenciar os agendamentos.
4. Melhorar a experiência no celular e reduzir os cliques nas tarefas frequentes.
5. Revisar os recursos financeiros existentes antes de ampliar funcionalidades.

Ranking, notificações e outras melhorias devem ser avaliados após o funcionamento do fluxo principal.

## Supabase e segurança
- Confira autenticação, permissões e políticas RLS.
- Clientes não devem conseguir consultar dados pessoais de outros clientes nem acessar funções administrativas.
- Nunca exponha chaves privilegiadas, senhas ou tokens no frontend ou no Git.
- Quando precisar alterar o banco, prepare uma migração e explique seu efeito.
- Não desative proteções para contornar erros.

## Validação e explicações
- Execute as verificações disponíveis e teste os fluxos afetados.
- Não declare algo como testado quando não foi possível verificar.
- Ao concluir cada etapa, explique em português:
  - O que mudou e por quê.
  - Como testar.
  - O que ainda falta para uso real.
- Explique os conceitos principais em linguagem acessível, usando exemplos do próprio código.
