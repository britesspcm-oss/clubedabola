'use strict';
/* Notícias: lista e matéria no Início; cadastro na Administração. Usa as funções de app.js. */
let NV = null;        // matéria aberta
let NALL = false;     // mostrar todas no Início
let NE = '';          // notícia em edição
let NIMG;             // undefined = não mexeu, '' = tirou, base64 = nova imagem
function resetNews() { NE = ''; NIMG = undefined; }

const newsImg = (x, cls) => `<img class="${cls}" src="/api/photo?news=${esc(x.id)}&v=${+x.img}" alt="" loading="lazy">`;
const newsDate = (x) => new Date(x.ts).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
// Só endereços http(s) viram link; o resto do texto continua escapado
const richText = (t) => String(t).split(/(https?:\/\/[^\s<>"]+)/g).map((p, i) => (i % 2 ? `<a href="${esc(p)}" target="_blank" rel="noopener noreferrer">${esc(p)}</a>` : esc(p))).join('');

/* ---------- Início ---------- */
function homeNews() {
  const L = PUB.news || [];
  if (!L.length) return '';
  const show = NALL ? L : L.slice(0, 3);
  return `<h2>📰 Notícias</h2>${show.map((x) => `<button class="card news" data-nw="open" data-id="${x.id}">${x.img ? newsImg(x, 'nthumb') : ''}<span class="ntext"><b>${esc(x.title)}</b><span class="mu">${newsDate(x)}</span><span class="nlead">${esc(x.lead)}</span><span class="nmore">Ler matéria</span></span></button>`).join('')}${show.length < L.length ? `<div style="margin:0 0 14px"><button class="btn g" data-nw="all">Ver todas as notícias (${L.length})</button></div>` : ''}`;
}
function newsArticle() {
  return `<div style="margin-bottom:10px"><button class="btn s g" data-nw="back">← Voltar</button></div><article class="card">${NV.img ? newsImg(NV, 'cimg') : ''}<h2 style="font-size:1.35rem;margin-bottom:4px">${esc(NV.title)}</h2><div class="mu" style="margin-bottom:12px">${newsDate(NV)}</div><div class="nbody">${richText(NV.text)}</div></article>`;
}

/* ---------- Administração ---------- */
function admNews() {
  const L = ADM.news || [], x = L.find((n) => n.id === NE);
  const pic = NIMG ? `<img class="cimg" src="data:image/jpeg;base64,${NIMG}" alt="Imagem escolhida">` : NIMG === undefined && x && x.img ? newsImg(x, 'cimg') : '';
  return `<div class="card"><h2>${x ? 'Editar notícia' : 'Nova notícia'}</h2>${fld('Título', `<input id="nt" maxlength="160" value="${esc(x ? x.title : '')}">`)}${fld('Texto', `<textarea id="nx" rows="9" maxlength="15000">${esc(x ? x.text : '')}</textarea>`)}
<input type="file" accept="image/*" data-nfile="1" hidden>${pic}<div class="acts wrap" style="margin:4px 0 12px"><button class="btn g" data-nw="pick">${pic ? 'Trocar imagem' : 'Escolher imagem'}</button>${pic ? '<button class="btn d" data-nw="noimg">Tirar imagem</button>' : ''}</div>
<div class="acts wrap"><button class="btn" data-nw="save">${x ? 'Salvar alterações' : 'Publicar notícia'}</button>${x ? '<button class="btn g" data-nw="cancel">Cancelar</button>' : ''}</div></div>
<h2>Notícias publicadas</h2>${L.map((n) => `<div class="card"><div class="head" style="margin:0"><span><b>${esc(n.title)}</b><br><span class="mu">${newsDate(n)}${n.img ? ' · com imagem' : ''}</span></span><span class="acts"><button class="btn s g" data-nw="edit" data-id="${n.id}">Editar</button><button class="btn s d" data-del="news|${n.id}">${arm === 'news|' + n.id ? 'Confirmar?' : 'Apagar'}</button></span></div></div>`).join('') || '<div class="empty">Nenhuma notícia publicada.</div>'}`;
}

/* ---------- cliques ---------- */
const toContent = () => { const h = document.querySelector('header'); window.scrollTo(0, h ? h.offsetHeight : 0); };
function newsClick(d) {
  const a = d.nw;
  arm = '';
  if (a === 'all') { NALL = true; render(); }
  if (a === 'open') run(api('news_item', { id: d.id })).then((x) => { if (x) { NV = x; render(); toContent(); } else loadPublic(); });
  if (a === 'back') { NV = null; render(); toContent(); }
  if (a === 'pick') document.querySelector('[data-nfile]').click();
  if (a === 'noimg') { NIMG = ''; render(); }
  if (a === 'edit') { NE = d.id; NIMG = undefined; render(); toContent(); }
  if (a === 'cancel') { resetNews(); render(); }
  if (a === 'save') {
    if (busy) return;
    busy = true;
    const at = NE;
    afterAdmin(api('save_news', { id: NE, title: val('nt'), text: val('nx'), img: NIMG }, atok), NE ? 'Notícia salva!' : 'Notícia publicada!')
      .then((r) => { if (r && NE === at) { clear('nt', 'nx'); resetNews(); render(); toContent(); } }).finally(() => { busy = false; });
  }
}
function newsFile(input) {
  const file = input.files[0];
  input.value = '';
  if (file) run(shrinkImage(file)).then((img) => { if (img) { NIMG = img; render(); } });
}
