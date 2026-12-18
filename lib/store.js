'use strict';
// Camada de armazenamento: Upstash Redis na Vercel; memória só para teste local (USE_MEMORY_STORE=1).

let client, Lib;

function memoryStore() {
  const data = new Map();
  const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const hash = (k) => {
    if (!data.has(k)) data.set(k, {});
    return data.get(k);
  };
  return {
    async hgetall(k) {
      const h = data.get(k);
      return h && Object.keys(h).length ? clone(h) : null;
    },
    async hget(k, f) {
      const h = data.get(k);
      return h && f in h ? clone(h[f]) : null;
    },
    async hset(k, obj) {
      const h = hash(k);
      for (const f of Object.keys(obj)) h[f] = clone(obj[f]);
      return Object.keys(obj).length;
    },
    async hdel(k, ...fields) {
      const h = data.get(k) || {};
      let n = 0;
      for (const f of fields) if (f in h) { delete h[f]; n++; }
      return n;
    },
    async incr(k) {
      const n = (Number(data.get(k)) || 0) + 1;
      data.set(k, n);
      return n;
    },
    async expire() { return 1; },
  };
}

function getStore() {
  if (client) return client;
  if (process.env.USE_MEMORY_STORE === '1') {
    client = memoryStore();
    return client;
  }
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) {
    const e = new Error('Banco de dados não configurado (Upstash Redis).');
    e.status = 500;
    throw e;
  }
  const Redis = Lib || require('@upstash/redis').Redis;
  client = new Redis({ url, token });
  return client;
}

// No Netlify, o pacote do banco precisa ser importado na própria função para entrar na publicação
const useRedis = (R) => { Lib = R; };

module.exports = { getStore, useRedis };
