'use strict';
// Entrega a foto de um aluno (?id=<aluno>) ou a imagem de uma campanha (?camp=<campanha>) ou notícia (?news=<notícia>); o &v=<versão> só evita cópia antiga
const { getStore } = require('../lib/store');

module.exports = async function handler(req, res) {
  const end = (status) => { res.statusCode = status; res.setHeader('Cache-Control', 'no-store'); res.end(); };
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return end(405);
    const q = new URL(req.url, 'http://local').searchParams, camp = q.get('camp'), news = q.get('news');
    const sid = camp || news || q.get('id') || '';
    if (!/^[0-9a-f]{12}$/.test(sid)) return end(404);
    const b64 = await getStore().hget(camp ? 'camp_img' : news ? 'news_img' : 'photos', sid);
    if (typeof b64 !== 'string') return end(404);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=3600'); // trocar a foto muda o "v" do endereço
    res.setHeader('X-Robots-Tag', 'noindex, noimageindex');
    res.end(Buffer.from(b64, 'base64'));
  } catch (e) {
    console.error(e);
    end(500);
  }
};
