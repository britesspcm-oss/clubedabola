'use strict';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const brl = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const pad = (n) => String(n).padStart(2, '0');
const now = new Date();
const Y = now.getFullYear();
const TODAY = Y + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
const key = (m) => Y + '-' + pad(m + 1);
const due = (p, m) => Y + '-' + pad(m + 1) + '-' + pad(Math.min(28, +p.dueDay || 10));
const fmtD = (d) => d.split('-').reverse().join('/');
const fmtTel = (d) => (d ? '(' + d.slice(0, 2) + ') ' + d.slice(2, -4) + '-' + d.slice(-4) : '');
const val = (id) => { const e = document.getElementById(id); return e ? e.value.trim() : ''; };

function status(p, m) {
  const f = (p.fees || {})[key(m)];
  if (f && f.paid) return 'ok';
  if (m < (+p.start || 0)) return 'na';
  return due(p, m) < TODAY ? 'er' : 'wa';
}
const TAG = { ok: ['Paga', 't-ok'], er: ['Em atraso', 't-er'], wa: ['A vencer', 't-wa'] };
const SL = { ok: 'Pago', er: 'Não pago (vencido)', wa: 'Não pago (a vencer)' };

/* ---------- estado ---------- */
let tab = 'home', AT = 'alunos', ED = '', QS = '', CIMG = '', busy = false, FM = now.getMonth(), FF = 'er', PS = 'all';
let PUB = { students: [], posts: [], campaigns: [] };
let ME = null, ADM = null, loaded = false;
let msg = '', arm = '', pending = false;
let ptok = '', atok = '';
try { ptok = localStorage.getItem('ptok') || ''; atok = sessionStorage.getItem('atok') || ''; } catch (e) {}

async function api(action, data, tok) {
  const r = await fetch('/api/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) },
    body: JSON.stringify({ action, ...(data || {}) }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || 'Não foi possível concluir.'); e.status = r.status; throw e; }
  return j;
}
function toast(t) { msg = t; render(); setTimeout(() => { msg = ''; render(); }, 2400); }
async function run(p, ok) {
  try { const r = await p; if (ok) toast(ok); return r; }
  catch (e) {
    if (e.status === 401 && atok && tab === 'admin') { logoutAdmin(); toast('Sessão expirada. Entre novamente.'); }
    else toast(e.message || 'Não foi possível salvar.');
  }
}
function copy(t) {
  const done = () => toast('Copiado!');
  const fb = () => { const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); try { document.execCommand('copy'); } catch (e) {} a.remove(); done(); };
  try { navigator.clipboard.writeText(t).then(done, fb); } catch (e) { fb(); }
}

/* ---------- carregamento ---------- */
async function loadPublic() { try { PUB = await api('public'); loaded = true; } catch (e) {} render(); }
async function loadMe() {
  if (!ptok) return;
  try { ME = await api('me', {}, ptok); }
  catch (e) { if (e.status === 401) logoutParent(); }
  render();
}
async function loadAdmin() {
  if (!atok) return;
  try { ADM = await api('admin_data', {}, atok); }
  catch (e) { if (e.status === 401) logoutAdmin(); }
  render();
}
function logoutParent() { ptok = ''; ME = null; try { localStorage.removeItem('ptok'); } catch (e) {} }
function logoutAdmin() { atok = ''; ADM = null; resetSnack(); resetNews(); BKM = ''; try { sessionStorage.removeItem('atok'); } catch (e) {} }
const reloadAll = () => Promise.all([loadPublic(), loadAdmin(), loadMe()]);

/* ---------- telas ---------- */
function tabs() {
  const t = [['home', 'Início'], ['alunos', 'Alunos'], ['camp', 'Campanhas'], ['pais', 'Área dos pais'], ['admin', 'Administração']];
  $('#nav').innerHTML = t.map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-t="${k}">${l}</button>`).join('');
}

/* interação: só quem entrou na Área dos pais participa; visitante vê os totais */
const REACT = [['like', '👍', 'Curtir'], ['love', '❤️', 'Amei'], ['ball', '⚽', 'Golaço']];
const mine = () => (ME && ME.mine) || { react: {}, going: {}, cheers: [] };
const pill = (on, attrs, label, n) => `<button class="pill ${on ? 'on' : ''}" aria-pressed="${on}" ${attrs}>${label}${n ? ` <b>${n}</b>` : ''}</button>`;
function postActions(p) {
  const my = mine(), c = p.react || {}, g = p.going || {};
  return `${p.ask ? `<div class="ask"><b>Seu aluno vai?</b><div class="pills">${pill(my.going[p.id] === 'yes', `data-rsvp="${p.id}|yes"`, '✅ Vai', g.yes)}${pill(my.going[p.id] === 'no', `data-rsvp="${p.id}|no"`, '❌ Não vai', g.no)}</div></div>` : ''}<div class="pills">${REACT.map(([k, e, l]) => pill(my.react[p.id] === k, `data-react="${p.id}|${k}" aria-label="${l}${c[k] ? ', ' + c[k] : ''}"`, e, c[k])).join('')}</div>`;
}
const openTalk = new Set(); // recados com a conversa inteira aberta
function talk(p, admin) {
  const L = (admin ? (ADM.replies || {})[p.id] : ME ? (mine().replies || {})[p.id] : p.replies) || [];
  const canSay = admin || ME;
  if (!L.length && !canSay) return '';
  const show = openTalk.has(p.id) ? L : L.slice(-3);
  return `<div class="ask"><b>💬 Respostas${L.length ? ` (${L.length})` : ''}</b>${show.length < L.length ? `<div><button class="link" data-talk="${p.id}">Ver todas as ${L.length}</button></div>` : ''}${show.map((x) => `<div class="reply ${x.club ? 'club' : ''}"><div class="mu"><b>${esc(x.who)}</b> · ${new Date(x.ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}${admin || x.own ? ` · <button class="link del" data-delrep="${x.id}" data-adm="${admin ? 1 : ''}">${arm === 'rep' + x.id ? 'Confirmar?' : 'Apagar'}</button>` : ''}</div><div class="txt">${esc(x.text)}</div></div>`).join('')}
${!canSay ? '' : `<div class="say"><input id="rp${p.id}" maxlength="500" autocomplete="off" aria-label="Responder ao recado" placeholder="${admin ? 'Responder como Clube da Bola' : 'Escreva uma resposta'}"><button class="btn" data-say="${p.id}" data-adm="${admin ? 1 : ''}">Enviar</button></div>${admin ? '' : '<div class="mu" style="margin-top:4px">Sua resposta fica visível para qualquer visitante do site.</div>'}`}</div>`;
}
const joinHint = () => (ME ? '' : '<div class="mu" style="margin:0 0 10px">Para participar, entre na <button class="link" data-t="pais">Área dos pais</button>.</div>');
let acting = false;
async function interact(action, data) {
  if (!ptok || !ME) return toast('Entre na Área dos pais para participar.');
  if (acting) return;
  acting = true;
  try { const r = await run(api(action, data, ptok)); await Promise.all([loadMe(), loadPublic()]); return r; } finally { acting = false; }
}

function vHome() {
  if (NV) return newsArticle();
  const bd = PUB.students.filter((s) => s.birth && +s.birth.slice(5, 7) === now.getMonth() + 1).sort((a, b) => a.birth.slice(8) - b.birth.slice(8));
  const posts = PUB.posts;
  return `${homeCamps()}${homeNews()}<div class="card"><h2>🎂 Aniversariantes de ${MES[now.getMonth()]}</h2>${bd.length ? bd.map((s) => `<div class="fee"><span><b>${esc(s.name)}</b> <span class="mu">${esc(s.category || '')}</span></span><span class="acts">${s.birth.slice(8)}/${s.birth.slice(5, 7)} ${pill(mine().cheers.includes(s.id), `data-cheer="${s.id}" aria-label="Dar parabéns para ${esc(s.name)}"`, '🎉 Parabéns', (PUB.cheers || {})[s.id])}</span></div>`).join('') : '<div class="empty">Nenhum aniversariante este mês.</div>'}</div>
${bd.length || posts.length ? joinHint() : ''}<h2>📌 Mural de recados</h2>${posts.length ? posts.map((p) => `<div class="card"><h3>${esc(p.title)}</h3><div style="white-space:pre-wrap">${esc(p.text)}</div><div class="mu" style="margin-top:6px">${new Date(p.ts).toLocaleDateString('pt-BR')}</div>${postActions(p)}${talk(p, false)}</div>`).join('') : '<div class="empty">Nenhum recado por enquanto.</div>'}`;
}

const avatar = (s) => (s.photo ? `<img class="av big" src="/api/photo?id=${esc(s.id)}&v=${+s.photo}" alt="Foto de ${esc(s.name)}" width="96" height="96" loading="lazy">` : `<div class="av big">${esc((s.name || '?')[0].toUpperCase())}</div>`);

function vAlunos() {
  const S = PUB.students;
  return `<h2>⭐ Mural dos alunos</h2>${S.length ? `<div class="grid">${S.map((s) => `<div class="card kid">${avatar(s)}<b>${esc(s.name)}</b><div class="mu">${esc(s.category || '')}</div>${s.note ? `<div style="margin-top:6px;font-size:.85rem">🏅 ${esc(s.note)}</div>` : ''}</div>`).join('')}</div>` : '<div class="empty">Nenhum aluno cadastrado.</div>'}`;
}

function vCamp() { return '<h2>🎁 Campanhas e sorteios</h2>' + campList(false); }

const campImg = (c) => `<img class="cimg" src="/api/photo?camp=${esc(c.id)}&v=${+c.img}" alt="${esc(c.title)}" loading="lazy">`;
// No início: campanhas e sorteios em andamento que têm imagem
function homeCamps() {
  return PUB.campaigns.filter((c) => c.img && !c.winner).map((c) => `<button class="card banner" data-t="camp">${campImg(c)}<span><span class="tag t-ok">${c.type === 'sorteio' ? 'Sorteio' : 'Campanha'}</span> <b>${esc(c.title)}</b></span><span class="mu">${c.type === 'sorteio' ? 'Todos os alunos participam. Toque para ver' : 'Toque para ver a campanha'}</span></button>`).join('');
}

function campList(admin) {
  const C = PUB.campaigns;
  return `${C.length ? C.map((c) => {
    const n = c.winner ? c.n : PUB.students.length; // todos os alunos concorrem
    const pc = c.goal ? Math.min(100, Math.round((+c.raised || 0) / c.goal * 100)) : 0;
    const sorteio = c.type === 'sorteio';
    return `<div class="card">${c.img ? campImg(c) : ''}<span class="tag t-mu">${sorteio ? 'Sorteio' : 'Campanha'}</span><h3 style="margin-top:6px">${esc(c.title)}</h3><div style="white-space:pre-wrap">${esc(c.desc)}</div>
${sorteio ? `<div class="mu" style="margin:6px 0">Prêmio: ${esc(c.prize || '—')}${n ? ` · ${n} ${n === 1 ? 'aluno participando' : 'alunos participando'}` : ''}</div>${c.winner ? `<div class="tag t-ok">🏆 Ganhador: ${esc(c.winner)}</div>` : ME && !admin ? '<div class="tag t-ok">Seu aluno já está participando ✔</div>' : '<div class="mu">Todos os alunos já estão inscritos. Aguardando o sorteio.</div>'}` : `<div class="bar"><i style="width:${pc}%"></i></div><div class="mu">${brl(c.raised)} de ${brl(c.goal)} (${pc}%)</div>`}
${admin ? `<input type="file" accept="image/*" data-cfile="${c.id}" hidden><div class="acts wrap"><button class="btn s g" data-cpick="${c.id}">${c.img ? 'Trocar imagem' : 'Colocar imagem'}</button>${c.img ? `<button class="btn s d" data-cnoimg="${c.id}">${arm === 'ci' + c.id ? 'Confirmar?' : 'Remover imagem'}</button>` : ''}</div><div class="row" style="margin-top:8px">${sorteio ? (c.winner ? '' : `<button class="btn s g" data-draw="${c.id}">${arm === 'draw' + c.id ? 'Confirmar sorteio?' : 'Sortear agora'}</button>`) : `<input id="r${c.id}" type="number" placeholder="Total arrecadado"><button class="btn s g" data-raise="${c.id}">Atualizar</button>`}<button class="btn s d" data-del="camp|${c.id}">${arm === 'camp|' + c.id ? 'Confirmar?' : 'Excluir'}</button></div>` : ''}</div>`;
  }).join('') : '<div class="empty">Nenhuma campanha ativa.</div>'}`;
}

function vPais() {
  if (!ME) {
    return `<div class="card"><h2>🔒 Acesso dos pais</h2><div class="mu">Entre com o usuário e a senha fornecidos pela escolinha.</div><input id="lu" placeholder="Usuário" autocomplete="username" autocapitalize="none"><input id="lp" type="password" placeholder="Senha" autocomplete="current-password"><button class="btn" data-act="login">Entrar</button></div>`;
  }
  const p = ME.student, pix = ME.pix || {};
  const fees = MES.map((m, i) => ({ m, i, st: status(p, i) })).filter((f) => f.st !== 'na');
  const paid = fees.filter((f) => f.st === 'ok'), open = fees.filter((f) => f.st !== 'ok');
  return `<div class="card"><div class="row" style="align-items:center"><h2 style="margin:0">Aluno: ${esc(p.name)}</h2><button class="btn s g" data-act="logout">Sair</button></div></div>
<div class="card"><h2>💸 Pagar com PIX</h2>${pix.code ? `<div class="mu">Recebedor: ${esc(pix.name || 'Escolinha')}</div><div class="pix">${esc(pix.code)}</div><button class="btn" data-copy="1">Copiar código PIX</button>` : '<div class="empty">A escolinha ainda não cadastrou o código PIX.</div>'}</div>
<div class="card"><h2>Mensalidades · ${Y}</h2><div class="mu">Valor: ${brl(p.value)} · vencimento todo dia ${Math.min(28, +p.dueDay || 10)}</div><h3 style="margin-top:12px">Em aberto / a vencer</h3>${open.length ? open.map((f) => `<div class="fee"><span>${f.m}<br><span class="mu">vence ${fmtD(due(p, f.i))}</span></span><span class="tag ${TAG[f.st][1]}">${TAG[f.st][0]}</span></div>`).join('') : '<div class="empty">Tudo em dia! 🎉</div>'}
<h3 style="margin-top:12px">Pagas</h3>${paid.length ? paid.map((f) => `<div class="fee"><span>${f.m}</span><span class="tag t-ok">Paga</span></div>`).join('') : '<div class="empty">Nenhuma mensalidade paga ainda.</div>'}</div>${parentSnack()}`;
}

/* ----- administração ----- */
function gate() {
  return `<div class="card"><h2>🔒 Administração</h2><div class="mu">Área restrita à escolinha.</div><input id="ap" type="password" placeholder="Senha de administrador" autocomplete="current-password"><button class="btn" data-act="alogin">Entrar</button></div>`;
}

function fin(R) {
  const sum = (l) => l.reduce((a, s) => a + (+s.value || 0), 0);
  const ov = (s) => MES.map((_, i) => i).filter((i) => status(s, i) === 'er');
  const cur = R.filter((s) => status(s, FM) !== 'na'), paid = cur.filter((s) => status(s, FM) === 'ok'), open = cur.filter((s) => status(s, FM) !== 'ok');
  const exp = sum(cur), rec = sum(paid), pc = exp ? Math.round(rec / exp * 100) : 0;
  const dec = now.getMonth() === 11, nx = (now.getMonth() + 1) % 12;
  const nl = R.filter((s) => dec || status(s, nx) !== 'na'), nT = sum(nl), nP = sum(nl.filter((s) => !dec && status(s, nx) === 'ok'));
  const atr = R.map((s) => ({ s, m: ov(s) })).filter((x) => x.m.length), atT = atr.reduce((a, x) => a + x.m.length * (+x.s.value || 0), 0);
  let rows;
  if (FF === 'er') rows = atr.map((x) => `<div class="fee"><span><b>${esc(x.s.name)}</b><br><span class="mu">${x.m.map((i) => MES[i].slice(0, 3)).join(', ')}</span></span><span class="tag t-er">${brl(x.m.length * (+x.s.value || 0))}</span></div>`);
  else rows = (FF === 'pg' ? paid : open).map((s) => `<div class="fee"><span><b>${esc(s.name)}</b><br><span class="mu">${esc(s.category || '')} · vence ${fmtD(due(s, FM))}</span></span><span class="tag ${FF === 'pg' ? 't-ok' : 't-wa'}">${brl(s.value)}</span></div>`);
  return `<div class="card"><h2>📊 Financeiro</h2><span class="mu">Mês de consulta</span><select id="fm">${MES.map((m, i) => `<option value="${i}" ${i === FM ? 'selected' : ''}>${m} ${Y}</option>`).join('')}</select>
<div class="row" style="margin:8px 0"><div><div class="mu">Previsto</div><b>${brl(exp)}</b></div><div><div class="mu">Recebido</div><b style="color:var(--pr)">${brl(rec)}</b></div><div><div class="mu">Em aberto</div><b style="color:var(--er)">${brl(exp - rec)}</b></div></div>
<div class="bar"><i style="width:${pc}%"></i></div><div class="mu">${pc}% recebido · ${paid.length} pago(s), ${open.length} em aberto</div>
<div style="background:var(--pr2);border-radius:10px;padding:10px;margin:12px 0"><b>📈 Estimativa de ${MES[nx]}${dec ? ' ' + (Y + 1) : ''}</b><div>Mensalidades previstas: <b>${brl(nT)}</b> (${nl.length} aluno(s))</div>${nP ? `<div class="mu">Já pago adiantado: ${brl(nP)}</div>` : ''}<div class="mu">Atrasos acumulados a recuperar: ${brl(atT)} (${brl(nT + atT)} se tudo for pago)</div></div>
<span class="mu">Consulta de alunos</span><select id="ff"><option value="er" ${FF === 'er' ? 'selected' : ''}>Com parcelas vencidas (todo o ano)</option><option value="pg" ${FF === 'pg' ? 'selected' : ''}>Pagos em ${MES[FM]}</option><option value="ab" ${FF === 'ab' ? 'selected' : ''}>Em aberto em ${MES[FM]}</option></select>
${rows.length ? rows.join('') : '<div class="empty">Nenhum aluno nesta consulta.</div>'}</div>`;
}

function pdata(R) {
  const all = R.map((s) => ({ s, st: status(s, FM) })).filter((r) => r.st !== 'na');
  return { all, rows: all.filter((r) => PS === 'all' || (PS === 'pg' ? r.st === 'ok' : r.st !== 'ok')) };
}
function plan(R) {
  const { all, rows } = pdata(R);
  const t = (l) => l.reduce((a, r) => a + (+r.s.value || 0), 0), pg = all.filter((r) => r.st === 'ok'), np = all.filter((r) => r.st !== 'ok');
  return `<div class="card"><h2>📑 Planilha de pagamentos</h2><div class="row"><div><span class="mu">Mês</span><select id="fm">${MES.map((m, i) => `<option value="${i}" ${i === FM ? 'selected' : ''}>${m} ${Y}</option>`).join('')}</select></div><div><span class="mu">Situação</span><select id="ps"><option value="all" ${PS === 'all' ? 'selected' : ''}>Todos</option><option value="pg" ${PS === 'pg' ? 'selected' : ''}>Pagos</option><option value="np" ${PS === 'np' ? 'selected' : ''}>Não pagos</option></select></div></div>
<div style="overflow-x:auto;margin:10px 0"><table class="tb"><thead><tr><th>#</th><th>Aluno</th><th>Categoria</th><th>Responsável</th><th>Vencimento</th><th>Valor</th><th>Situação</th></tr></thead><tbody>${rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.s.name)}</td><td>${esc(r.s.category || '')}</td><td>${esc(r.s.parent || '')}</td><td>${fmtD(due(r.s, FM))}</td><td>${brl(r.s.value)}</td><td><span class="tag ${TAG[r.st][1]}">${SL[r.st]}</span></td></tr>`).join('') || '<tr><td colspan="7">Nenhum aluno.</td></tr>'}</tbody><tfoot><tr><td colspan="5">Pagos: ${pg.length}</td><td colspan="2">${brl(t(pg))}</td></tr><tr><td colspan="5">Não pagos: ${np.length}</td><td colspan="2">${brl(t(np))}</td></tr></tfoot></table></div><button class="btn" data-csv="1">⬇ Baixar planilha (CSV)</button></div>`;
}
function csvDown(R) {
  const { rows } = pdata(R);
  const q = (x) => '"' + String(x == null ? '' : x).replace(/"/g, '""') + '"';
  const head = ['Aluno', 'Categoria', 'Responsável', 'Vencimento', 'Valor', 'Situação'].map(q).join(';');
  const body = rows.map((r) => [r.s.name, r.s.category, r.s.parent, fmtD(due(r.s, FM)), String(r.s.value || 0).replace('.', ','), SL[r.st]].map(q).join(';'));
  const blob = new Blob(['﻿' + [head].concat(body).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'mensalidades-' + MES[FM] + '-' + Y + '.csv';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

const fld = (label, input) => `<label class="fld"><span>${label}</span>${input}</label>`;

// Formulário único de aluno: s vazio = cadastro novo
function studentForm(s) {
  const n = !s;
  const p = s || { enrolled: TODAY, dueDay: 10, start: now.getMonth() };
  const v = (x) => esc(x == null ? '' : x);
  return `<div class="card"><div class="head"><h2>${n ? 'Novo aluno' : 'Editar aluno'}</h2><button class="btn s g" data-ed="">Voltar</button></div>
${fld('Nome do aluno', `<input id="sn" maxlength="80" value="${v(p.name)}">`)}
<div class="row">${fld('Nascimento', `<input id="sb" type="date" value="${v(p.birth)}">`)}${fld('Data de matrícula', `<input id="se" type="date" value="${v(p.enrolled)}">`)}${fld('Categoria', `<input id="sc" maxlength="40" placeholder="Ex.: Sub-9" value="${v(p.category)}">`)}</div>
<div class="row">${fld('Responsável', `<input id="sp" maxlength="80" value="${v(p.parent)}">`)}${fld('Telefone de contato', `<input id="st" type="tel" inputmode="tel" maxlength="20" placeholder="(11) 98888-7777" value="${v(fmtTel(p.phone))}">`)}</div>
<div class="row">${fld('Mensalidade (R$)', `<input id="sv" type="number" min="0" step="0.01" value="${v(p.value)}">`)}${fld('Dia de vencimento', `<input id="sd" type="number" min="1" max="28" value="${v(p.dueDay)}">`)}${fld('Cobrar a partir de', `<select id="sm">${MES.map((m, i) => `<option value="${i}" ${i === +p.start ? 'selected' : ''}>${m}</option>`).join('')}</select>`)}</div>
${n ? `<div class="row">${fld('Usuário dos pais', '<input id="su" autocapitalize="none" autocomplete="off">')}${fld('Senha dos pais (mín. 6)', '<input id="sw" autocomplete="off">')}</div>` : ''}
<button class="btn" data-act="student" style="margin-top:8px">${n ? 'Cadastrar aluno' : 'Salvar alterações'}</button></div>
${n ? '<div class="mu" style="text-align:center">Depois de cadastrar, clique em Editar para colocar a foto.</div>' : `<div class="card" style="text-align:center"><h2>Foto do aluno</h2>${avatar(s)}<div class="mu" style="margin-bottom:8px">A foto aparece no mural de alunos, que é público. Use só com autorização do responsável.</div><input type="file" accept="image/*" data-file="${s.id}" hidden><button class="btn g" data-pick="1">${s.photo ? 'Trocar foto' : 'Escolher foto'}</button> ${s.photo ? `<button class="btn d" data-nophoto="${s.id}">${arm === 'photo' ? 'Confirmar?' : 'Remover foto'}</button>` : ''}</div>
<div class="card"><h2>Acesso dos pais</h2><div class="mu">Para trocar o usuário ou a senha, preencha os dois campos.</div><div class="row">${fld('Usuário', `<input id="au${s.id}" value="${v(s.user)}" autocapitalize="none" autocomplete="off">`)}${fld('Nova senha (mín. 6)', `<input id="aw${s.id}" autocomplete="off">`)}</div><button class="btn g" data-acc="${s.id}">Salvar acesso</button></div>
<div class="card"><h2>Destaque no mural</h2><input id="n${s.id}" maxlength="80" aria-label="Destaque" placeholder="Ex.: Craque do mês" value="${v(s.note)}"><button class="btn g" data-note="${s.id}">Salvar destaque</button></div>
<div class="card"><h2>Remover aluno</h2><div class="mu" style="margin-bottom:8px">Apaga o cadastro, as mensalidades, a foto, a conta do BAR (mesmo com valor em aberto) e o acesso dos pais. Não dá para desfazer.</div><button class="btn d" data-del="student|${s.id}">${arm === 'student|' + s.id ? 'Confirmar remoção?' : 'Remover aluno'}</button></div>`}`;
}

// Pesquisa sem diferenciar maiúsculas nem acentos
const plain = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
function filterStudents() {
  const total = document.getElementById('qt');
  if (!total) return;
  const words = plain(QS).split(/\s+/).filter(Boolean);
  const cards = [...document.querySelectorAll('[data-nome]')];
  let n = 0;
  cards.forEach((c) => { const ok = words.every((w) => c.dataset.nome.includes(w)); c.hidden = !ok; if (ok) n++; });
  total.innerHTML = `<b>${words.length ? n + ' de ' + cards.length : cards.length}</b> ${cards.length === 1 ? 'aluno cadastrado' : 'alunos cadastrados'}`;
  document.getElementById('q0').hidden = n > 0;
}

function admStudents(R) {
  if (ED === 'new') return studentForm(null);
  const cur = R.find((s) => s.id === ED);
  if (cur) return studentForm(cur);
  return `<div class="head"><h2>Alunos</h2><button class="btn" data-ed="new">+ Novo aluno</button></div>
${R.length ? `<div class="find"><input id="q" type="search" aria-label="Pesquisar aluno por nome" placeholder="Pesquisar por nome" autocomplete="off" value="${esc(QS)}"><div class="total" id="qt" aria-live="polite"></div></div><div class="empty" id="q0" hidden>Nenhum aluno encontrado com esse nome.</div>` : ''}${R.map((s) => `<div class="card" data-nome="${esc(plain(s.name))}"><div class="head"><h3 style="margin:0">${esc(s.name)} <span class="mu">${esc(s.category || '')}</span></h3><span class="acts">${s.phone ? `<a class="btn s wa" href="https://wa.me/55${esc(s.phone)}" target="_blank" rel="noopener noreferrer" aria-label="Conversar no WhatsApp sobre ${esc(s.name)}">WhatsApp</a>` : ''}<button class="btn s g" data-ed="${s.id}">Editar</button></span></div>
<div class="mu">Responsável: ${esc(s.parent || 'não informado')} · Telefone: ${s.phone ? `<a href="tel:+55${esc(s.phone)}">${esc(fmtTel(s.phone))}</a>` : 'não informado'}</div>
<div class="mu">Matrícula: ${s.enrolled ? fmtD(s.enrolled) : 'não informada'} · ${brl(s.value)}, dia ${+s.dueDay || 10} · Usuário dos pais: ${esc(s.user || 'sem acesso')}</div>
<div class="mu" style="margin-top:6px">Toque no mês para marcar como pago:</div><div class="chips">${MES.map((m, i) => { const x = status(s, i); return `<button class="chip ${x === 'ok' ? 'p' : ''}" data-fee="${s.id}|${i}" ${x === 'na' ? 'style="opacity:.45"' : ''}>${m.slice(0, 3)}</button>`; }).join('')}</div></div>`).join('') || '<div class="empty">Nenhum aluno ainda. Clique em "+ Novo aluno".</div>'}`;
}

function goingList(p) {
  const g = (ADM.going || {})[p.id] || { yes: [], no: [] };
  const row = (t, l) => `<div style="margin-top:6px"><b>${t} (${l.length})</b>${l.length ? ': ' + l.map(esc).join(', ') : ''}</div>`;
  return `<div class="ask">${row('✅ Vão', g.yes)}${row('❌ Não vão', g.no)}<div class="mu" style="margin-top:6px">Sem resposta: ${Math.max(0, ADM.students.length - g.yes.length - g.no.length)}</div></div>`;
}

function admPosts() {
  return `<div class="card"><h2>Novo recado</h2><input id="pt" maxlength="120" placeholder="Título"><textarea id="px" rows="4" placeholder="Mensagem para os pais"></textarea>${fld('Pedir confirmação de presença?', '<select id="pq"><option value="">Não</option><option value="1">Sim, perguntar "Seu aluno vai?"</option></select>')}<button class="btn" data-act="post">Publicar recado</button></div>
<h2>Recados publicados</h2>${PUB.posts.map((p) => `<div class="card"><div class="head"><h3 style="margin:0">${esc(p.title)}</h3><button class="btn s d" data-del="post|${p.id}">${arm === 'post|' + p.id ? 'Confirmar?' : 'Apagar'}</button></div><div style="white-space:pre-wrap">${esc(p.text)}</div><div class="mu">${new Date(p.ts).toLocaleDateString('pt-BR')}${REACT.map(([k, e]) => ((p.react || {})[k] ? ` · ${e} ${p.react[k]}` : '')).join('')}</div>${p.ask ? goingList(p) : ''}${talk(p, true)}</div>`).join('') || '<div class="empty">Nenhum recado publicado.</div>'}`;
}

function admCamps() {
  return `<div class="card"><h2>Nova campanha ou sorteio</h2><select id="ct" aria-label="Tipo"><option value="campanha">Campanha (meta em R$)</option><option value="sorteio">Sorteio</option></select><input id="cn" maxlength="120" placeholder="Título"><textarea id="cd" rows="2" placeholder="Descrição"></textarea><div class="row"><input id="cg" type="number" placeholder="Meta em R$ (campanha)"><input id="cp" placeholder="Prêmio (sorteio)"></div><input type="file" accept="image/*" data-cfile="new" hidden>${CIMG ? `<img class="cimg" src="data:image/jpeg;base64,${CIMG}" alt="Imagem escolhida">` : ''}<div class="acts wrap" style="margin:4px 0 2px"><button class="btn g" data-cpick="new">${CIMG ? 'Trocar imagem' : 'Escolher imagem'}</button>${CIMG ? '<button class="btn d" data-cnoimg="new">Tirar imagem</button>' : ''}</div><div class="mu" style="margin-bottom:10px">Com imagem, ela também aparece na tela Início.</div><button class="btn" data-act="camp">Criar</button></div>
<h2>Campanhas e sorteios criados</h2>${campList(true)}`;
}

function admPix(pix) {
  return `<div class="card"><h2>PIX da escolinha</h2>${fld('Nome do recebedor', `<input id="pn" value="${esc(pix.name || '')}">`)}${fld('Código PIX copia e cola (ou a chave)', `<textarea id="pc" rows="4">${esc(pix.code || '')}</textarea>`)}<button class="btn" data-act="pix">Salvar PIX</button></div>`;
}

function vAdmin() {
  if (!atok || !ADM) return gate();
  const R = ADM.students;
  const T = [['alunos', 'Alunos'], ['recados', 'Recados'], ['news', 'Notícias'], ['camp', 'Campanhas'], ['lanche', 'BAR'], ['fin', 'Financeiro'], ['plan', 'Planilha'], ['pix', 'PIX'], ['backup', 'Backup']];
  const body = { alunos: () => admStudents(R), recados: admPosts, news: admNews, camp: admCamps, lanche: () => admSnack(R), fin: () => fin(R), plan: () => plan(R), pix: () => admPix(ADM.pix || {}), backup: admBackup }[AT]();
  return `<div class="sub">${T.map(([k, l]) => `<button class="btn s ${AT === k ? '' : 'g'}" data-at="${k}">${l}</button>`).join('')}<button class="btn s d" data-act="alogout">Sair</button></div>${body}`;
}

/* ---------- desenho ---------- */
function render() {
  const a = document.activeElement;
  if (a && /INPUT|TEXTAREA/.test(a.tagName)) { pending = true; return; }
  pending = false;
  tabs();
  if (!loaded) { $('#app').innerHTML = '<div class="empty">Carregando…</div>'; return; }
  // Guarda o que foi digitado e ainda não foi salvo, para um aviso na tela não apagar o formulário
  const scr = [tab, AT, ED, !!ME, !!ADM, snackScreen(), NE, NV && NV.id].join('|');
  const keep = {};
  if (scr === lastScr) {
    document.querySelectorAll('#app input[id],#app textarea[id],#app select[id]').forEach((el) => {
      const def = el.tagName === 'SELECT' ? [...el.options].findIndex((o) => o.defaultSelected) : el.defaultValue;
      if (el.tagName === 'SELECT' ? el.selectedIndex !== Math.max(0, def) : el.value !== def) keep[el.id] = el.value;
    });
  }
  lastScr = scr;
  const v = { home: vHome, pais: vPais, alunos: vAlunos, camp: vCamp, admin: vAdmin }[tab]();
  $('#app').innerHTML = v + (msg ? `<div class="card toast" style="position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:var(--pr);color:#fff;padding:10px 18px;border-radius:99px;z-index:9">${esc(msg)}</div>` : '');
  for (const i of Object.keys(keep)) { const el = document.getElementById(i); if (el) el.value = keep[i]; }
  filterStudents();
}
let lastScr = '';
const clear = (...ids) => ids.forEach((i) => { const el = document.getElementById(i); if (!el) return; if (el.tagName === 'SELECT') el.selectedIndex = Math.max(0, [...el.options].findIndex((o) => o.defaultSelected)); else el.value = el.defaultValue; });
document.addEventListener('focusout', () => setTimeout(() => { if (pending) render(); }, 50));

/* ---------- foto ---------- */
// Corta no centro, reduz e regrava em JPEG (isso também apaga a localização gravada pelo celular)
async function shrinkPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas');
    c.width = c.height = 400;
    const x = c.getContext('2d');
    x.fillStyle = '#fff';
    x.fillRect(0, 0, 400, 400);
    x.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 400, 400);
    return c.toDataURL('image/jpeg', 0.82).split(',')[1];
  } catch (e) {
    throw new Error('Não foi possível abrir essa foto. Use um arquivo JPG ou PNG.');
  } finally { URL.revokeObjectURL(url); }
}

// Mantém a proporção e reduz até caber no limite do servidor
async function shrinkImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas'), x = c.getContext('2d');
    for (const [side, q] of [[1200, 0.82], [1200, 0.65], [1000, 0.6], [800, 0.6], [600, 0.5]]) {
      const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      x.fillStyle = '#fff';
      x.fillRect(0, 0, c.width, c.height);
      x.drawImage(img, 0, 0, c.width, c.height);
      const out = c.toDataURL('image/jpeg', q).split(',')[1];
      if (out.length <= 440000) return out;
    }
    throw new Error('grande');
  } catch (e) {
    throw new Error('Não foi possível usar essa imagem. Tente um arquivo JPG ou PNG.');
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- ações ---------- */
async function afterAdmin(p, ok) { const r = await run(p, ok); await Promise.all([loadAdmin(), loadPublic()]); return r; }

document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  const ae = document.activeElement;
  if (ae && ae !== document.body && ae !== b && /INPUT|TEXTAREA|SELECT/.test(ae.tagName)) { pending = true; setTimeout(() => ae.blur(), 0); }
  if (d.t) { tab = d.t; arm = ''; ED = ''; QS = ''; NV = null; if (tab === 'home') { loadPublic(); loadMe(); } if (tab === 'pais') loadMe(); if (tab === 'admin') loadAdmin(); render(); return; }
  if (d.at) { AT = d.at; ED = ''; QS = ''; arm = ''; if (AT === 'lanche') openSnack(); render(); return; }
  if (d.sn) { snackClick(d); return; }
  if (d.nw) { newsClick(d); return; }
  if (d.ed !== undefined) { ED = d.ed; arm = ''; render(); window.scrollTo(0, 0); return; }
  if (d.copy) { copy(ME.pix.code); return; }
  if (d.csv) { csvDown(ADM.students); return; }
  if (d.fee) { const [id, i] = d.fee.split('|'); afterAdmin(api('toggle_fee', { id, key: key(+i) }, atok)); return; }
  if (d.cpick) { document.querySelector(`[data-cfile="${d.cpick}"]`).click(); return; }
  if (d.cnoimg) {
    if (d.cnoimg === 'new') { CIMG = ''; render(); return; }
    if (arm !== 'ci' + d.cnoimg) { arm = 'ci' + d.cnoimg; render(); return; }
    arm = '';
    afterAdmin(api('set_camp_img', { id: d.cnoimg, img: '' }, atok), 'Imagem removida!');
    return;
  }
  if (d.pick) { document.querySelector('[data-file]').click(); return; }
  if (d.nophoto) {
    if (arm !== 'photo') { arm = 'photo'; render(); return; }
    arm = '';
    afterAdmin(api('set_photo', { id: d.nophoto, photo: '' }, atok), 'Foto removida!');
    return;
  }
  if (d.note) { afterAdmin(api('set_note', { id: d.note, note: val('n' + d.note) }, atok), 'Salvo!'); return; }
  if (d.acc) { afterAdmin(api('set_access', { id: d.acc, user: val('au' + d.acc), pass: document.getElementById('aw' + d.acc).value }, atok), 'Acesso salvo!').then((r) => { if (r) clear('aw' + d.acc); }); return; }
  if (d.del) {
    if (arm !== d.del) { arm = d.del; render(); return; }
    arm = '';
    const [kind, id] = d.del.split('|');
    const act = { student: 'del_student', post: 'del_post', camp: 'del_camp', news: 'del_news' }[kind];
    if (kind === 'news' && NE === id) resetNews();
    afterAdmin(api(act, { id }, atok), 'Removido!').then((r) => { if (r && ED === id) { ED = ''; render(); } });
    return;
  }
  if (d.talk) { openTalk.add(d.talk); render(); return; }
  if (d.say) {
    const data = { post: d.say, text: val('rp' + d.say) }, box = 'rp' + d.say;
    if (!data.text) return toast('Escreva a resposta.');
    if (!d.adm) { interact('reply', data).then((r) => { if (r) clear(box); }); return; }
    if (busy) return;
    busy = true;
    afterAdmin(api('admin_reply', data, atok)).then((r) => { if (r) clear(box); }).finally(() => { busy = false; });
    return;
  }
  if (d.delrep) {
    if (arm !== 'rep' + d.delrep) { arm = 'rep' + d.delrep; render(); return; }
    arm = '';
    if (d.adm) afterAdmin(api('admin_del_reply', { id: d.delrep }, atok), 'Resposta apagada!'); else interact('del_reply', { id: d.delrep });
    return;
  }
  if (d.react) { const [post, v] = d.react.split('|'); interact('react', { post, v: mine().react[post] === v ? '' : v }); return; }
  if (d.rsvp) { const [post, v] = d.rsvp.split('|'); interact('rsvp', { post, v: mine().going[post] === v ? '' : v }); return; }
  if (d.cheer) { interact('cheer', { id: d.cheer, v: mine().cheers.includes(d.cheer) ? 0 : 1 }); return; }
  if (d.draw) {
    if (arm !== 'draw' + d.draw) { arm = 'draw' + d.draw; render(); return; } // o ganhador não pode ser trocado depois
    arm = '';
    afterAdmin(api('draw', { id: d.draw }, atok), 'Sorteio realizado!');
    return;
  }
  if (d.raise) { afterAdmin(api('raise', { id: d.raise, raised: val('r' + d.raise) }, atok), 'Atualizado!').then((r) => { if (r) clear('r' + d.raise); }); return; }
  if (d.backup) { backupDown(); return; }
  const act = d.act;
  if (!act) return;
  if (act === 'login') {
    run(api('login', { user: val('lu'), pass: document.getElementById('lp').value })).then((r) => {
      if (!r) return;
      ptok = r.token; ME = { student: r.student, pix: r.pix, snack: r.snack, mine: r.mine };
      try { localStorage.setItem('ptok', ptok); } catch (x) {}
      render();
    });
  }
  if (act === 'logout') { logoutParent(); render(); }
  if (act === 'alogin') {
    run(api('admin_login', { pass: document.getElementById('ap').value })).then(async (r) => {
      if (!r) return;
      atok = r.token; try { sessionStorage.setItem('atok', atok); } catch (x) {}
      await loadAdmin();
    });
  }
  if (act === 'alogout') { logoutAdmin(); render(); }
  if (act === 'pix') afterAdmin(api('save_pix', { name: val('pn'), code: val('pc') }, atok), 'PIX salvo!');
  if (act === 'student') {
    if (busy) return;
    busy = true; // evita cadastrar duas vezes com clique duplo
    const data = { name: val('sn'), birth: val('sb'), enrolled: val('se'), category: val('sc'), parent: val('sp'), phone: val('st'), value: val('sv'), dueDay: val('sd'), start: val('sm') };
    const at = ED, novo = ED === 'new';
    const p = novo ? api('add_student', { ...data, user: val('su'), pass: document.getElementById('sw').value }, atok) : api('update_student', { ...data, id: ED }, atok);
    afterAdmin(p, novo ? 'Aluno cadastrado!' : 'Dados salvos!').then((r) => { if (r && ED === at) { ED = ''; if (novo) QS = ''; render(); window.scrollTo(0, 0); } }).finally(() => { busy = false; });
  }
  if (act === 'post') afterAdmin(api('add_post', { title: val('pt'), text: val('px'), ask: val('pq') }, atok), 'Recado publicado!').then((r) => { if (r) clear('pt', 'px', 'pq'); });
  if (act === 'camp') { if (busy) return; busy = true; afterAdmin(api('add_camp', { img: CIMG, type: val('ct'), title: val('cn'), desc: val('cd'), goal: val('cg'), prize: val('cp') }, atok), 'Criado!').then((r) => { if (r) { CIMG = ''; clear('cn', 'cd', 'cg', 'cp', 'ct'); render(); } }).finally(() => { busy = false; }); }
});

document.addEventListener('keydown', (e) => { // Enter envia a resposta
  if (e.key !== 'Enter' || e.isComposing || !/^rp/.test(e.target.id || '')) return;
  e.preventDefault(); e.target.blur(); e.target.parentElement.querySelector('[data-say]').click();
});
document.addEventListener('input', (e) => { if (e.target.id === 'q') { QS = e.target.value; filterStudents(); } });
document.addEventListener('change', (e) => {
  if (e.target.dataset.nfile) { newsFile(e.target); return; }
  if (e.target.dataset.cfile) {
    const id = e.target.dataset.cfile, file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    arm = '';
    if (id === 'new') run(shrinkImage(file)).then((img) => { if (img) { CIMG = img; render(); } });
    else { toast('Enviando imagem…'); afterAdmin(shrinkImage(file).then((img) => api('set_camp_img', { id, img }, atok)), 'Imagem salva!'); }
    return;
  }
  if (e.target.dataset.file) {
    const id = e.target.dataset.file, file = e.target.files[0];
    e.target.value = '';
    if (file) { arm = ''; toast('Enviando foto…'); afterAdmin(shrinkPhoto(file).then((photo) => api('set_photo', { id, photo }, atok)), 'Foto salva!'); }
    return;
  }
  if (e.target.id === 'fm') { FM = +e.target.value; render(); }
  if (e.target.id === 'ff') { FF = e.target.value; render(); }
  if (e.target.id === 'ps') { PS = e.target.value; render(); }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const id = e.target.id;
  const btn = id === 'lp' || id === 'lu' ? '[data-act=login]' : id === 'ap' ? '[data-act=alogin]' : null;
  if (btn) document.querySelector(btn).click();
});

/* ---------- início ---------- */
render();
(async () => {
  await Promise.all([loadPublic(), loadMe(), loadAdmin()]);
  setInterval(() => { if (document.hidden) return; if (tab === 'pais' && ptok) loadMe(); if (tab === 'home' && ptok) { loadMe(); loadPublic(); } }, 30000);
})();
