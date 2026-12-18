'use strict';
const crypto = require('crypto');
const { getStore } = require('../lib/store');
const { sign, verify, safeEqual, hashPassword, checkPassword } = require('../lib/auth');

const ADMIN_TTL = 60 * 60 * 8; // 8 horas
const PARENT_TTL = 60 * 60 * 24 * 30; // 30 dias

const fail = (status, error) => Object.assign(new Error(error), { status });
const id = () => crypto.randomBytes(6).toString('hex');
const str = (v, max = 200) => String(v == null ? '' : v).trim().slice(0, max);
const num = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
// Aceita só datas reais no formato AAAA-MM-DD; qualquer outra coisa vira vazio
const date = (v) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return '';
  const d = new Date(v + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === v ? v : '';
};
// Telefone com DDD, guardado só com os dígitos (aceita +55 na frente)
const phone = (v) => {
  let d = str(v, 40).replace(/\D/g, '');
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  if (d && d.length !== 10 && d.length !== 11) throw fail(400, 'Telefone inválido. Use DDD + número.');
  return d;
};
// Dados cadastrais, usados tanto no cadastro quanto na edição
function profile(b) {
  const name = str(b.name, 80);
  if (!name) throw fail(400, 'Informe o nome do aluno.');
  return {
    name,
    birth: date(b.birth),
    enrolled: date(b.enrolled),
    category: str(b.category, 40),
    parent: str(b.parent, 80),
    phone: phone(b.phone),
    value: Math.max(0, num(b.value)),
    dueDay: Math.min(28, Math.max(1, Math.round(num(b.dueDay || 10, 10)))),
    start: Math.min(11, Math.max(0, Math.round(num(b.start)))),
  };
}
// Imagem JPEG em base64, já reduzida pelo navegador
const jpeg = (v, max) => {
  const p = String(v);
  if (p.length > max) throw fail(400, 'Imagem muito grande.');
  if (!/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(p)) throw fail(400, 'Formato de imagem inválido.');
  return p;
};
const CAMP_IMG_MAX = 450000;
const list = (o) => Object.values(o || {});

// Campos que qualquer visitante pode ver
// (do nascimento, só dia e mês: o ano vai como 0000)
const pub = (s) => ({ id: s.id, name: s.name, birth: s.birth ? '0000' + s.birth.slice(4) : '', category: s.category, note: s.note, photo: s.photo || 0 });
// Campos financeiros: só o responsável do aluno e o administrador
const priv = (s) => ({ ...pub(s), birth: s.birth, enrolled: s.enrolled || '', parent: s.parent, phone: s.phone || '', value: s.value, dueDay: s.dueDay, start: s.start, fees: s.fees || {}, user: s.user || '' });

async function limit(redis, req, bucket, max) {
  const ip = String(req.headers['x-forwarded-for'] || 'x').split(',')[0].trim();
  const k = `rl:${bucket}:${ip}`;
  const n = await redis.incr(k);
  if (n === 1) await redis.expire(k, 600);
  if (n > max) throw fail(429, 'Muitas tentativas. Aguarde alguns minutos.');
}

function session(req, role) {
  const h = String(req.headers.authorization || '');
  const p = verify(h.startsWith('Bearer ') ? h.slice(7) : '');
  if (!p || p.role !== role) throw fail(401, 'Sessão expirada. Entre novamente.');
  return p;
}

async function allStudents(redis) {
  return list(await redis.hgetall('students')).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR'));
}

// ---------- interação no mural ----------
// Hash "inter": r|recado|aluno = reação, v|recado|aluno = presença, b|AAAA-MM|aniversariante|aluno = parabéns
const REACTIONS = ['like', 'love', 'ball'];
const monthNow = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
const interRows = (h) => Object.entries(h || {}).map(([k, v]) => ({ k, v: String(v), p: k.split('|') }));
async function dropInter(redis, test) {
  const ks = interRows(await redis.hgetall('inter')).filter((x) => test(x.p)).map((x) => x.k);
  if (ks.length) await redis.hdel('inter', ...ks);
}

// Respostas aos recados: qualquer visitante lê; só pais com login e a administração escrevem
async function repliesFor(redis, names, sid) {
  const out = {};
  for (const x of list(await redis.hgetall('replies')).sort((a, b) => a.ts - b.ts)) {
    if (!x.club && !names[x.sid]) continue;
    (out[x.post] = out[x.post] || []).push({ id: x.id, text: x.text, ts: x.ts, club: !!x.club, who: x.club ? 'Clube da Bola' : 'Responsável de ' + names[x.sid], own: !x.club && x.sid === sid });
  }
  return out;
}
async function saveReply(redis, b, who) {
  const text = str(b.text, 500);
  if (!text) throw fail(400, 'Escreva a resposta.');
  const p = await redis.hget('posts', str(b.post, 40));
  if (!p) throw fail(404, 'Este recado foi apagado.');
  if (who.sid && list(await redis.hgetall('replies')).filter((x) => x.post === p.id && x.sid === who.sid).length >= 30) throw fail(429, 'Limite de respostas neste recado atingido.');
  const x = { id: id(), post: p.id, text, ts: Date.now(), ...who };
  await redis.hset('replies', { [x.id]: x });
  return { id: x.id };
}
async function dropReplies(redis, test) {
  const ks = list(await redis.hgetall('replies')).filter(test).map((x) => x.id);
  if (ks.length) await redis.hdel('replies', ...ks);
}

async function publicData(redis) {
  const [students, posts, camps, inter, news] = await Promise.all([
    allStudents(redis),
    redis.hgetall('posts'),
    redis.hgetall('campaigns'),
    redis.hgetall('inter'),
    redis.hgetall('news'),
  ]);
  // visitantes recebem só os totais, nunca quem reagiu ou confirmou
  const react = {}, going = {}, cheers = {}, month = monthNow();
  for (const { p, v } of interRows(inter)) {
    if (p[0] === 'r') { const o = (react[p[1]] = react[p[1]] || {}); o[v] = (o[v] || 0) + 1; }
    if (p[0] === 'v') { const o = (going[p[1]] = going[p[1]] || { yes: 0, no: 0 }); o[v]++; }
    if (p[0] === 'b' && p[1] === month) cheers[p[2]] = (cheers[p[2]] || 0) + 1;
  }
  const replies = await repliesFor(redis, Object.fromEntries(students.map((s) => [s.id, s.name])));
  return {
    students: students.map(pub),
    // na lista vai só o começo do texto; a matéria completa vem por news_item
    news: list(news).sort((a, b) => b.ts - a.ts).map((x) => ({ id: x.id, title: x.title, img: x.img, ts: x.ts, lead: x.text.length > 180 ? x.text.slice(0, 180).replace(/\s+\S*$/, '') + '…' : x.text })),
    cheers,
    posts: list(posts).map((x) => ({ ...x, react: react[x.id] || {}, going: going[x.id] || { yes: 0, no: 0 }, replies: replies[x.id] || [] })).sort((a, b) => (b.ts || 0) - (a.ts || 0)),
    campaigns: list(camps).sort((a, b) => (b.ts || 0) - (a.ts || 0)),
    counts: {}, // só para páginas antigas ainda abertas
  };
}

async function parentData(redis, sid) {
  const s = await redis.hget('students', sid);
  if (!s) throw fail(401, 'Aluno não encontrado.');
  const pix = (await redis.hget('config', 'pix')) || {};
  const mine = { react: {}, going: {}, cheers: [] }, month = monthNow();
  for (const { p, v } of interRows(await redis.hgetall('inter'))) {
    if (p[p.length - 1] !== sid) continue;
    if (p[0] === 'r') mine.react[p[1]] = v;
    if (p[0] === 'v') mine.going[p[1]] = v;
    if (p[0] === 'b' && p[1] === month) mine.cheers.push(p[2]);
  }
  const names = Object.fromEntries((await allStudents(redis)).map((x) => [x.id, x.name]));
  mine.replies = await repliesFor(redis, names, sid);
  return { student: priv(s), pix, joined: [], snack: await snackAccount(redis, sid), mine };
}

async function adminData(redis) {
  const [students, pix, inter, news] = await Promise.all([allStudents(redis), redis.hget('config', 'pix'), redis.hgetall('inter'), redis.hgetall('news')]);
  const names = Object.fromEntries(students.map((s) => [s.id, s.name]));
  const going = {}; // recado -> quem vai e quem não vai
  for (const { p, v } of interRows(inter)) {
    if (p[0] !== 'v' || !names[p[2]]) continue;
    (going[p[1]] = going[p[1]] || { yes: [], no: [] })[v].push(names[p[2]]);
  }
  for (const g of Object.values(going)) { g.yes.sort((a, b) => a.localeCompare(b, 'pt-BR')); g.no.sort((a, b) => a.localeCompare(b, 'pt-BR')); }
  return { students: students.map(priv), pix: pix || {}, going, replies: await repliesFor(redis, names), news: list(news).sort((a, b) => b.ts - a.ts) };
}

async function usernameTaken(redis, user, exceptSid) {
  const u = await redis.hget('users', user.toLowerCase());
  return !!(u && u.sid !== exceptSid);
}

async function setAccess(redis, sid, user, pass) {
  const s = await redis.hget('students', sid);
  if (!s) throw fail(404, 'Aluno não encontrado.');
  if (!user || user.length < 3) throw fail(400, 'Usuário com pelo menos 3 caracteres.');
  if (String(pass || '').length < 6) throw fail(400, 'Senha com pelo menos 6 caracteres.');
  if (await usernameTaken(redis, user, sid)) throw fail(409, 'Esse usuário já existe.');
  if (s.user && s.user.toLowerCase() !== user.toLowerCase()) await redis.hdel('users', s.user.toLowerCase());
  const { salt, hash } = await hashPassword(pass);
  await redis.hset('users', { [user.toLowerCase()]: { sid, salt, hash } });
  await redis.hset('students', { [sid]: { ...s, user } });
}

// ---------- lanchonete ----------
// Valores em centavos. Itens em aberto de todos ficam em "snack_open"; os pagos, em "snack_paid:<aluno>".
async function snackAccount(redis, sid) {
  const [open, paid] = await Promise.all([redis.hgetall('snack_open'), redis.hgetall('snack_paid:' + sid)]);
  const p = paid || {};
  return { open: list(open).filter((x) => x.sid === sid && !p[x.id]), paid: list(paid) };
}
const idList = (v) => {
  const ids = [...new Set((Array.isArray(v) ? v : []).map((x) => str(x, 40)))];
  if (!ids.length) throw fail(400, 'Selecione pelo menos um item.');
  if (ids.length > 500) throw fail(400, 'Selecione no máximo 500 itens por vez.');
  return ids;
};
const pick = (items, ids) => Object.fromEntries(items.filter((x) => ids.includes(x.id)).map((x) => [x.id, x]));

// ---------- backup ----------
const BACKUP = ['students', 'users', 'posts', 'campaigns', 'entries', 'config', 'news', 'inter', 'replies', 'snack_products', 'snack_open'];
const BACKUP_IMG = ['photos', 'camp_img', 'news_img'];

const actions = {
  // Cópia completa do banco, em partes: primeiro os dados e a lista de imagens; depois as imagens, poucas por vez
  // (a Vercel limita o tamanho de cada resposta).
  async backup(redis, b, req) {
    session(req, 'admin');
    if (b.img) {
      if (!BACKUP_IMG.includes(b.img)) throw fail(400, 'Parte inválida.');
      const ids = idList(b.ids);
      if (ids.length > 4) throw fail(400, 'Peça no máximo 4 imagens por vez.');
      const got = await Promise.all(ids.map((i) => redis.hget(b.img, i)));
      return { items: Object.fromEntries(ids.map((i, n) => [i, got[n]]).filter((x) => x[1])) };
    }
    const data = {}, images = {};
    const all = await Promise.all(BACKUP.map((k) => redis.hgetall(k)));
    BACKUP.forEach((k, n) => { data[k] = all[n] || {}; });
    const sids = Object.keys(data.students);
    const paid = await Promise.all(sids.map((i) => redis.hgetall('snack_paid:' + i)));
    sids.forEach((i, n) => { if (paid[n]) data['snack_paid:' + i] = paid[n]; });
    const ref = { photos: sids, camp_img: Object.keys(data.campaigns), news_img: Object.keys(data.news) };
    const flag = { photos: (i) => data.students[i].photo, camp_img: (i) => data.campaigns[i].img, news_img: (i) => data.news[i].img };
    for (const k of BACKUP_IMG) images[k] = ref[k].filter(flag[k]);
    return { app: 'clubedabola', version: 1, created: new Date().toISOString(), data, images };
  },

  // ---------- público ----------
  async public(redis) {
    return publicData(redis);
  },

  async news_item(redis, b) {
    const x = await redis.hget('news', str(b.id, 40));
    if (!x) throw fail(404, 'Esta notícia não está mais disponível.');
    return x;
  },

  // img: ausente = manter, vazio = remover, base64 = trocar
  async save_news(redis, b, req) {
    session(req, 'admin');
    const title = str(b.title, 160), text = str(b.text, 15000);
    if (!title) throw fail(400, 'Informe o título.');
    if (!text) throw fail(400, 'Escreva o texto da notícia.');
    const old = b.id ? await redis.hget('news', str(b.id, 40)) : null;
    if (b.id && !old) throw fail(404, 'Notícia não encontrada.');
    const x = { ...(old || { id: id(), ts: Date.now(), img: 0 }), title, text };
    if (b.img) {
      await redis.hset('news_img', { [x.id]: jpeg(b.img, CAMP_IMG_MAX) });
      x.img = Date.now();
    } else if (b.img === '') {
      await redis.hdel('news_img', x.id);
      x.img = 0;
    }
    await redis.hset('news', { [x.id]: x });
    return { id: x.id };
  },

  async del_news(redis, b, req) {
    session(req, 'admin');
    await redis.hdel('news', str(b.id, 40));
    await redis.hdel('news_img', str(b.id, 40));
    return { ok: true };
  },

  async login(redis, b, req) {
    await limit(redis, req, 'login', 15);
    const user = str(b.user, 60).toLowerCase();
    const u = user ? await redis.hget('users', user) : null;
    // compara sempre, para não revelar se o usuário existe
    const ok = u ? await checkPassword(String(b.pass || ''), u.salt, u.hash) : (await hashPassword('x'), false);
    if (!ok) throw fail(401, 'Usuário ou senha incorretos.');
    return { token: sign({ role: 'parent', sid: u.sid }, PARENT_TTL), ...(await parentData(redis, u.sid)) };
  },

  async me(redis, b, req) {
    const p = session(req, 'parent');
    return parentData(redis, p.sid);
  },

  // valor vazio = desfazer
  async react(redis, b, req) {
    const p = session(req, 'parent'), post = str(b.post, 40), v = str(b.v, 10);
    if (v && !REACTIONS.includes(v)) throw fail(400, 'Reação inválida.');
    const [x, s] = await Promise.all([redis.hget('posts', post), redis.hget('students', p.sid)]);
    if (!s) throw fail(401, 'Aluno não encontrado.');
    if (!x) throw fail(404, 'Este recado foi apagado.');
    const k = `r|${x.id}|${p.sid}`;
    if (v) await redis.hset('inter', { [k]: v }); else await redis.hdel('inter', k);
    return { ok: true };
  },

  async rsvp(redis, b, req) {
    const p = session(req, 'parent'), post = str(b.post, 40), v = str(b.v, 10);
    if (v && v !== 'yes' && v !== 'no') throw fail(400, 'Resposta inválida.');
    const [x, s] = await Promise.all([redis.hget('posts', post), redis.hget('students', p.sid)]);
    if (!s) throw fail(401, 'Aluno não encontrado.');
    if (!x) throw fail(404, 'Este recado foi apagado.');
    if (!x.ask) throw fail(400, 'Este recado não pede confirmação.');
    const k = `v|${x.id}|${p.sid}`;
    if (v) await redis.hset('inter', { [k]: v }); else await redis.hdel('inter', k);
    return { ok: true };
  },

  async cheer(redis, b, req) {
    const p = session(req, 'parent'), month = monthNow();
    const [kid, s] = await Promise.all([redis.hget('students', str(b.id, 40)), redis.hget('students', p.sid)]);
    if (!s) throw fail(401, 'Aluno não encontrado.');
    if (!kid) throw fail(404, 'Aluno não encontrado.');
    if (!kid.birth || kid.birth.slice(5, 7) !== month.slice(5)) throw fail(400, 'O aniversário não é neste mês.');
    const k = `b|${month}|${kid.id}|${p.sid}`;
    if (b.v) {
      await dropInter(redis, (q) => q[0] === 'b' && q[1] !== month); // limpa os meses anteriores
      await redis.hset('inter', { [k]: 1 });
    } else await redis.hdel('inter', k);
    return { ok: true };
  },

  async reply(redis, b, req) {
    const p = session(req, 'parent');
    if (!(await redis.hget('students', p.sid))) throw fail(401, 'Aluno não encontrado.');
    return saveReply(redis, b, { sid: p.sid });
  },

  async del_reply(redis, b, req) {
    const p = session(req, 'parent');
    const x = await redis.hget('replies', str(b.id, 40));
    if (x && x.sid !== p.sid) throw fail(403, 'Você só pode apagar as suas respostas.');
    if (x) await redis.hdel('replies', x.id);
    return { ok: true };
  },

  async admin_reply(redis, b, req) {
    session(req, 'admin');
    return saveReply(redis, b, { club: 1 });
  },

  async admin_del_reply(redis, b, req) {
    session(req, 'admin');
    await redis.hdel('replies', str(b.id, 40));
    return { ok: true };
  },

  async admin_login(redis, b, req) {
    await limit(redis, req, 'admin', 10);
    const expected = process.env.ADMIN_PASSWORD;
    if (!expected) throw fail(500, 'ADMIN_PASSWORD não configurada.');
    if (!safeEqual(b.pass || '', expected)) throw fail(401, 'Senha incorreta.');
    return { token: sign({ role: 'admin' }, ADMIN_TTL) };
  },

  // ---------- administração ----------
  async admin_data(redis, b, req) {
    session(req, 'admin');
    return adminData(redis);
  },

  async save_pix(redis, b, req) {
    session(req, 'admin');
    await redis.hset('config', { pix: { name: str(b.name, 80), code: str(b.code, 1000) } });
    return { ok: true };
  },

  async add_student(redis, b, req) {
    session(req, 'admin');
    const s = { id: id(), ...profile(b), note: '', fees: {}, user: '' };
    await redis.hset('students', { [s.id]: s });
    if (b.user || b.pass) {
      try {
        await setAccess(redis, s.id, str(b.user, 60), String(b.pass || ''));
      } catch (e) {
        await redis.hdel('students', s.id); // não deixa aluno sem acesso por erro de cadastro
        throw e;
      }
    }
    return { id: s.id };
  },

  async set_access(redis, b, req) {
    session(req, 'admin');
    await setAccess(redis, str(b.id, 40), str(b.user, 60), String(b.pass || ''));
    return { ok: true };
  },

  async set_note(redis, b, req) {
    session(req, 'admin');
    const s = await redis.hget('students', str(b.id, 40));
    if (!s) throw fail(404, 'Aluno não encontrado.');
    await redis.hset('students', { [s.id]: { ...s, note: str(b.note, 80) } });
    return { ok: true };
  },

  async update_student(redis, b, req) {
    session(req, 'admin');
    const s = await redis.hget('students', str(b.id, 40));
    if (!s) throw fail(404, 'Aluno não encontrado.');
    // mantém mensalidades pagas, destaque e acesso dos pais
    await redis.hset('students', { [s.id]: { ...s, ...profile(b) } });
    return { ok: true };
  },

  // Foto já reduzida pelo navegador; fica separada do cadastro para não pesar nas listas. Vazio = remover
  async set_photo(redis, b, req) {
    session(req, 'admin');
    const s = await redis.hget('students', str(b.id, 40));
    if (!s) throw fail(404, 'Aluno não encontrado.');
    if (!b.photo) {
      await redis.hdel('photos', s.id);
      await redis.hset('students', { [s.id]: { ...s, photo: 0 } });
      return { ok: true };
    }
    const p = jpeg(b.photo, 200000);
    await redis.hset('photos', { [s.id]: p });
    await redis.hset('students', { [s.id]: { ...s, photo: Date.now() } });
    return { ok: true };
  },

  async snack_data(redis, b, req) {
    session(req, 'admin');
    const [products, open] = await Promise.all([redis.hgetall('snack_products'), redis.hgetall('snack_open')]);
    return { products: list(products).sort((x, y) => x.name.localeCompare(y.name, 'pt-BR')), open: list(open) };
  },

  async snack_account(redis, b, req) {
    session(req, 'admin');
    return snackAccount(redis, str(b.sid, 40));
  },

  async save_product(redis, b, req) {
    session(req, 'admin');
    const name = str(b.name, 60);
    const price = Math.round(num(b.price) * 100);
    if (!name) throw fail(400, 'Informe o nome do produto.');
    if (!(price > 0 && price <= 1000000)) throw fail(400, 'Informe um preço válido.');
    let pid = str(b.id, 40);
    if (pid && !(await redis.hget('snack_products', pid))) throw fail(404, 'Produto não encontrado.');
    pid = pid || id();
    await redis.hset('snack_products', { [pid]: { id: pid, name, price } });
    return { id: pid };
  },

  async del_product(redis, b, req) {
    session(req, 'admin');
    await redis.hdel('snack_products', str(b.id, 40));
    return { ok: true };
  },

  async add_sale(redis, b, req) {
    session(req, 'admin');
    const sid = str(b.sid, 40);
    const [s, p] = await Promise.all([redis.hget('students', sid), redis.hget('snack_products', str(b.product, 40))]);
    if (!s) throw fail(404, 'Aluno não encontrado.');
    if (!p) throw fail(404, 'Escolha um produto.');
    const qty = num(b.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 999) throw fail(400, 'Quantidade inválida.');
    const day = date(b.date);
    if (!day) throw fail(400, 'Data inválida.');
    // nome e preço são copiados: mudar o produto depois não altera o que já foi lançado
    const x = { id: id(), sid, name: p.name, price: p.price, qty, total: p.price * qty, date: day, ts: Date.now() };
    await redis.hset('snack_open', { [x.id]: x });
    return { id: x.id };
  },

  async pay_sales(redis, b, req) {
    session(req, 'admin');
    const sid = str(b.sid, 40), ids = idList(b.ids), paidAt = date(b.date);
    if (!paidAt) throw fail(400, 'Data inválida.');
    const items = pick((await snackAccount(redis, sid)).open, ids);
    const found = Object.keys(items);
    if (!found.length) throw fail(409, 'Esses itens já foram baixados.');
    for (const k of found) items[k] = { ...items[k], paidAt };
    await redis.hset('snack_paid:' + sid, items); // grava antes de tirar do aberto, para nunca perder um lançamento
    await redis.hdel('snack_open', ...found);
    return { n: found.length };
  },

  async unpay_sales(redis, b, req) {
    session(req, 'admin');
    const sid = str(b.sid, 40);
    const items = pick((await snackAccount(redis, sid)).paid, idList(b.ids));
    const found = Object.keys(items);
    if (!found.length) throw fail(404, 'Item não encontrado.');
    for (const k of found) { const { paidAt, ...x } = items[k]; items[k] = x; }
    await redis.hset('snack_open', items);
    await redis.hdel('snack_paid:' + sid, ...found);
    return { n: found.length };
  },

  async del_sales(redis, b, req) {
    session(req, 'admin');
    const found = Object.keys(pick((await snackAccount(redis, str(b.sid, 40))).open, idList(b.ids)));
    if (found.length) await redis.hdel('snack_open', ...found);
    return { n: found.length };
  },

  async toggle_fee(redis, b, req) {
    session(req, 'admin');
    if (!/^\d{4}-\d{2}$/.test(b.key || '')) throw fail(400, 'Mês inválido.');
    const s = await redis.hget('students', str(b.id, 40));
    if (!s) throw fail(404, 'Aluno não encontrado.');
    const fees = { ...(s.fees || {}) };
    fees[b.key] = { paid: !(fees[b.key] && fees[b.key].paid), at: Date.now() };
    await redis.hset('students', { [s.id]: { ...s, fees } });
    return { ok: true };
  },

  async del_student(redis, b, req) {
    session(req, 'admin');
    const sid = str(b.id, 40);
    const s = await redis.hget('students', sid);
    if (!s) return { ok: true };
    await redis.hdel('students', sid);
    await redis.hdel('photos', sid);
    const acc = await snackAccount(redis, sid);
    if (acc.open.length) await redis.hdel('snack_open', ...acc.open.map((x) => x.id));
    if (acc.paid.length) await redis.hdel('snack_paid:' + sid, ...acc.paid.map((x) => x.id));
    if (s.user) await redis.hdel('users', s.user.toLowerCase());
    const mine = list(await redis.hgetall('entries')).filter((e) => e.kid === sid).map((e) => `${e.camp}_${e.kid}`);
    if (mine.length) await redis.hdel('entries', ...mine);
    await dropInter(redis, (q) => q[q.length - 1] === sid || (q[0] === 'b' && q[2] === sid));
    await dropReplies(redis, (x) => x.sid === sid);
    return { ok: true };
  },

  async add_post(redis, b, req) {
    session(req, 'admin');
    const title = str(b.title, 120);
    if (!title) throw fail(400, 'Informe o título.');
    const p = { id: id(), title, text: str(b.text, 3000), ask: b.ask ? 1 : 0, ts: Date.now() };
    await redis.hset('posts', { [p.id]: p });
    return { id: p.id };
  },

  async del_post(redis, b, req) {
    session(req, 'admin');
    const pid = str(b.id, 40);
    await redis.hdel('posts', pid);
    await dropInter(redis, (q) => q[0] !== 'b' && q[1] === pid);
    await dropReplies(redis, (x) => x.post === pid);
    return { ok: true };
  },

  async add_camp(redis, b, req) {
    session(req, 'admin');
    const title = str(b.title, 120);
    if (!title) throw fail(400, 'Informe o título.');
    const c = {
      id: id(),
      type: b.type === 'sorteio' ? 'sorteio' : 'campanha',
      title,
      desc: str(b.desc, 2000),
      goal: Math.max(0, num(b.goal)),
      prize: str(b.prize, 120),
      raised: 0,
      winner: '',
      ts: Date.now(),
    };
    if (b.img) {
      await redis.hset('camp_img', { [c.id]: jpeg(b.img, CAMP_IMG_MAX) });
      c.img = c.ts;
    }
    await redis.hset('campaigns', { [c.id]: c });
    return { id: c.id };
  },

  // vazio = remover
  async set_camp_img(redis, b, req) {
    session(req, 'admin');
    const c = await redis.hget('campaigns', str(b.id, 40));
    if (!c) throw fail(404, 'Campanha não encontrada.');
    if (b.img) await redis.hset('camp_img', { [c.id]: jpeg(b.img, CAMP_IMG_MAX) }); else await redis.hdel('camp_img', c.id);
    await redis.hset('campaigns', { [c.id]: { ...c, img: b.img ? Date.now() : 0 } });
    return { ok: true };
  },

  async raise(redis, b, req) {
    session(req, 'admin');
    const c = await redis.hget('campaigns', str(b.id, 40));
    if (!c) throw fail(404, 'Campanha não encontrada.');
    await redis.hset('campaigns', { [c.id]: { ...c, raised: Math.max(0, num(b.raised)) } });
    return { ok: true };
  },

  async draw(redis, b, req) {
    session(req, 'admin');
    const c = await redis.hget('campaigns', str(b.id, 40));
    if (!c || c.type !== 'sorteio') throw fail(404, 'Sorteio não encontrado.');
    if (c.winner) throw fail(409, 'Este sorteio já foi realizado.');
    // todos os alunos cadastrados no momento do sorteio concorrem, sem inscrição
    const kids = await allStudents(redis);
    if (!kids.length) throw fail(400, 'Cadastre os alunos antes de sortear.');
    const winner = kids[crypto.randomInt(kids.length)].name;
    await redis.hset('campaigns', { [c.id]: { ...c, winner, n: kids.length } });
    return { winner };
  },

  async del_camp(redis, b, req) {
    session(req, 'admin');
    const cid = str(b.id, 40);
    await redis.hdel('campaigns', cid);
    await redis.hdel('camp_img', cid);
    const rel = list(await redis.hgetall('entries')).filter((e) => e.camp === cid).map((e) => `${e.camp}_${e.kid}`);
    if (rel.length) await redis.hdel('entries', ...rel);
    return { ok: true };
  },
};

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method !== 'POST') throw fail(405, 'Método não permitido.');
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const fn = Object.prototype.hasOwnProperty.call(actions, body.action) ? actions[body.action] : null;
    if (!fn) throw fail(400, 'Ação inválida.');
    const out = await fn(getStore(), body, req);
    res.status(200).json(out);
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    res.status(status).json({ error: status === 500 && !e.status ? 'Erro interno.' : e.message });
  }
};

module.exports.actions = actions;
