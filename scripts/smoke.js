'use strict';
// Teste de fumaça da API com armazenamento em memória. Uso: npm test
process.env.USE_MEMORY_STORE = '1';
process.env.ADMIN_PASSWORD = 'admin-secreta';
process.env.SESSION_SECRET = 'segredo-de-teste-com-mais-de-16-caracteres';

const assert = require('assert');
const handler = require('../api/rpc');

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

  // troca de acesso
  await ok('set_access', { id: a.id, user: 'maria2', pass: 'novasenha' }, A);
  await bad(401, 'login', { user: 'maria', pass: 'senha123' });
  await ok('login', { user: 'maria2', pass: 'novasenha' });

  // recados, campanhas e sorteio
  await ok('add_post', { title: 'Treino cancelado', text: 'Chuva forte' }, A);
  const camp = await ok('add_camp', { type: 'campanha', title: 'Uniformes', goal: 500 }, A);
  await ok('raise', { id: camp.id, raised: 200 }, A);
  const sor = await ok('add_camp', { type: 'sorteio', title: 'Bola', prize: 'Bola oficial' }, A);
  await bad(400, 'draw', { id: sor.id }, A);
  await bad(401, 'join', { camp: sor.id });
  await ok('join', { camp: sor.id }, m.token);
  await ok('join', { camp: sor.id }, j.token);
  await ok('join', { camp: sor.id }, j.token); // repetir não duplica
  const p2 = await ok('public');
  assert.strictEqual(p2.counts[sor.id], 2);
  assert.strictEqual(p2.posts.length, 1);
  assert.strictEqual(p2.campaigns.find((c) => c.id === camp.id).raised, 200);
  const w = await ok('draw', { id: sor.id }, A);
  assert.ok(['Ana', 'Bruno'].includes(w.winner));
  await bad(409, 'draw', { id: sor.id }, A);
  await bad(409, 'join', { camp: sor.id }, m.token);

  // remoção
  await ok('del_student', { id: b.id }, A);
  await bad(401, 'login', { user: 'joao', pass: 'senha456' });
  assert.strictEqual((await ok('public')).counts[sor.id], 1);

  // limite de tentativas
  for (let i = 0; i < 15; i++) await call('login', { user: 'x', pass: 'y' }, null, '9.9.9.9');
  await bad(429, 'login', { user: 'x', pass: 'y' }, null, '9.9.9.9');

  console.log('OK - todos os testes passaram');
})().catch((e) => { console.error('FALHOU:', e.message); process.exit(1); });
