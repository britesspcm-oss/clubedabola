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

async function publicData(redis) {
  const [students, posts, camps, entries] = await Promise.all([
    allStudents(redis),
    redis.hgetall('posts'),
    redis.hgetall('campaigns'),
    redis.hgetall('entries'),
  ]);
  const counts = {};
  for (const e of list(entries)) counts[e.camp] = (counts[e.camp] || 0) + 1;
  return {
    students: students.map(pub),
    posts: list(posts).sort((a, b) => (b.ts || 0) - (a.ts || 0)),
    campaigns: list(camps).sort((a, b) => (b.ts || 0) - (a.ts || 0)),
    counts,
  };
}

async function parentData(redis, sid) {
  const s = await redis.hget('students', sid);
  if (!s) throw fail(401, 'Aluno não encontrado.');
  const pix = (await redis.hget('config', 'pix')) || {};
  const entries = list(await redis.hgetall('entries')).filter((e) => e.kid === sid).map((e) => e.camp);
  return { student: priv(s), pix, joined: entries, snack: await snackAccount(redis, sid) };
}

async function adminData(redis) {
  const [students, pix] = await Promise.all([allStudents(redis), redis.hget('config', 'pix')]);
  return { students: students.map(priv), pix: pix || {} };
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

const actions = {
  // ---------- público ----------
  async public(redis) {
    return publicData(redis);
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

  async join(redis, b, req) {
    const p = session(req, 'parent');
    const c = await redis.hget('campaigns', str(b.camp, 40));
    if (!c || c.type !== 'sorteio') throw fail(404, 'Sorteio não encontrado.');
    if (c.winner) throw fail(409, 'Este sorteio já foi realizado.');
    await redis.hset('entries', { [`${c.id}_${p.sid}`]: { camp: c.id, kid: p.sid, at: Date.now() } });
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
    const p = String(b.photo);
    if (p.length > 200000) throw fail(400, 'Foto muito grande.');
    if (!/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(p)) throw fail(400, 'Formato de foto inválido.');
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
    return { ok: true };
  },

  async add_post(redis, b, req) {
    session(req, 'admin');
    const title = str(b.title, 120);
    if (!title) throw fail(400, 'Informe o título.');
    const p = { id: id(), title, text: str(b.text, 3000), ts: Date.now() };
    await redis.hset('posts', { [p.id]: p });
    return { id: p.id };
  },

  async del_post(redis, b, req) {
    session(req, 'admin');
    await redis.hdel('posts', str(b.id, 40));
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
    await redis.hset('campaigns', { [c.id]: c });
    return { id: c.id };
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
    const kids = list(await redis.hgetall('entries')).filter((e) => e.camp === c.id);
    if (!kids.length) throw fail(400, 'Ainda não há participantes.');
    const pick = kids[crypto.randomInt(kids.length)];
    const s = await redis.hget('students', pick.kid);
    const winner = s ? s.name : 'Participante';
    await redis.hset('campaigns', { [c.id]: { ...c, winner } });
    return { winner };
  },

  async del_camp(redis, b, req) {
    session(req, 'admin');
    const cid = str(b.id, 40);
    await redis.hdel('campaigns', cid);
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
