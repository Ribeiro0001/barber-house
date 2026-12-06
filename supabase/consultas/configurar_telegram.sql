-- Guia de configuração dos avisos no Telegram.
-- Rode UM bloco por vez no SQL Editor do Supabase, trocando os valores
-- entre < >. Tudo está comentado para nada rodar por engano.
--
-- NUNCA salve o token do bot neste arquivo nem em outro arquivo do Git.

-- 0. Antes da migração: conferir se pg_net e o Vault estão disponíveis.
--    Esperado: pg_net aparece em "disponivel"; supabase_vault aparece em "instalada".
-- select name as disponivel, installed_version as instalada
-- from pg_available_extensions
-- where name in ('pg_net', 'supabase_vault');

-- 1. Guardar o token do bot (do @BotFather) no Vault, com o nome exato
--    telegram_bot_token. Prefira a tela do Vault no painel do Supabase
--    (procure por "Vault"), para o token não ficar no histórico do SQL Editor.
--    Pelo SQL, seria:
-- select vault.create_secret('<TOKEN_DO_BOT>', 'telegram_bot_token', 'Token do bot de avisos de agendamento');

-- 2. Cada barbeiro abre o bot no Telegram e toca em "Começar" (ou manda "oi").
--    Depois, abra no navegador (troque <TOKEN_DO_BOT>):
--      https://api.telegram.org/bot<TOKEN_DO_BOT>/getUpdates
--    Em cada mensagem, "chat": { "id": 123456789, "first_name": ... } é o chat_id.

-- 3. Ver o id de cada barbeiro:
-- select id, nome from public.barbeiros order by nome;

-- 4. Cadastrar quem recebe os avisos.
--    barbeiro_id preenchido: recebe só os agendamentos daquele barbeiro.
--    barbeiro_id null: recebe todos (dono ou recepção).
-- insert into public.telegram_destinos (chat_id, nome, barbeiro_id) values
--   ('<CHAT_ID>', '<NOME>', <ID_DO_BARBEIRO>),
--   ('<CHAT_ID_DO_DONO>', 'Dono', null);

-- 5. Mandar uma mensagem de teste para um chat:
-- select public.enviar_telegram('<CHAT_ID>', 'Teste de aviso da Barber House ✅');

-- 6. Ver a resposta do Telegram (alguns segundos depois).
--    status_code 200 = enviado. 400/403 = chat_id errado ou bot não iniciado.
--    401 = token errado.
-- select id, status_code, content::text, error_msg, created
-- from net._http_response
-- order by created desc
-- limit 5;

-- Outras ações:
-- Pausar os avisos de alguém:
-- update public.telegram_destinos set ativo = false where chat_id = '<CHAT_ID>';
-- Ver quem está cadastrado:
-- select * from public.telegram_destinos order by nome;
-- Trocar o token (ex.: se vazar, gere outro no @BotFather com /revoke):
-- select vault.update_secret(
--   (select id from vault.secrets where name = 'telegram_bot_token'),
--   '<NOVO_TOKEN>'
-- );
