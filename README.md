# RM Imports

Loja em React e TypeScript, com Vite, APIs da Vercel, Supabase e Mercado Pago.

## Desenvolvimento

Use Node.js 22 e as dependências do projeto. Consulte `.env.example` para os nomes das variáveis. Não versionar credenciais.

- Para abrir a vitrine, configure `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` e execute `npm run dev`. A leitura da vitrine usa diretamente o projeto indicado. Para testar o painel ou alterar dados, use um banco de homologação.
- O login do painel funciona com a URL e a chave pública da vitrine. A verificação consulta a conta no Supabase Auth. Alterações feitas diretamente pelo painel atingem o banco configurado, inclusive em localhost.
- Para habilitar as APIs locais com credenciais de serviço, crie `.env.development.local` com a URL e a chave pública do banco de teste e `DEV_SUPABASE_SERVICE_ROLE_KEY` do mesmo banco. Separe as configurações da produção, inclusive as de `.env` e `.env.local`. Se a URL ou a credencial de serviço coincidir com a produção, essas APIs ficam desabilitadas. O Vite não encaminha requisições de compra para o site publicado.
- Para testar pagamentos, use `VITE_MP_PUBLIC_KEY` de teste, `DEV_MP_ACCESS_TOKEN` com prefixo `TEST-` e `DEV_MP_WEBHOOK_SECRET`. Configure `DEV_APP_URL` se a origem for diferente de `http://localhost:5173`. A rotina de cancelamento usa `DEV_CRON_SECRET`. O ambiente local não grava no R2 de produção.

## Verificação

```sh
npm test
node --test scripts/lib/yupoo-nba.test.mjs
npm run lint
npm run build
```

A prévia estática em `npm run preview` testa o conteúdo de `dist`. As funções de compartilhamento e o sitemap dinâmico dependem das regras de `vercel.json`. Na prévia da Vercel, confira `/sitemap.xml` e os metadados do HTML inicial de dois produtos diferentes, incluindo foto, título e URL canônica. A função lê `dist/index.html` e usa somente a chave pública para consultar o catálogo.

## Implantação

Consulte [SUPABASE.md](SUPABASE.md) para a sequência de migrações, permissões e testes de estoque, pagamento e cancelamento. Valide primeiro em homologação com dados fictícios e o ambiente de teste do Mercado Pago.
