'use strict';
/* Backup: baixa uma cópia completa do banco (dados e imagens) em um arquivo */
let BKM = '', BKE = false; // andamento ou resultado; BKE = erro
function admBackup() {
  return `<div class="card"><h2>💾 Backup do banco de dados</h2><p>Baixa um arquivo com tudo o que está no site: alunos, fotos, mensalidades, recados, respostas, campanhas, notícias, BAR, PIX e acessos dos pais.</p>
<button class="btn" data-backup="1" ${busy ? 'disabled' : ''}>⬇ Baixar backup</button>${BKM ? `<p class="${BKE ? 'er' : ''}" role="status"><b>${esc(BKM)}</b></p>` : ''}
<p class="mu">O arquivo tem dados pessoais dos alunos. Guarde em local seguro e não envie em grupos. As senhas dos pais vão codificadas.</p></div>`;
}
async function backupDown() {
  if (busy) return;
  busy = true; BKE = false; BKM = 'Preparando o backup…'; render();
  try {
    const b = await api('backup', {}, atok);
    const jobs = Object.entries(b.images).flatMap(([k, ids]) => { const out = []; for (let i = 0; i < ids.length; i += 4) out.push([k, ids.slice(i, i + 4)]); return out; });
    const want = Object.values(b.images).flat().length;
    let got = 0;
    for (const [k, ids] of jobs) {
      const r = await api('backup', { img: k, ids }, atok);
      b.data[k] = Object.assign(b.data[k] || {}, r.items);
      got += Object.keys(r.items).length;
      BKM = `Copiando imagens: ${got} de ${want}…`; render();
    }
    const d = new Date(), kids = Object.keys(b.data.students).length;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(b)], { type: 'application/json' }));
    a.download = `clubedabola-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}h${pad(d.getMinutes())}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    BKM = `Backup baixado: ${kids} ${kids === 1 ? 'aluno' : 'alunos'} e ${got} ${got === 1 ? 'imagem' : 'imagens'}.` + (got < want ? ` Atenção: ${want - got} não puderam ser copiadas.` : '');
    BKE = got < want;
  } catch (e) {
    BKE = true; BKM = 'O backup não foi concluído. ' + (e.message || 'Tente de novo.');
    if (e.status === 401) { logoutAdmin(); toast('Sessão expirada. Entre novamente.'); }
  }
  busy = false; render();
}
