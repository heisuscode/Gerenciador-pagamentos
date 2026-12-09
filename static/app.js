document.querySelectorAll('[data-back]').forEach(link=>link.addEventListener('click',event=>{
  if (history.length > 1) { event.preventDefault(); history.back(); }
}));

// Menu lateral em gaveta no celular.
const navToggle=document.querySelector('.nav-toggle');
const sidebar=document.getElementById('sidebar');
const scrim=document.querySelector('.scrim');
const setNav=open=>{
  if (!sidebar) return;
  sidebar.classList.toggle('open',open);
  if (scrim) scrim.hidden=!open;
  navToggle?.setAttribute('aria-expanded',String(open));
  if (open) sidebar.querySelector('nav a')?.focus(); else if (sidebar.contains(document.activeElement)) navToggle?.focus();
};
navToggle?.addEventListener('click',()=>setNav(!sidebar.classList.contains('open')));
document.querySelectorAll('[data-nav-close]').forEach(el=>el.addEventListener('click',()=>setNav(false)));

// Mostrar/ocultar senha.
document.querySelectorAll('[data-reveal]').forEach(btn=>btn.addEventListener('click',()=>{
  const input=btn.parentElement.querySelector('input');
  const show=input.type==='password';
  input.type=show?'text':'password';
  btn.setAttribute('aria-pressed',String(show));
  btn.setAttribute('aria-label',show?'Ocultar senha':'Mostrar senha');
  btn.querySelector('use')?.setAttribute('href','/static/icons.svg#'+(show?'olho-off':'olho'));
}));

// Evita envio duplo e mostra que está processando.
document.querySelectorAll('form[data-loading]').forEach(form=>form.addEventListener('submit',()=>{
  const btn=form.querySelector('button:not([type=button])');
  if (btn) { btn.disabled=true; btn.textContent='Entrando…'; }
}));

// Mostra dados de pagamento apenas quando o recebimento já ocorreu.
document.querySelectorAll('form').forEach(form => {
  for (const kind of ['entry','rest']) {
    const select = form.elements[kind + '_paid'];
    if (!select) continue;
    const fields = [form.elements[kind + '_paid_on'], form.elements[kind + '_method']].filter(Boolean);
    const update = () => fields.forEach(field => { field.closest('label').hidden = select.type === 'checkbox' ? !select.checked : select.value !== 'sim'; });
    select.addEventListener('change', update);
    update();
  }
  const model=form.elements.model, monthly=form.elements.monthly;
  if (model && monthly && form.elements.entry_paid) {
    const update=()=>{ const sale=model.value==='venda'; monthly.disabled=sale; monthly.closest('label').hidden=sale; };
    model.addEventListener('change',update); update();
  }
  const settle=form.elements.quitar, principal=form.elements.principal;
  if (settle && principal) {
    const update=()=>{principal.required=!settle.checked;principal.closest('label').hidden=settle.checked;};
    settle.addEventListener('change',update);update();
  }
});

document.querySelectorAll('[data-project-payments]').forEach(form=>{
  const total=form.elements.total,entry=form.elements.entry,rest=form.elements.rest_display;
  const moneyOf=input=>{
    if (!input) return NaN;
    if (input.dataset.raw!==undefined && input.dataset.raw!=='') return Number(input.dataset.raw);
    const text=input.value.replace(/\./g,'').replace(',','.');
    return text===''?NaN:Number(text);
  };
  const writeMoney=(input,value)=>{
    if (!Number.isFinite(value)) { input.value=''; input.dataset.raw=''; input.dataset.cents=''; return; }
    const cents=Math.round(value*100);
    input.dataset.cents=String(cents);
    input.dataset.raw=(cents/100).toFixed(2);
    input.value=(cents/100).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
  };
  let entryEdited=false;
  const update=()=>{
    if (!total.value) {rest.value='';entry.setCustomValidity('');return;}
    const amount=Math.round(moneyOf(total)*100);
    if (!Number.isFinite(amount)) { rest.value=''; return; }
    if (!entryEdited) writeMoney(entry,Math.ceil(amount/2)/100);
    const first=entry.value?Math.round(moneyOf(entry)*100):Math.ceil(amount/2);
    entry.setCustomValidity(first>amount?'A entrada não pode superar o valor total.':'');
    writeMoney(rest,first<=amount?(amount-first)/100:NaN);
  };
  total.addEventListener('input',update);
  entry.addEventListener('input',()=>{entryEdited=entry.value!=='';update();});
  entry.addEventListener('blur',update);
  update();
});

// Abas: qualquer [data-tabs] vira barra de abas a partir dos filhos [data-tab="Rótulo"].
// Sem JS, todo o conteúdo continua visível. A aba aberta é lembrada por página (sessionStorage)
// e pode ser escolhida pelo #id na URL. Setas ←/→ trocam de aba.
document.querySelectorAll('[data-tabs]').forEach((box, i) => {
  const panes = [...box.children].filter(el => el.dataset.tab);
  const bar = document.createElement('div');
  bar.className = 'tabbar';
  bar.setAttribute('role', 'tablist');
  const key = 'tab:' + location.pathname + ':' + i;
  const show = (n, focus, updateAddress = false) => {
    panes.forEach((p, j) => {
      p.hidden = j !== n;
      bar.children[j].setAttribute('aria-selected', j === n);
      bar.children[j].tabIndex = j === n ? 0 : -1;
    });
    if (focus) bar.children[n].focus();
    try { sessionStorage.setItem(key, n); } catch { /* A navegação funciona mesmo sem armazenamento. */ }
    if (updateAddress) history.replaceState(history.state, '', '#' + panes[n].id);
  };
  panes.forEach((p, j) => {
    p.id ||= 'aba-' + i + '-' + j;
    p.setAttribute('role', 'tabpanel');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tab';
    b.id = 'tab-' + p.id;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-controls', p.id);
    p.setAttribute('aria-labelledby', b.id);
    b.textContent = p.dataset.tab;
    if (p.dataset.count) {
      const c = document.createElement('span');
      c.className = 'count' + (p.dataset.hot && +p.dataset.count ? ' hot' : '');
      c.textContent = p.dataset.count;
      b.append(c);
    }
    b.addEventListener('click', () => show(j, false, true));
    b.addEventListener('keydown', e => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (step) { e.preventDefault(); show((j + step + panes.length) % panes.length, true, true); }
    });
    bar.append(b);
  });
  box.prepend(bar);
  const pick = () => {
    const h = panes.findIndex(p => '#' + p.id === location.hash);
    if (h >= 0) return h;
    let saved = 0;
    try { saved = Number(sessionStorage.getItem(key)) || 0; } catch { /* Usa a primeira aba. */ }
    return Number.isInteger(saved) && saved >= 0 && saved < panes.length ? saved : 0;
  };
  show(pick());
  addEventListener('hashchange', () => show(pick()));
});

// Fechar alertas e o menu "+ Novo" ao clicar fora.
document.addEventListener('click', e => {
  if (e.target.matches('.alert .close')) e.target.closest('.alert').remove();
  document.querySelectorAll('.new-menu[open]').forEach(m => { if (!m.contains(e.target)) m.open = false; });
});

// Atalhos: Ctrl+K ou "/" focam a busca; Esc fecha o menu.
document.addEventListener('keydown', e => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) {
    e.preventDefault();
    document.getElementById('busca')?.focus();
  }
  if (e.key === 'Escape') { document.querySelectorAll('.new-menu[open]').forEach(m => (m.open = false)); if (sidebar?.classList.contains('open')) setNav(false); }
});

// Ordenação: clique no cabeçalho de qualquer <table class="sortable">.
document.querySelectorAll('table.sortable').forEach(table => {
  const head = table.tHead ? table.tHead.rows[0] : table.rows[0];
  [...head.cells].forEach((th, col) => {
    if (!th.textContent.trim()) return;
    th.dataset.sort = '';
    th.tabIndex = 0;
    const sort = () => {
      const asc = th.getAttribute('aria-sort') !== 'ascending';
      [...head.cells].forEach(c => c.removeAttribute('aria-sort'));
      th.setAttribute('aria-sort', asc ? 'ascending' : 'descending');
      const body = table.tBodies[0];
      const rows = [...body.rows].filter(r => r !== head && r.cells.length === head.cells.length);
      const val = r => {
        const t = r.cells[col].dataset.sort || r.cells[col].textContent.trim();
        const n = t.replace(/[R$\s.]/g, '').replace(',', '.');
        return /^-?\d+(\.\d+)?%?$/.test(n) ? parseFloat(n) : t.toLowerCase();
      };
      rows.sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * (asc ? 1 : -1));
      rows.forEach(r => body.append(r));
    };
    th.addEventListener('click', sort);
    th.addEventListener('keydown', e => { if (e.key === 'Enter') sort(); });
  });
});

// Filtros rápidos: botões .chip[data-filter] filtram as linhas [data-tags] da tabela indicada em data-target.
document.querySelectorAll('[data-chips]').forEach(group => {
  const table = document.getElementById(group.dataset.chips);
  const chips = [...group.querySelectorAll('.chip')];
  chips.forEach(chip => chip.addEventListener('click', () => {
    chips.forEach(c => c.setAttribute('aria-pressed', c === chip));
    const f = chip.dataset.filter;
    let shown = 0;
    table.querySelectorAll('tr[data-tags]').forEach(r => {
      r.hidden = f && !r.dataset.tags.split(' ').includes(f);
      if (!r.hidden) shown++;
    });
    const empty = table.querySelector('.filter-empty');
    if (empty) empty.hidden = shown > 0;
  }));
});

// Filtro rápido em listas: <input data-filter-list="id-da-lista"> esconde linhas [data-row] que não contêm o texto.
document.querySelectorAll('[data-filter-list]').forEach(input => {
  const list = document.getElementById(input.dataset.filterList);
  const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  input.addEventListener('input', () => {
    const q = norm(input.value.trim());
    let shown = 0;
    list.querySelectorAll('[data-row]').forEach(r => { r.hidden = q && !norm(r.textContent).includes(q); if (!r.hidden) shown++; });
    const empty = list.querySelector('[data-filter-empty]');
    if (empty) empty.hidden = shown > 0;
  });
});

// Linha clicável: <tr data-href> abre o registro; links e botões internos mantêm o próprio destino.
document.addEventListener('click', e => {
  const tr = e.target.closest('tr[data-href]');
  if (!tr || e.target.closest('a,button,input,select,label,summary')) return;
  if (e.ctrlKey || e.metaKey) window.open(tr.dataset.href); else location.href = tr.dataset.href;
});

// WhatsApp da cobrança: os links acompanham o que está digitado, sem recarregar a página.
document.querySelectorAll('[data-wa-form]').forEach(form=>{
  const messageLink=document.querySelector('[data-wa="message"]'), pixLink=document.querySelector('[data-wa="pix"]');
  const warn=form.querySelector('[data-wa-warn]'), pix=document.getElementById('pix-code');
  const update=()=>{
    const typed=form.elements.number.value.replace(/[^0-9]/g,''), digits=typed.replace(/^(55[0-9]{2})([6-9][0-9]{7})$/,(_,ddd,rest)=>ddd+'9'+rest), valid=digits.length>=12 && digits.length<=15;
    const point=(link,text)=>{
      if (!link) return;
      if (valid && text.trim()) link.href='https://wa.me/'+digits+'?text='+encodeURIComponent(text); else link.removeAttribute('href');
      link.setAttribute('aria-disabled',String(!link.hasAttribute('href')));
    };
    point(messageLink,form.elements.message.value);
    point(pixLink,pix?pix.value:'');
    warn.hidden=digits===typed;
  };
  form.querySelector('[data-wa-submit]').hidden=true;
  form.addEventListener('input',update);
  form.addEventListener('submit',event=>event.preventDefault());
  update();
});

document.querySelectorAll('[data-copy],[data-copy-text]').forEach(button=>button.addEventListener('click',async()=>{
  const field=document.getElementById(button.dataset.copy);
  try { await navigator.clipboard.writeText(button.dataset.copyText ?? field.value); button.textContent='Copiado'; }
  catch { field?.select(); button.textContent=field?'Selecionado: aperte Ctrl+C':'Não copiou'; }
}));

// Área de envio: mostra o nome do arquivo escolhido.
document.querySelectorAll('.drop input').forEach(input=>{
  const title=input.parentElement.querySelector('[data-drop-name]'), original=title.textContent;
  input.addEventListener('change',()=>{ title.textContent=input.files[0]?.name || original; input.parentElement.classList.toggle('filled',input.files.length>0); });
});
