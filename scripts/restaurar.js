'use strict';
// Grava um arquivo de backup em um banco Upstash Redis VAZIO.
// Uso: KV_REST_API_URL=... KV_REST_API_TOKEN=... node scripts/restaurar.js clubedabola-backup-AAAA-MM-DD.json
const NAMES = /^(students|users|posts|campaigns|entries|config|news|inter|replies|snack_products|snack_open|snack_paid:[a-f0-9]+|photos|camp_img|news_img)$/;

async function restore(redis, b) {
  if (!b || b.app !== 'clubedabola' || b.version !== 1 || !b.data) throw new Error('Este arquivo não é um backup do Clube da Bola.');
  const keys = Object.keys(b.data);
  const odd = keys.find((k) => !NAMES.test(k));
  if (odd) throw new Error('Parte desconhecida no backup: ' + odd);
  for (const k of keys) if (await redis.hgetall(k)) throw new Error('O banco de destino já tem dados (' + k + '). Nada foi gravado.');
  let n = 0;
  for (const k of keys) {
    const step = /^(photos|camp_img|news_img)$/.test(k) ? 4 : 100;
    const rows = Object.entries(b.data[k]);
    for (let i = 0; i < rows.length; i += step) { await redis.hset(k, Object.fromEntries(rows.slice(i, i + step))); n += Math.min(step, rows.length - i); }
  }
  return n;
}
module.exports = { restore };

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('Informe o arquivo de backup.'); process.exit(1); }
  restore(require('../lib/store').getStore(), JSON.parse(require('fs').readFileSync(file, 'utf8')))
    .then((n) => console.log('Backup restaurado: ' + n + ' registros.'))
    .catch((e) => { console.error(e.message); process.exit(1); });
}
