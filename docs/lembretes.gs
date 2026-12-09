// Automações do Heisus Code na sua conta Google. Passo a passo em lembretes.md.
// Nenhuma senha vai neste arquivo: tudo fica em "Propriedades do script".
//   HEISUS_API_TOKEN   (obrigatória)
//   CALLMEBOT_NUMERO   (opcional, o SEU WhatsApp com 55 e DDD)
//   CALLMEBOT_APIKEY   (opcional, a chave que o CallMeBot responder)
const SITE = 'https://heisus-pagamentos.vercel.app';
const AVISO_PARA = 'voce@example.com'; // quem recebe o resumo do dia
const PASTA_BACKUP = 'heisus pagamentos db backup';

const propriedade = nome => PropertiesService.getScriptProperties().getProperty(nome);
const buscar = (caminho, extra) => UrlFetchApp.fetch(SITE + caminho, Object.assign({ headers: { Authorization: 'Bearer ' + propriedade('HEISUS_API_TOKEN') } }, extra));

function enviarEmails_(emails, erros) {
  // Um e-mail com problema não pode travar os outros.
  for (const l of emails) {
    try {
      const opcoes = { name: 'Heisus Code' };
      if (l.html) opcoes.htmlBody = l.html;
      if (l.anexo) opcoes.attachments = [Utilities.newBlob(Utilities.base64Decode(l.anexo.base64), 'application/pdf', l.anexo.nome)];
      MailApp.sendEmail(l.email, l.assunto, l.texto, opcoes);
      buscar(l.confirmar, { method: 'post' });
    } catch (erro) {
      erros.push(l.confirmar + ': ' + erro.message);
    }
  }
}

// Todo dia às 12h: lembretes antes do vencimento, avisos de atraso e o seu resumo.
function enviarLembretes() {
  const tarefas = JSON.parse(buscar('/api/tarefas').getContentText());
  const erros = [];
  enviarEmails_(tarefas.emails, erros);
  const aviso = tarefas.aviso;
  if (aviso) {
    MailApp.sendEmail(AVISO_PARA, aviso.assunto, aviso.texto + '\n\n' + SITE, { name: 'Heisus Code' });
    const numero = propriedade('CALLMEBOT_NUMERO'), chave = propriedade('CALLMEBOT_APIKEY');
    if (numero && chave) {
      try {
        UrlFetchApp.fetch('https://api.callmebot.com/whatsapp.php?phone=' + encodeURIComponent(numero) + '&apikey=' + encodeURIComponent(chave) + '&text=' + encodeURIComponent(aviso.whatsapp));
      } catch (erro) {
        erros.push('aviso no WhatsApp falhou'); // sem detalhes: a mensagem do Google traria a sua chave
      }
    }
  }
  if (erros.length) throw new Error(erros.join(' | ')); // o Google avisa a falha por e-mail
}

// De hora em hora: recibos que você pediu para enviar por e-mail.
function enviarRecibos() {
  const erros = [];
  enviarEmails_(JSON.parse(buscar('/api/tarefas?so=recibos').getContentText()).emails, erros);
  if (erros.length) throw new Error(erros.join(' | '));
}

// Toda segunda: cópia dos dados e dos arquivos na pasta PASTA_BACKUP do seu Drive.
function backup() {
  const copia = JSON.parse(buscar('/api/backup').getContentText());
  const pastas = DriveApp.getFoldersByName(PASTA_BACKUP);
  const pasta = pastas.hasNext() ? pastas.next() : DriveApp.createFolder(PASTA_BACKUP);
  const hoje = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');
  pasta.createFile('dados-' + hoje + '.json', JSON.stringify(copia.dados, null, 1), 'application/json');
  for (const a of copia.arquivos) {
    if (!pasta.getFilesByName(a.nome).hasNext()) pasta.createFile(buscar('/api/backup/' + a.caminho).getBlob().setName(a.nome));
  }
}

// Rode UMA vez (e de novo sempre que trocar este arquivo): agenda tudo e já executa.
function ligar() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  const agenda = nome => ScriptApp.newTrigger(nome).timeBased();
  agenda('enviarLembretes').everyDays(1).atHour(12).inTimezone('America/Sao_Paulo').create();
  agenda('enviarRecibos').everyHours(1).create();
  agenda('backup').onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(8).inTimezone('America/Sao_Paulo').create();
  backup();
  enviarLembretes();
}
