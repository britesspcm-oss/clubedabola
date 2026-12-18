'use strict';
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);

function secret() {
  let s = process.env.SESSION_SECRET;
  if (!s) { // sem SESSION_SECRET: deriva um segredo do token do banco, que também é secreto e só existe no servidor
    const t = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
    if (t && t.length >= 16) s = crypto.createHmac('sha256', t).update('clubedabola-sessao').digest('hex');
  }
  if (!s || s.length < 16) {
    const e = new Error('SESSION_SECRET não configurado (mínimo 16 caracteres).');
    e.status = 500;
    throw e;
  }
  return s;
}

function sign(payload, ttlSeconds) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + ttlSeconds * 1000 })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  return body + '.' + sig;
}

function verify(token) {
  if (typeof token !== 'string' || token.indexOf('.') < 1) return null;
  const [body, sig] = token.split('.');
  const good = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  const a = Buffer.from(sig || '');
  const b = Buffer.from(good);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return p.exp > Date.now() ? p : null;
  } catch {
    return null;
  }
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

async function hashPassword(password, saltHex) {
  const salt = saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
  const key = await scrypt(String(password), salt, 32);
  return { salt: salt.toString('hex'), hash: key.toString('hex') };
}

async function checkPassword(password, salt, hash) {
  const { hash: h } = await hashPassword(password, salt);
  return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(hash, 'hex'));
}

module.exports = { sign, verify, safeEqual, hashPassword, checkPassword };
