'use strict';
/* Lanchonete: produtos, conta do aluno, baixa e relatório. Usa as funções de app.js. */
let SN = null, LH = null;          // dados gerais / conta aberta
let LT = 'contas', LS = '', LP = ''; // tela, aluno aberto, produto em edição
let SEL = new Set();               // itens marcados
let REP = null;                    // relatório: { st, from, to }

const snackScreen = () => [LT, LS, LP, !!REP, !!SN, !!LH].join(',');
const cents = (n) => brl(n / 100);
const sumOf = (l) => l.reduce((a, x) => a + x.total, 0);
const byDate = (a, b) => a.date.localeCompare(b.date) || a.ts - b.ts;
function resetSnack() { SN = LH = REP = null; LT = 'contas'; LS = LP = ''; SEL = new Set(); }
function openSnack() { resetSnack(); loadSnack(); }

async function loadSnack() {
  const sid = LS;
  const [d, h] = await Promise.all([run(api('snack_data', {}, atok)), sid ? run(api('snack_account', { sid }, atok)) : null]);
  if (d) SN = d;
  if (h && sid === LS) { LH = h; SEL = new Set([...SEL].filter((i) => h.open.some((x) => x.id === i))); }
  render();
}
let snBusy = false; // evita lançar ou baixar duas vezes com clique duplo
async function snackDo(action, data, okMsg) {
  if (snBusy) return null;
  snBusy = true;
  try { const r = await run(api(action, data, atok), okMsg); await loadSnack(); return r; } finally { snBusy = false; }
}

/* ---------- telas ---------- */
function admSnack(R) {
  if (!SN) return '<div class="empty">Carregando… <button class="btn s g" data-sn="reload">Tentar de novo</button></div>';
  const s = LS && R.find((x) => x.id === LS);
  if (s) return !LH ? '<div class="empty">Carregando conta…</div>' : (REP ? reportView(s) : accountView(s));
  const tabs = `<div class="sub"><button class="btn s ${LT === 'contas' ? '' : 'g'}" data-sn="tab" data-id="contas">Contas dos alunos</button><button class="btn s ${LT === 'prod' ? '' : 'g'}" data-sn="tab" data-id="prod">Produtos</button></div>`;
  return tabs + (LT === 'prod' ? productsView() : accountsView(R));
}

function accountsView(R) {
  const owe = {};
  for (const x of SN.open) owe[x.sid] = (owe[x.sid] || 0) + x.total;
  const L = [...R].sort((a, b) => (owe[b.id] ? 1 : 0) - (owe[a.id] ? 1 : 0) || a.name.localeCompare(b.name, 'pt-BR'));
  return `<div class="card"><div class="mu">Total a receber da lanchonete</div><b style="font-size:1.4rem;color:var(--er)">${cents(sumOf(SN.open))}</b></div>
${R.length ? `<div class="find"><input id="q" type="search" aria-label="Pesquisar aluno por nome" placeholder="Pesquisar por nome" autocomplete="off" value="${esc(QS)}"><div class="total" id="qt" aria-live="polite"></div></div><div class="empty" id="q0" hidden>Nenhum aluno encontrado com esse nome.</div>` : '<div class="empty">Cadastre um aluno primeiro, na tela Alunos.</div>'}
${L.map((s) => `<div class="card" data-nome="${esc(plain(s.name))}"><div class="head" style="margin:0"><span><b>${esc(s.name)}</b> <span class="mu">${esc(s.category || '')}</span><br><span class="tag ${owe[s.id] ? 't-er' : 't-ok'}">${owe[s.id] ? 'Deve ' + cents(owe[s.id]) : 'Sem débito'}</span></span><button class="btn s g" data-sn="open" data-id="${s.id}">Abrir conta</button></div></div>`).join('')}`;
}

function productsView() {
  const p = SN.products.find((x) => x.id === LP);
  return `<div class="card"><h2>${p ? 'Editar produto' : 'Novo produto'}</h2><div class="row">${fld('Nome', `<input id="ln" maxlength="60" placeholder="Ex.: Suco" value="${esc(p ? p.name : '')}">`)}${fld('Preço (R$)', `<input id="lv" type="number" min="0.01" step="0.01" inputmode="decimal" value="${p ? (p.price / 100).toFixed(2) : ''}">`)}</div>
<button class="btn" data-sn="saveprod">${p ? 'Salvar produto' : 'Cadastrar produto'}</button> ${p ? '<button class="btn g" data-sn="editprod" data-id="">Cancelar</button>' : ''}<div class="mu" style="margin-top:8px">Mudar o preço ou excluir um produto não altera o que já foi lançado nas contas.</div></div>
<div class="card"><h2>Produtos cadastrados</h2>${SN.products.map((x) => `<div class="fee"><span><b>${esc(x.name)}</b><br><span class="mu">${cents(x.price)}</span></span><span class="acts"><button class="btn s g" data-sn="editprod" data-id="${x.id}">Editar</button><button class="btn s d" data-sn="delprod" data-id="${x.id}">${arm === 'prod' + x.id ? 'Confirmar?' : 'Excluir'}</button></span></div>`).join('') || '<div class="empty">Nenhum produto cadastrado.</div>'}</div>`;
}

function accountView(s) {
  const open = [...LH.open].sort(byDate), paid = [...LH.paid].sort((a, b) => b.paidAt.localeCompare(a.paidAt) || b.ts - a.ts);
  const line = (x) => `<span><b>${x.qty}x ${esc(x.name)}</b><br><span class="mu">${fmtD(x.date)} · ${cents(x.price)} cada${x.paidAt ? ' · pago em ' + fmtD(x.paidAt) : ''}</span></span><b>${cents(x.total)}</b>`;
  return `<div class="card"><div class="head" style="margin:0"><span><h2>${esc(s.name)}</h2><span class="mu">Em aberto</span> <b style="color:var(--er)">${cents(sumOf(open))}</b></span><span class="acts"><button class="btn s" data-sn="report">Relatório</button><button class="btn s g" data-sn="back">Voltar</button></span></div></div>
<div class="card"><h2>Lançar produto</h2>${SN.products.length ? `<div class="row">${fld('Produto', `<select id="lp1"><option value="">Escolha…</option>${SN.products.map((p) => `<option value="${p.id}">${esc(p.name)} · ${cents(p.price)}</option>`).join('')}</select>`)}${fld('Quantidade', '<input id="lq" type="number" min="1" max="999" step="1" inputmode="numeric" value="1">')}${fld('Data', `<input id="ld" type="date" value="${TODAY}">`)}</div><button class="btn" data-sn="sell">Lançar na conta</button>` : '<div class="mu">Nenhum produto cadastrado ainda.</div><button class="btn g" data-sn="goprod">Cadastrar produtos</button>'}</div>
<div class="card"><h2>Itens em aberto</h2>${open.length ? `<label class="item"><input type="checkbox" data-all="1" ${open.every((x) => SEL.has(x.id)) ? 'checked' : ''}><span>Selecionar todos</span></label>${open.map((x) => `<label class="item"><input type="checkbox" data-sel="${x.id}" ${SEL.has(x.id) ? 'checked' : ''}>${line(x)}</label>`).join('')}
<div class="mu" style="margin-top:10px">Selecionado: <b id="ls">${selText()}</b></div><div class="acts wrap"><button class="btn" data-sn="pay">Baixar como pago</button><button class="btn d" data-sn="delsale">${arm === 'sale' ? 'Confirmar exclusão?' : 'Excluir lançamento'}</button></div>` : '<div class="empty">Nenhum item em aberto. 🎉</div>'}</div>
<div class="card"><h2>Itens pagos</h2>${paid.slice(0, 50).map((x) => `<div class="item"><span></span>${line(x)}<button class="btn s g" data-sn="unpay" data-id="${x.id}">${arm === 'un' + x.id ? 'Confirmar?' : 'Estornar'}</button></div>`).join('') || '<div class="empty">Nenhum pagamento ainda.</div>'}${paid.length > 50 ? '<div class="mu">Mostrando os 50 mais recentes. O relatório traz todos.</div>' : ''}</div>`;
}
const selText = () => { const l = LH.open.filter((x) => SEL.has(x.id)); return `${l.length} item(ns) · ${cents(sumOf(l))}`; };

/* ---------- relatório ---------- */
function reportData(acc = LH, rep = REP) {
  const all = acc.open.concat(acc.paid).filter((x) => (rep.st === 'all' || (rep.st === 'open') === !x.paidAt) && (!rep.from || x.date >= rep.from) && (!rep.to || x.date <= rep.to)).sort(byDate);
  const open = sumOf(all.filter((x) => !x.paidAt)), total = sumOf(all);
  const period = rep.from || rep.to ? `${rep.from ? 'de ' + fmtD(rep.from) : 'desde o início'} ${rep.to ? 'até ' + fmtD(rep.to) : 'até hoje'}` : 'todo o período';
  return { all, open, total, paid: total - open, period, kind: { all: 'todos os itens', open: 'itens em aberto', paid: 'itens pagos' }[rep.st] };
}
const sit = (x) => (x.paidAt ? 'Pago ' + fmtD(x.paidAt) : 'Em aberto');

function reportView(s) {
  const r = reportData();
  return `<div class="card noprint"><div class="head"><h2>Relatório da conta</h2><button class="btn s g" data-sn="closerep">Voltar</button></div>
<div class="row">${fld('Mostrar', `<select data-rep="st">${[['open', 'Em aberto'], ['paid', 'Pagos'], ['all', 'Todos']].map(([k, l]) => `<option value="${k}" ${REP.st === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${fld('De', `<input type="date" data-rep="from" value="${REP.from}">`)}${fld('Até', `<input type="date" data-rep="to" value="${REP.to}">`)}</div>
<div class="acts wrap"><button class="btn" data-sn="print">Imprimir</button><button class="btn g" data-sn="pdf">Baixar PDF</button><button class="btn wa" data-sn="share">Enviar PDF no WhatsApp</button></div></div>
<div class="card rep" id="rep"><h2>Escolinha de Futebol · Conta da lanchonete</h2><div>Aluno: <b>${esc(s.name)}</b></div>${s.parent ? `<div>Responsável: ${esc(s.parent)}</div>` : ''}<div class="mu">Período: ${r.period} · ${r.kind} · emitido em ${fmtD(TODAY)}</div>
<table class="tb" style="margin:10px 0"><thead><tr><th>Data</th><th>Produto</th><th class="n">Qtd.</th><th class="n">Unitário</th><th class="n">Total</th><th>Situação</th></tr></thead><tbody>${r.all.map((x) => `<tr><td>${fmtD(x.date)}</td><td>${esc(x.name)}</td><td class="n">${x.qty}</td><td class="n">${cents(x.price)}</td><td class="n">${cents(x.total)}</td><td>${sit(x)}</td></tr>`).join('') || '<tr><td colspan="6">Nenhum item neste período.</td></tr>'}</tbody></table>
<div>Total: <b>${cents(r.total)}</b></div><div>Pago: <b>${cents(r.paid)}</b></div><div>Em aberto: <b>${cents(r.open)}</b></div></div>`;
}

/* ---------- PDF (A4, texto simples, sem biblioteca externa) ---------- */
const HELV = '278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584'.split(',').map(Number);
const pdfClean = (t) => String(t).normalize('NFC').replace(/\s/g, ' ').replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7e\xa1-\xff]/gu, '');
const pdfWidth = (t, size) => [...t].reduce((a, c) => a + (HELV[c.normalize('NFD').charCodeAt(0) - 32] || 556), 0) * size / 1000;
function makePdf(s, r = reportData()) {
  const pages = [];
  let ops, y;
  const text = (x, t, size = 10, bold = false, right = false, max = 0) => {
    t = pdfClean(t);
    if (max && pdfWidth(t, size) > max) { while (t && pdfWidth(t + '...', size) > max) t = t.slice(0, -1); t += '...'; }
    if (right) x -= pdfWidth(t, size);
    ops.push(`BT /F${bold ? 2 : 1} ${size} Tf ${x.toFixed(2)} ${y} Td (${t.replace(/[\\()]/g, '\\$&')}) Tj ET`);
  };
  const rule = () => ops.push(`0.6 w 45 ${y - 5} m 550 ${y - 5} l S`);
  const head = () => { text(45, 'Data', 9, true); text(110, 'Produto', 9, true); text(310, 'Qtd.', 9, true, true); text(380, 'Unitário', 9, true, true); text(455, 'Total', 9, true, true); text(470, 'Situação', 9, true); rule(); y -= 20; };
  const page = () => { ops = []; pages.push(ops); y = 790; };
  page();
  text(45, 'Escolinha de Futebol', 16, true); y -= 20;
  text(45, 'Conta da lanchonete', 12); y -= 26;
  text(45, 'Aluno: ' + s.name, 11, true, false, 500); y -= 16;
  if (s.parent) { text(45, 'Responsável: ' + s.parent, 10, false, false, 500); y -= 16; }
  text(45, `Período: ${r.period} - ${r.kind}`); y -= 16;
  text(45, 'Emitido em ' + fmtD(TODAY)); y -= 28;
  head();
  if (!r.all.length) { text(45, 'Nenhum item neste período.'); y -= 18; }
  for (const x of r.all) {
    if (y < 70) { page(); head(); }
    text(45, fmtD(x.date), 9); text(110, x.name, 9, false, false, 165); text(310, x.qty, 9, false, true); text(380, cents(x.price), 9, false, true); text(455, cents(x.total), 9, false, true); text(470, sit(x), 9); y -= 16;
  }
  if (y < 120) page();
  y += 8; rule(); y -= 24;
  for (const [l, v] of [['Total', r.total], ['Pago', r.paid], ['Em aberto', r.open]]) { text(340, l, 11, l === 'Em aberto'); text(550, cents(v), 11, l === 'Em aberto', true); y -= 18; }
  pages.forEach((p, i) => { ops = p; y = 30; text(550, `Página ${i + 1} de ${pages.length}`, 8, false, true); });

  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
  pages.forEach((p, i) => {
    const c = p.join('\n');
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`, `<< /Length ${c.length} >>\nstream\n${c}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const pos = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const name = 'lanchonete-' + (plain(s.name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'aluno') + '-' + TODAY + '.pdf';
  return new File([Uint8Array.from(out, (c) => c.charCodeAt(0))], name, { type: 'application/pdf' });
}
function savePdf(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
// Celular: abre o compartilhamento com o PDF anexado. Sem esse recurso: baixa o PDF e abre a conversa.
async function sharePdf(s) {
  const file = makePdf(s), r = reportData();
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Conta da lanchonete' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  savePdf(file);
  const txt = `Olá! Segue a conta da lanchonete de ${s.name}. Em aberto: ${cents(r.open)}.`;
  if (s.phone) window.open(`https://wa.me/55${s.phone}?text=${encodeURIComponent(txt)}`, '_blank', 'noopener');
  toast(s.phone ? 'PDF baixado. Anexe na conversa.' : 'PDF baixado. Aluno sem telefone cadastrado.');
}

/* ---------- área dos pais (só consulta) ---------- */
function parentSnack() {
  const acc = ME.snack;
  if (!acc) return '';
  const open = [...acc.open].sort(byDate).reverse(), paid = [...acc.paid].sort((a, b) => b.paidAt.localeCompare(a.paidAt) || b.ts - a.ts);
  const line = (x) => `<div class="fee"><span><b>${x.qty}x ${esc(x.name)}</b><br><span class="mu">${fmtD(x.date)} · ${cents(x.price)} cada${x.paidAt ? ' · pago em ' + fmtD(x.paidAt) : ''}</span></span><b>${cents(x.total)}</b></div>`;
  return `<div class="card"><h2>🥪 Extrato da lanchonete</h2><div>Em aberto: <b style="color:var(${open.length ? '--er' : '--pr'})">${cents(sumOf(open))}</b></div>
<h3 style="margin-top:12px">Itens em aberto</h3>${open.map(line).join('') || '<div class="empty">Nada em aberto. 🎉</div>'}
<h3 style="margin-top:12px">Itens pagos</h3>${paid.slice(0, 20).map(line).join('') || '<div class="empty">Nenhum item pago ainda.</div>'}${paid.length > 20 ? '<div class="mu">Mostrando os 20 mais recentes. O PDF traz todos.</div>' : ''}
${open.length || paid.length ? '<button class="btn g" style="margin-top:10px" data-sn="mypdf">Baixar extrato em PDF</button>' : ''}</div>`;
}

/* ---------- cliques ---------- */
function snackClick(d) {
  const a = d.sn, was = arm;
  arm = '';
  const s = ADM && ADM.students.find((x) => x.id === LS);
  const ask = (k) => { if (was === k) return true; arm = k; render(); return false; };
  const ids = [...SEL];
  if (a === 'reload') loadSnack();
  if (a === 'tab') { LT = d.id; LP = ''; QS = ''; render(); }
  if (a === 'goprod') { LS = ''; LH = null; LT = 'prod'; render(); }
  if (a === 'open') { LS = d.id; LH = REP = null; SEL = new Set(); render(); window.scrollTo(0, 0); loadSnack(); }
  if (a === 'back') { LS = ''; LH = REP = null; render(); window.scrollTo(0, 0); }
  if (a === 'editprod') { LP = d.id; render(); window.scrollTo(0, 0); }
  if (a === 'saveprod') snackDo('save_product', { id: LP, name: val('ln'), price: val('lv') }, 'Produto salvo!').then((r) => { if (r) { clear('ln', 'lv'); LP = ''; render(); } });
  if (a === 'delprod' && ask('prod' + d.id)) { if (LP === d.id) LP = ''; snackDo('del_product', { id: d.id }, 'Produto excluído!'); }
  if (a === 'sell') snackDo('add_sale', { sid: LS, product: val('lp1'), qty: val('lq'), date: val('ld') }, 'Lançado na conta!').then((r) => { if (r) clear('lq'); });
  if (a === 'pay') snackDo('pay_sales', { sid: LS, ids, date: TODAY }, 'Pagamento registrado!');
  if (a === 'delsale' && (!ids.length || ask('sale'))) snackDo('del_sales', { sid: LS, ids }, 'Lançamento excluído!');
  if (a === 'unpay' && ask('un' + d.id)) snackDo('unpay_sales', { sid: LS, ids: [d.id] }, 'Pagamento estornado!');
  if (a === 'report') { REP = { st: 'open', from: '', to: '' }; render(); window.scrollTo(0, 0); }
  if (a === 'closerep') { REP = null; render(); }
  if (a === 'print') window.print();
  if (a === 'pdf') savePdf(makePdf(s));
  if (a === 'share') sharePdf(s);
  if (a === 'mypdf') savePdf(makePdf(ME.student, reportData(ME.snack, { st: 'all', from: '', to: '' })));
}
document.addEventListener('change', (e) => {
  const d = e.target.dataset;
  if (d.rep && REP) { // troca só o relatório, para não atrapalhar quem está digitando a data
    REP[d.rep] = e.target.value;
    const t = document.createElement('template');
    t.innerHTML = reportView(ADM.students.find((x) => x.id === LS));
    document.getElementById('rep').replaceWith(t.content.querySelector('#rep'));
    return;
  }
  if (!LH || !(d.sel || d.all)) return;
  if (d.all) SEL = new Set(e.target.checked ? LH.open.map((x) => x.id) : []);
  else if (e.target.checked) SEL.add(d.sel); else SEL.delete(d.sel);
  document.querySelectorAll('[data-sel]').forEach((c) => { c.checked = SEL.has(c.dataset.sel); });
  document.querySelector('[data-all]').checked = LH.open.every((x) => SEL.has(x.id));
  document.getElementById('ls').textContent = selText();
});
