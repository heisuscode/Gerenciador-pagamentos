# Lembrete automático de mensalidade (Google Apps Script, grátis)

Todo dia, por volta das 9h, o script pergunta ao site quais mensalidades vencem em até 5 dias, envia o e-mail com o Pix e marca como enviado.

1. No site: Configurações → Empresa, preencha nome, cidade/foro e **Chave Pix**. Confira se o cliente tem e-mail.
2. Crie um token: um texto aleatório de 32 caracteres ou mais. No PowerShell, o comando abaixo gera um e já copia:
   `[guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N') | Set-Clipboard`
3. Na Vercel (Settings → Environment Variables, Production) crie `HEISUS_API_TOKEN` com esse texto e faça um **Redeploy**.
4. Entre em https://script.google.com com o Gmail da empresa → **Novo projeto** → apague tudo e cole o conteúdo de `lembretes.gs`.
5. Engrenagem (Configurações do projeto) → **Propriedades do script** → propriedade `HEISUS_API_TOKEN`, valor: o mesmo token.
6. No editor, escolha a função **ligar** e clique em **Executar**. O Google pede autorização para enviar e-mail na sua conta.

Para testar, cadastre uma mensalidade com o seu próprio e-mail como cliente, vencendo em até 5 dias.

Limite do Gmail comum: 100 destinatários por dia. As mensalidades são criadas quando o projeto de aluguel é marcado como entregue (12 por vez).

A nota fiscal é emitida à mão no Emissor Nacional (a tela de cada cobrança mostra os dados para copiar) e o PDF é anexado na própria cobrança.
