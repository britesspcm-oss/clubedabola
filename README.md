# Escolinha de Futebol — projeto para a Vercel

App de gestão de escolinha: área dos pais (login, PIX copia e cola, mensalidades pagas e a vencer), mural de recados, campanhas e sorteios, mural dos alunos, aniversariantes do mês e administração com painel financeiro, planilha por mês e exportação em CSV.

## Estrutura

```
public/        tela do app (index.html, app.js, style.css)
api/rpc.js     API (Vercel Function)
lib/           banco (Upstash Redis) e autenticação
scripts/       teste automático (npm test)
```

## Publicar na Vercel

1. **Suba a pasta para um repositório no GitHub** (ou use `npx vercel` dentro da pasta).
2. Na Vercel: **Add New → Project**, escolha o repositório e importe. Em *Framework Preset* deixe **Other**. Não precisa de comando de build.
3. **Crie o banco:** no projeto, aba **Storage** (ou Marketplace), adicione **Upstash Redis** e conecte ao projeto. A Vercel cadastra as variáveis `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` (ou `KV_REST_API_URL`/`KV_REST_API_TOKEN`); o app aceita os dois nomes. O nome exato dos menus pode mudar.
4. Em **Settings → Environment Variables**, cadastre:
   - `ADMIN_PASSWORD`: senha para entrar na aba Administração.
   - `SESSION_SECRET`: texto longo e aleatório (ex.: `openssl rand -hex 32`). Se faltar, o app gera um a partir do token do banco.
5. Faça um **Redeploy** para as variáveis valerem. Abra o endereço do projeto e entre em **Administração**.

## Primeiros passos no app

1. Administração → cole o **código PIX** e salve.
2. Cadastre os alunos, com usuário e senha dos pais (senha com no mínimo 6 caracteres).
3. Envie o link do site e o usuário/senha a cada responsável.

## Backup

Administração → **Backup** → *Baixar backup* gera um arquivo com todo o banco. **Não coloque esse arquivo no GitHub**: ele tem dados pessoais.
Para gravar o backup em um banco novo e vazio, use `scripts/restaurar.js` (instruções no próprio arquivo).

## Observações

- **Senhas dos pais** ficam guardadas com hash (scrypt): nem você consegue ler depois de salvas. Se alguém esquecer, defina outra em *Salvar acesso*.
- Cada usuário abre **um aluno**. Dois filhos = dois usuários.
- Visitantes sem login veem só recados, alunos, aniversariantes e campanhas. Valores, mensalidades e PIX só aparecem após o login.
- Há limite de tentativas de login por endereço (10 a 15 a cada 10 minutos).
- Os dados do app antigo (dentro do Claude) **não são migrados**: cadastre os alunos de novo.
- Teste local sem banco: `USE_MEMORY_STORE=1 npm test` roda o teste da API; os dados somem ao reiniciar. Com `vercel dev` e as variáveis do `.env.example` você abre o app completo.
