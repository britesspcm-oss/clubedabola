'use strict';
// Teste de fumaça da API com armazenamento em memória. Uso: npm test
process.env.USE_MEMORY_STORE = '1';
process.env.ADMIN_PASSWORD = 'admin-secreta';
process.env.SESSION_SECRET = 'segredo-de-teste-com-mais-de-16-caracteres';

const assert = require('assert');
const handler = require('../api/rpc');
const photo = require('../api/photo');
async function getPhoto(id, key = 'id') {
  const h = {};
  let body;
  const res = { setHeader(k, v) { h[k] = v; }, end(b) { body = b; } };
  await photo({ method: 'GET', url: `/api/photo?${key}=` + id }, res);
  return { status: res.statusCode, h, body };
}

async function call(action, body = {}, token, ip = '1.1.1.1') {
  const req = { method: 'POST', body: { action, ...body }, headers: { 'x-forwarded-for': ip, ...(token ? { authorization: 'Bearer ' + token } : {}) } };
  let status = 200, out;
  const res = { setHeader() {}, status(s) { status = s; return this; }, json(o) { out = o; return this; } };
  await handler(req, res);
  return { status, out };
}
const ok = async (...a) => { const r = await call(...a); assert.strictEqual(r.status, 200, a[0] + ': ' + JSON.stringify(r.out)); return r.out; };
const bad = async (code, ...a) => { const r = await call(...a); assert.strictEqual(r.status, code, a[0] + ' esperava ' + code + ', veio ' + r.status); return r.out; };

(async () => {
  // administrador
  await bad(401, 'admin_data');
  await bad(401, 'admin_login', { pass: 'errada' });
  const { token: A } = await ok('admin_login', { pass: 'admin-secreta' });
  await ok('save_pix', { name: 'Escolinha Gol', code: '00020126PIXTESTE' }, A);

  // alunos
  const s0 = await ok('add_camp', { type: 'sorteio', title: 'Vazio' }, A);
  await bad(400, 'draw', { id: s0.id }, A); // sem alunos
  await ok('del_camp', { id: s0.id }, A);
  const a = await ok('add_student', { name: 'Ana', birth: '2015-12-03', category: 'Sub-9', parent: 'Maria', value: 100, dueDay: 10, start: 0, user: 'maria', pass: 'senha123' }, A);
  const b = await ok('add_student', { name: 'Bruno', category: 'Sub-11', parent: 'Joao', value: 120, dueDay: 5, start: 0, user: 'joao', pass: 'senha456' }, A);
  await bad(409, 'add_student', { name: 'Carlos', user: 'MARIA', pass: 'senha789' }, A);
  await bad(400, 'add_student', { name: 'Carlos', user: 'carlos', pass: '123' }, A);
  assert.strictEqual((await ok('admin_data', {}, A)).students.length, 2, 'aluno com erro de acesso não pode ficar salvo');

  // público não vê dados financeiros
  const pub = await ok('public');
  assert.strictEqual(pub.students.length, 2);
  const txt = JSON.stringify(pub);
  for (const secret of ['fees', 'dueDay', 'value', 'senha123', 'maria', '00020126PIXTESTE']) assert.ok(!txt.includes('"' + secret + '"') && !txt.includes(secret + '"'), 'vazou: ' + secret);

  // pais
  await bad(401, 'login', { user: 'maria', pass: 'errada' });
  await bad(401, 'login', { user: 'naoexiste', pass: 'qualquer' });
  const m = await ok('login', { user: 'Maria', pass: 'senha123' });
  assert.strictEqual(m.student.name, 'Ana');
  assert.strictEqual(m.pix.code, '00020126PIXTESTE');
  const j = await ok('login', { user: 'joao', pass: 'senha456' });
  assert.strictEqual(j.student.name, 'Bruno');
  await bad(401, 'admin_data', {}, m.token); // token de pais não abre a administração
  await bad(401, 'toggle_fee', { id: a.id, key: '2026-01' }, m.token);

  // mensalidades: baixa no admin aparece para os pais
  await ok('toggle_fee', { id: a.id, key: '2026-01' }, A);
  assert.ok((await ok('me', {}, m.token)).student.fees['2026-01'].paid);
  assert.ok(!(await ok('me', {}, j.token)).student.fees['2026-01'], 'baixa de um aluno não pode aparecer em outro');
  await ok('toggle_fee', { id: a.id, key: '2026-01' }, A);
  assert.ok(!(await ok('me', {}, m.token)).student.fees['2026-01'].paid);

  // dados cadastrais: edição não mexe em mensalidades nem no acesso
  await ok('toggle_fee', { id: a.id, key: '2026-02' }, A);
  const ed = { id: a.id, name: 'Ana Souza', birth: '2015-12-04', enrolled: '2026-02-03', category: 'Sub-11', parent: 'Maria Souza', phone: '+55 (11) 98888-7777', value: 150, dueDay: 12, start: 1 };
  await ok('update_student', ed, A);
  const e1 = (await ok('admin_data', {}, A)).students.find((s) => s.id === a.id);
  assert.strictEqual(e1.phone, '11988887777');
  assert.deepStrictEqual([e1.name, e1.birth, e1.enrolled, e1.category, e1.parent, e1.value, e1.dueDay, e1.start, e1.user], ['Ana Souza', '2015-12-04', '2026-02-03', 'Sub-11', 'Maria Souza', 150, 12, 1, 'maria']);
  assert.ok(e1.fees['2026-02'].paid);
  await ok('login', { user: 'maria', pass: 'senha123' });
  await bad(400, 'update_student', { ...ed, phone: '123' }, A);
  await bad(400, 'update_student', { ...ed, name: '' }, A);
  await bad(404, 'update_student', { ...ed, id: 'nada' }, A);
  await bad(401, 'update_student', ed, m.token);
  await bad(401, 'update_student', ed);
  const pubTxt = JSON.stringify(await ok('public'));
  for (const x of ['enrolled', 'phone', '11988887777', 'Maria Souza']) assert.ok(!pubTxt.includes(x), 'vazou: ' + x);

  // foto
  const jpg = '/9j/' + 'A'.repeat(400);
  await bad(401, 'set_photo', { id: a.id, photo: jpg }, m.token);
  await bad(400, 'set_photo', { id: a.id, photo: 'PHN2Zz48L3N2Zz4=' }, A);
  await bad(400, 'set_photo', { id: a.id, photo: '/9j/' + 'A'.repeat(200001) }, A);
  assert.strictEqual((await getPhoto(a.id)).status, 404);
  await ok('set_photo', { id: a.id, photo: jpg }, A);
  const ph = await getPhoto(a.id);
  assert.deepStrictEqual([ph.status, ph.h['Content-Type'], ph.body.toString('base64')], [200, 'image/jpeg', jpg]);
  assert.ok((await ok('public')).students.find((s) => s.id === a.id).photo);
  await ok('update_student', ed, A);
  assert.ok((await ok('public')).students.find((s) => s.id === a.id).photo, 'editar dados não pode perder a foto');
  await ok('set_photo', { id: a.id, photo: '' }, A);
  assert.strictEqual((await getPhoto(a.id)).status, 404);
  assert.ok(!(await ok('public')).students.find((s) => s.id === a.id).photo);
  await ok('set_photo', { id: b.id, photo: jpg }, A);

  // nascimento: visitante recebe só dia e mês
  const pb = await ok('public');
  assert.strictEqual(pb.students.find((s) => s.id === a.id).birth, '0000-12-04');
  assert.ok(!JSON.stringify(pb).includes('2015-12'));

  // lanchonete
  for (const x of ['snack_data', 'save_product', 'add_sale', 'pay_sales', 'unpay_sales', 'del_sales', 'snack_account', 'del_product']) { await bad(401, x, {}, m.token); await bad(401, x); }
  await bad(400, 'save_product', { name: 'Suco', price: 0 }, A);
  const suco = await ok('save_product', { name: 'Suco', price: '5.55' }, A);
  const sale = (sid, qty = 1, date = '2026-12-01') => ok('add_sale', { sid, product: suco.id, qty, date }, A);
  const v1 = await sale(a.id, 3), v2 = await sale(a.id), v3 = await sale(b.id);
  await bad(400, 'add_sale', { sid: a.id, product: suco.id, qty: 1.5, date: '2026-12-01' }, A);
  await bad(400, 'add_sale', { sid: a.id, product: suco.id, qty: 1, date: '2026-13-01' }, A);
  await bad(404, 'add_sale', { sid: 'x', product: suco.id, qty: 1, date: '2026-12-01' }, A);
  await ok('save_product', { id: suco.id, name: 'Suco grande', price: 9 }, A);
  const acc = () => ok('snack_account', { sid: a.id }, A);
  assert.strictEqual((await acc()).open.find((x) => x.id === v1.id).total, 1665, 'preço novo não muda lançamento antigo');
  await bad(409, 'pay_sales', { sid: a.id, ids: [v3.id], date: '2026-12-02' }, A); // item de outro aluno
  await ok('pay_sales', { sid: a.id, ids: [v1.id], date: '2026-12-02' }, A);
  await bad(409, 'pay_sales', { sid: a.id, ids: [v1.id], date: '2026-12-02' }, A);
  let ac = await acc();
  assert.deepStrictEqual([ac.open.map((x) => x.id), ac.paid.map((x) => x.id), ac.paid[0].paidAt], [[v2.id], [v1.id], '2026-12-02']);
  await ok('del_sales', { sid: a.id, ids: [v1.id] }, A); // pago não pode ser excluído
  assert.strictEqual((await acc()).paid.length, 1);
  const mine = await ok('me', {}, m.token); // pais veem só a conta do próprio aluno
  assert.deepStrictEqual([mine.snack.open.map((x) => x.id), mine.snack.paid.map((x) => x.id)], [[v2.id], [v1.id]]);
  assert.deepStrictEqual((await ok('me', {}, j.token)).snack.open.map((x) => x.id), [v3.id]);
  await ok('unpay_sales', { sid: a.id, ids: [v1.id] }, A);
  ac = await acc();
  assert.deepStrictEqual([ac.open.length, ac.paid.length, ac.open.some((x) => x.paidAt)], [2, 0, false]);
  await ok('del_sales', { sid: a.id, ids: [v2.id] }, A);
  await ok('del_product', { id: suco.id }, A);
  assert.strictEqual((await ok('snack_data', {}, A)).open.length, 2);
  assert.ok(!JSON.stringify(await ok('public')).includes('Suco'));

  // interação no mural
  const r1 = await ok('add_post', { title: 'Amistoso', text: 'Sábado', ask: 1 }, A), r2 = await ok('add_post', { title: 'Aviso', text: '' }, A);
  const post = async (i) => (await ok('public')).posts.find((x) => x.id === i);
  for (const x of ['react', 'rsvp', 'cheer']) { await bad(401, x, { post: r1.id, v: 'yes' }); await bad(401, x, { post: r1.id, v: 'yes' }, A); }
  await bad(400, 'react', { post: r1.id, v: 'xx' }, m.token);
  await bad(404, 'react', { post: 'nada', v: 'like' }, m.token);
  await bad(400, 'rsvp', { post: r2.id, v: 'yes' }, m.token);
  await ok('react', { post: r1.id, v: 'like' }, m.token);
  await ok('react', { post: r1.id, v: 'love' }, m.token); // troca, não soma
  await ok('react', { post: r1.id, v: 'love' }, j.token);
  await ok('rsvp', { post: r1.id, v: 'yes' }, m.token);
  await ok('rsvp', { post: r1.id, v: 'no' }, j.token);
  const i1 = await post(r1.id);
  assert.deepStrictEqual([i1.react, i1.going], [{ love: 2 }, { yes: 1, no: 1 }]);
  assert.deepStrictEqual((await ok('admin_data', {}, A)).going[r1.id], { yes: ['Ana Souza'], no: ['Bruno'] });
  assert.ok(!JSON.stringify(i1).includes(a.id), 'público não vê quem respondeu');
  assert.deepStrictEqual([(await ok('me', {}, m.token)).mine.react, (await ok('me', {}, j.token)).mine.going], [{ [r1.id]: 'love' }, { [r1.id]: 'no' }]);
  await ok('react', { post: r1.id, v: '' }, j.token);
  assert.deepStrictEqual((await post(r1.id)).react, { love: 1 });
  const mm = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', month: '2-digit' }).format(new Date());
  await ok('update_student', { ...ed, birth: `2015-${mm}-04` }, A);
  await ok('cheer', { id: a.id, v: 1 }, j.token);
  await ok('cheer', { id: a.id, v: 1 }, j.token);
  assert.deepStrictEqual((await ok('public')).cheers, { [a.id]: 1 });
  await ok('update_student', { ...ed, birth: `2015-${mm === '01' ? '02' : '01'}-04` }, A);
  await bad(400, 'cheer', { id: a.id, v: 1 }, j.token);
  await ok('update_student', ed, A);
  // respostas
  for (const x of ['reply', 'del_reply', 'admin_reply', 'admin_del_reply']) await bad(401, x, { post: r1.id, text: 'oi' });
  await bad(401, 'admin_reply', { post: r1.id, text: 'oi' }, m.token);
  await bad(401, 'reply', { post: r1.id, text: 'oi' }, A);
  await bad(400, 'reply', { post: r1.id, text: '  ' }, m.token);
  await bad(404, 'reply', { post: 'nada', text: 'oi' }, m.token);
  const q1 = await ok('reply', { post: r1.id, text: 'Segredo da Maria' }, m.token);
  await ok('reply', { post: r1.id, text: 'Estaremos lá' }, j.token);
  await ok('admin_reply', { post: r1.id, text: 'Combinado!' }, A);
  const seen = (await ok('me', {}, j.token)).mine.replies[r1.id];
  assert.deepStrictEqual(seen.map((x) => [x.who, x.own, x.club]), [['Responsável de Ana Souza', false, false], ['Responsável de Bruno', true, false], ['Clube da Bola', false, true]]);
  assert.ok(!JSON.stringify(seen).includes(a.id));
  const pv = await ok('public');
  const pr = pv.posts.find((x) => x.id === r1.id).replies;
  assert.deepStrictEqual(pr.map((x) => x.text), ['Segredo da Maria', 'Estaremos lá', 'Combinado!']);
  assert.ok(pr.every((x) => !x.own && !('sid' in x)), 'visitante lê, mas não recebe dados internos');
  await bad(403, 'del_reply', { id: q1.id }, j.token);
  await bad(403, 'del_reply', { id: seen[2].id }, j.token);
  await ok('del_reply', { id: q1.id }, m.token);
  await ok('admin_del_reply', { id: seen[2].id }, A);
  assert.strictEqual((await ok('admin_data', {}, A)).replies[r1.id].length, 1);
  await ok('reply', { post: r2.id, text: 'Some com o aluno' }, j.token);

  await ok('del_post', { id: r1.id }, A);
  assert.ok(!(await ok('admin_data', {}, A)).replies[r1.id], 'apagar recado apaga as respostas');
  assert.deepStrictEqual((await ok('me', {}, m.token)).mine.react, {}, 'apagar recado apaga as interações');
  await ok('react', { post: r2.id, v: 'ball' }, j.token);

  // troca de acesso
  await ok('set_access', { id: a.id, user: 'maria2', pass: 'novasenha' }, A);
  await bad(401, 'login', { user: 'maria', pass: 'senha123' });
  await ok('login', { user: 'maria2', pass: 'novasenha' });

  // recados, campanhas e sorteio
  await ok('add_post', { title: 'Treino cancelado', text: 'Chuva forte' }, A);
  const camp = await ok('add_camp', { type: 'campanha', title: 'Uniformes', goal: 500 }, A);
  await ok('raise', { id: camp.id, raised: 200 }, A);
  const sor = await ok('add_camp', { type: 'sorteio', title: 'Bola', prize: 'Bola oficial' }, A);
  // notícias
  for (const x of ['save_news', 'del_news']) { await bad(401, x, { title: 'x', text: 'y' }); await bad(401, x, { title: 'x', text: 'y' }, m.token); }
  await bad(400, 'save_news', { title: 'x', text: '' }, A);
  await bad(400, 'save_news', { title: 'x', text: 'y', img: 'PHN2Zz4=' }, A);
  const n1 = await ok('save_news', { title: 'Campeões!', text: 'palavra '.repeat(100), img: jpg }, A);
  const n2 = await ok('save_news', { title: 'Curta', text: 'Texto curto' }, A);
  const nl = (await ok('public')).news, nf = (i) => nl.find((x) => x.id === i);
  assert.ok(nf(n1.id).lead.length <= 181 && nf(n1.id).lead.endsWith('…') && nf(n2.id).lead === 'Texto curto' && !('text' in nl[0]));
  assert.ok((await ok('news_item', { id: n1.id })).text.length > 700);
  await ok('save_news', { id: n1.id, title: 'Campeões 2', text: 'novo' }, A);
  const n1b = await ok('news_item', { id: n1.id });
  assert.ok(n1b.title === 'Campeões 2' && n1b.img && n1b.ts === nf(n1.id).ts, 'editar mantém imagem e data');
  assert.strictEqual((await getPhoto(n1.id, 'news')).status, 200);
  await ok('save_news', { id: n1.id, title: 'a', text: 'b', img: '' }, A);
  assert.strictEqual((await getPhoto(n1.id, 'news')).status, 404);
  await ok('del_news', { id: n1.id }, A);
  await bad(404, 'news_item', { id: n1.id });
  await bad(404, 'save_news', { id: n1.id, title: 'a', text: 'b' }, A);

  // imagem da campanha
  const campOf = async (i) => (await ok('public')).campaigns.find((x) => x.id === i);
  await bad(400, 'add_camp', { title: 'x', img: 'PHN2Zz4=' }, A);
  await bad(400, 'add_camp', { title: 'x', img: '/9j/' + 'A'.repeat(450001) }, A);
  await bad(401, 'set_camp_img', { id: camp.id, img: jpg }, m.token);
  const ci = await ok('add_camp', { title: 'Com imagem', img: jpg }, A);
  assert.ok((await campOf(ci.id)).img && !(await campOf(camp.id)).img);
  assert.ok(!JSON.stringify(await ok('public')).includes(jpg));
  assert.strictEqual((await getPhoto(ci.id, 'camp')).status, 200);
  assert.strictEqual((await getPhoto(ci.id)).status, 404);
  await ok('set_camp_img', { id: camp.id, img: jpg }, A);
  await ok('raise', { id: camp.id, raised: 200 }, A);
  assert.ok((await campOf(camp.id)).img, 'atualizar valor não perde a imagem');
  await ok('set_camp_img', { id: camp.id, img: '' }, A);
  assert.strictEqual((await getPhoto(camp.id, 'camp')).status, 404);
  await ok('del_camp', { id: ci.id }, A);
  assert.strictEqual((await getPhoto(ci.id, 'camp')).status, 404);
  const p2 = await ok('public');
  assert.strictEqual(p2.posts.length, 2);
  assert.strictEqual(p2.campaigns.find((c) => c.id === camp.id).raised, 200);
  const w = await ok('draw', { id: sor.id }, A);
  assert.ok(['Ana Souza', 'Bruno'].includes(w.winner));
  await bad(409, 'draw', { id: sor.id }, A);
  assert.strictEqual((await campOf(sor.id)).n, 2, 'todos os alunos concorrem');

  // backup: só administrador, completo, e restaurável em um banco vazio
  await bad(401, 'backup');
  await bad(401, 'backup', {}, j.token);
  await bad(400, 'backup', { img: 'users', ids: ['maria'] }, A);
  const bo = (await ok('snack_data', {}, A)).open.find((x) => x.sid === b.id);
  await ok('pay_sales', { sid: b.id, ids: [bo.id], date: '2026-12-02' }, A);
  await ok('set_camp_img', { id: camp.id, img: jpg }, A);
  const bn = await ok('save_news', { title: 'Backup', text: 'x', img: jpg }, A);
  const bk = await ok('backup', {}, A);
  for (const [k, ids] of Object.entries(bk.images)) if (ids.length) bk.data[k] = (await ok('backup', { img: k, ids }, A)).items;
  const before = JSON.parse(JSON.stringify(bk.data));
  for (const k of ['photos', 'camp_img', 'news_img', 'snack_paid:' + b.id, 'users', 'config']) assert.ok(Object.keys(before[k] || {}).length, 'falta no backup: ' + k);
  {
    const mods = ['../lib/store', '../api/rpc'].map((m) => require.resolve(m)), keep = mods.map((m) => require.cache[m]);
    mods.forEach((m) => delete require.cache[m]);
    const store2 = require('../lib/store').getStore(), rpc2 = require('../api/rpc'), { restore } = require('./restaurar');
    await restore(store2, bk);
    for (const k of Object.keys(before)) assert.deepStrictEqual((await store2.hgetall(k)) || {}, before[k], 'restaurado diferente: ' + k);
    await assert.rejects(restore(store2, bk), /já tem dados/);
    await assert.rejects(restore(store2, { data: {} }), /não é um backup/);
    let st = 200, out;
    await rpc2({ method: 'POST', body: { action: 'login', user: 'joao', pass: 'senha456' }, headers: {} }, { setHeader() {}, status(s) { st = s; return this; }, json(o) { out = o; } });
    assert.strictEqual(st, 200, 'pais entram com a mesma senha depois de restaurar: ' + JSON.stringify(out));
    mods.forEach((m, i) => { require.cache[m] = keep[i]; });
  }

  await ok('unpay_sales', { sid: b.id, ids: [bo.id] }, A);
  await ok('set_camp_img', { id: camp.id, img: '' }, A);
  await ok('del_news', { id: bn.id }, A);

  // remoção
  await ok('del_student', { id: b.id }, A);
  assert.strictEqual((await getPhoto(b.id)).status, 404, 'remover aluno apaga a foto');
  assert.ok(!(await ok('snack_data', {}, A)).open.some((x) => x.sid === b.id), 'remover aluno apaga a conta');
  assert.ok((await ok('public')).posts.every((x) => !Object.keys(x.react).length), 'remover aluno apaga as reações');
  assert.deepStrictEqual((await ok('admin_data', {}, A)).replies, {}, 'remover aluno apaga as respostas');
  await bad(401, 'react', { post: r2.id, v: 'like' }, j.token);
  await bad(401, 'login', { user: 'joao', pass: 'senha456' });
  assert.strictEqual((await campOf(sor.id)).n, 2, 'total do sorteio realizado não muda');

  // limite de tentativas
  for (let i = 0; i < 15; i++) await call('login', { user: 'x', pass: 'y' }, null, '9.9.9.9');
  await bad(429, 'login', { user: 'x', pass: 'y' }, null, '9.9.9.9');

  console.log('OK - todos os testes passaram');
})().catch((e) => { console.error('FALHOU:', e.message); process.exit(1); });
