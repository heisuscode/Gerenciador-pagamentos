// Lembrete de mensalidade 5 dias antes. Passo a passo em lembretes.md.
// O token NÃO vai neste arquivo: fica em "Propriedades do script" com o nome HEISUS_API_TOKEN.
const SITE = 'https://heisus-pagamentos.vercel.app';

function enviarLembretes() {
  const token = PropertiesService.getScriptProperties().getProperty('HEISUS_API_TOKEN');
  const opcoes = { headers: { Authorization: 'Bearer ' + token } };
  const lista = JSON.parse(UrlFetchApp.fetch(SITE + '/api/lembretes', opcoes).getContentText());
  const erros = [];
  // Um e-mail com problema não pode travar os outros.
  for (const l of lista) {
    try {
      MailApp.sendEmail(l.email, l.assunto, l.texto, { htmlBody: l.html, name: 'Heisus Code' });
      UrlFetchApp.fetch(SITE + '/api/lembretes/' + l.charge_id + '/enviado', Object.assign({ method: 'post' }, opcoes));
    } catch (erro) {
      erros.push('cobrança ' + l.charge_id + ': ' + erro.message);
    }
  }
  if (erros.length) throw new Error(erros.join(' | ')); // o Google avisa a falha por e-mail
}

// Rode UMA vez: agenda o envio diário às 9h e já faz o primeiro.
function ligar() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('enviarLembretes').timeBased().everyDays(1).atHour(9).inTimezone('America/Sao_Paulo').create();
  enviarLembretes();
}
