// E-mail do lembrete. Tabelas e estilo inline porque clientes de e-mail ignoram o resto; a logo é texto, então aparece mesmo com imagens bloqueadas.
const esc=value=>String(value).replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);
export const signature=name=>!name||/heisus/i.test(name)?name||'Heisus Code':`Heisus Code - ${name}`;

export function reminderHtml({client,project,amount,due,pix,instructions,company,overdue}){
 const font="font-family:Segoe UI,Helvetica,Arial,sans-serif";
 const row=(content,style='')=>`<tr><td style="padding:0 32px;${style}">${content}</td></tr>`;
 const step=(n,text)=>`<tr><td valign="top" width="30" style="padding:0 0 10px"><div style="width:22px;height:22px;border-radius:11px;background:#e8eafe;color:#3d48c4;font-size:12px;font-weight:700;line-height:22px;text-align:center">${n}</div></td><td style="padding:1px 0 10px;font-size:14px;line-height:20px;color:#3a4256">${text}</td></tr>`;
 const payment=pix?row(`<div style="border:2px dashed #98c0ef;border-radius:12px;background:#f3f8fe;padding:16px 18px"><div style="font-size:13px;font-weight:700;color:#05060f;padding-bottom:8px">Pix copia e cola</div><div style="font-family:Consolas,Menlo,monospace;font-size:13px;line-height:20px;color:#1c2740;word-break:break-all;-webkit-user-select:all;user-select:all">${esc(pix)}</div></div>`,'padding-top:8px')
  +row(`<table role="presentation" cellpadding="0" cellspacing="0" border="0">${step(1,'Selecione o código acima inteiro e copie.')}${step(2,'No app do seu banco, abra <b>Pix</b> e escolha <b>Pix copia e cola</b>.')}${step(3,`Confira o nome <b>${esc(company||'Heisus Code')}</b> e o valor antes de confirmar.`)}</table>`,'padding-top:20px'):'';
 return `<!doctype html><html lang="pt-BR"><body style="margin:0;padding:0;background:#eef1f7;${font}">
<div style="display:none;max-height:0;overflow:hidden">${esc(amount)} com vencimento em ${esc(due)}. O código Pix está aqui dentro.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eef1f7"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;${font}">
<tr><td style="background:#05060f;padding:22px 32px"><span style="display:inline-block;background:#b4d3f4;color:#05060f;font-weight:700;font-size:15px;border-radius:6px;padding:5px 8px">HEISUS</span><span style="display:inline-block;color:#e6eefa;font-weight:700;font-size:15px;padding:5px 7px">CODE</span></td></tr>
${row(`Olá, ${esc(client)}!`,'padding-top:28px;font-size:16px;color:#05060f')}
${row(overdue?`Não identificamos o pagamento do projeto <b>${esc(project)}</b>.`:`A mensalidade de <b>${esc(project)}</b> está chegando.`,'padding-top:6px;font-size:15px;line-height:22px;color:#3a4256')}
${row(`<div style="font-size:38px;line-height:44px;font-weight:700;color:#05060f">${esc(amount)}</div><div style="font-size:15px;color:#3d48c4;font-weight:600;padding-top:2px">${overdue?'Venceu em':'Vence em'} ${esc(due)}</div>`,'padding-top:20px;padding-bottom:16px')}
${payment}
${instructions?row(esc(instructions).replace(/\n/g,'<br>'),'padding-top:10px;font-size:14px;line-height:21px;color:#3a4256'):''}
${row((overdue?'Se você já pagou, é só responder este e-mail com o comprovante.':'Se você já pagou, pode desconsiderar este e-mail. Ficou com alguma dúvida? É só responder.'),'padding-top:14px;padding-bottom:24px;font-size:13px;line-height:19px;color:#6b7387')}
<tr><td style="border-top:1px solid #e4e8f0;padding:18px 32px;font-size:13px;color:#3a4256;font-weight:600">${esc(signature(company))}</td></tr>
</table></td></tr></table></body></html>`;
}
