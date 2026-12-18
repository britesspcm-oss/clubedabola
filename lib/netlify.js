'use strict';
// Adaptador: usa as mesmas funções da pasta api/ (formato Vercel) no Netlify.
module.exports = (handler) => async (request, context) => {
  const url = new URL(request.url);
  const headers = Object.fromEntries(request.headers);
  // endereço real do visitante, informado pelo Netlify (usado no limite de tentativas de login)
  headers['x-forwarded-for'] = (context && context.ip) || headers['x-nf-client-connection-ip'] || 'x';
  const req = { method: request.method, url: url.pathname + url.search, headers, query: Object.fromEntries(url.searchParams) };
  if (request.method !== 'GET' && request.method !== 'HEAD') req.body = await request.text();
  const out = new Headers();
  let body = null;
  const res = {
    statusCode: 200,
    setHeader(k, v) { out.set(k, String(v)); },
    status(s) { res.statusCode = s; return res; },
    json(o) { out.set('content-type', 'application/json; charset=utf-8'); body = JSON.stringify(o); return res; },
    end(b) { body = b === undefined ? null : b; },
  };
  await handler(req, res);
  return new Response(body, { status: res.statusCode, headers: out });
};
