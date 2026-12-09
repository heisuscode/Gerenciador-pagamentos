# Automações no Google Apps Script (grátis)

| Quando | O que faz |
|---|---|
| Todo dia, 12h | Lembrete de mensalidade (até 5 dias antes), aviso de atraso (3 a 30 dias depois, uma vez) e o resumo por e-mail para a equipe (lista em `AVISO_PARA`) |
| De hora em hora | Envia os recibos que você pediu em "Enviar por e-mail" |
| Segunda, 8h | Copia dados, notas, comprovantes e contratos assinados para a pasta "heisus pagamentos db backup" do seu Drive |

## Ligar ou atualizar

1. No site: Configurações → Empresa, preencha nome, cidade/foro e **Chave Pix**. Confira se o cliente tem e-mail.
2. Token (só na primeira vez): no PowerShell, o comando abaixo gera um e copia:
   `[guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N') | Set-Clipboard`
   Crie `HEISUS_API_TOKEN` com ele na Vercel (Settings → Environment Variables, Production), faça um **Redeploy** e repita em Propriedades do script.
3. Em https://script.google.com abra o projeto, apague tudo e cole o conteúdo de `lembretes.gs`. Salve.
4. Escolha a função **ligar** e clique em **Executar**. O Google pede autorização para enviar e-mail e usar o Drive.

## Aviso no seu WhatsApp (opcional)

Usa o CallMeBot, um serviço de terceiros **gratuito só para uso pessoal**. A mensagem leva apenas quantidades e valores.

1. Siga https://www.callmebot.com/blog/free-api-whatsapp-messages/ (o número do robô aparece lá; às vezes não há vaga).
2. Em Propriedades do script, crie `CALLMEBOT_NUMERO` (seu número com 55 e DDD) e `CALLMEBOT_APIKEY` (a chave recebida).

## Cuidados

- Quem tiver o `HEISUS_API_TOKEN` consegue baixar a cópia completa do sistema. Não mostre nem envie para ninguém.
- Não compartilhe a pasta "heisus pagamentos db backup": ela tem CPF e documentos de clientes.
- Limite do Gmail comum: 100 destinatários por dia.

A nota fiscal é emitida à mão no Emissor Nacional (a tela de cada cobrança mostra os dados para copiar) e o PDF é anexado na própria cobrança.
