# Supabase da RM Imports

## Credenciais e administração

Use um projeto isolado para homologação, dados fictícios e credenciais de teste de pagamento. Copie `.env.example` para `.env` apenas no ambiente local. Na hospedagem, configure os valores por ambiente.

- O navegador usa `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`. A segurança depende das políticas de acesso por linha (RLS) e das permissões do banco.
- Guarde `SUPABASE_SERVICE_ROLE_KEY`, `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET` e `CRON_SECRET` somente no servidor. Nunca use o prefixo `VITE_` nesses segredos.
- Habilite o login por e-mail e crie a conta administrativa pelo Supabase Auth. Um operador autorizado deve definir `app_metadata.role` como `admin` pela administração do Auth, preservando os demais metadados. Faça novo login em `/admin` após a alteração. Uma conta comum não recebe esse acesso.

## Implantação do banco

**O arquivo `supabase-setup.sql` é histórico.** Contém passos comentados e políticas antigas que concedem acesso excessivo. Os arquivos em [supabase/migrations](supabase/migrations) também incluem correções de dados específicas de produção. Não execute o diretório inteiro em ordem alfabética. Para um projeto novo, use uma cópia revisada do esquema atual, sem dados pessoais nem segredos, incluindo funções, gatilhos, permissões e políticas.

1. Identifique o projeto de destino, confirme o backup e teste a restauração em homologação. Compare o esquema e o histórico de implantação com os arquivos do repositório. Aplique somente alterações pendentes.
2. Verifique as dependências de segurança e estoque. A sequência histórica relevante inclui `add_cupom_security.sql`, `security_hardening.sql`, `fix_security_linter_findings.sql`, `fix_stock_consistency.sql` e `fix_stock_function_permissions.sql`. Preserve as versões posteriores das funções de reposição e transição e das views de preços. Reexecutar versões antigas pode restaurar permissões removidas.
3. Antes do checkout sem CPF obrigatório, confirme que `add_private_payment_buyers.sql` foi aplicado e execute [optional_payment_buyer_cpf.sql](supabase/migrations/optional_payment_buyer_cpf.sql) se a coluna ainda exigir valor. A tabela continua privada.
4. Com a rotina de cancelamento pausada, aplique [guard_order_expiration_and_stock.sql](supabase/migrations/guard_order_expiration_and_stock.sql) em uma única execução. Requer em `pedidos` as colunas de reserva, devolução, reposição e pagamento e as funções `finalize_order_admin` e `finalizar_uso_cupom`. A migração não corrige saldos históricos.
5. Aplique [restrict_stock_cost.sql](supabase/migrations/restrict_stock_cost.sql) com o proprietário da tabela de estoque depois das migrações de segurança. Mantenha `rm_stock_private` fora dos schemas expostos pela API. A vitrine continua lendo `estoque_publico` e o painel mantém o acesso administrativo à tabela.
6. Confira as permissões abaixo e valide os cenários de homologação. Em produção, repita os passos validados, publique a API e a loja e só então reative a rotina. Se houver falha, mantenha a rotina pausada, confira o resultado da transação e restaure a versão revisada das funções antes de retomar.

## Conferência de acesso

As consultas abaixo são somente de leitura. Na primeira, espere sete linhas com função existente, `anon` e `authenticated` falsos e `service_role` verdadeiro.

```sql
WITH funcoes(assinatura) AS (
  VALUES ('public.expire_pending_order(text)'),
         ('public.finalize_order_admin(text,text)'),
         ('public.reserve_order_stock(text)'),
         ('public.restore_order_stock_once(text)'),
         ('public.finalizar_uso_cupom(text,text)'),
         ('public.reservar_cupom(text,text,text,numeric)'),
         ('public.consume_api_rate_limit(text,integer,integer)')
)
SELECT assinatura,
       has_function_privilege('anon', to_regprocedure(assinatura), 'EXECUTE') AS anon,
       has_function_privilege('authenticated', to_regprocedure(assinatura), 'EXECUTE') AS authenticated,
       has_function_privilege('service_role', to_regprocedure(assinatura), 'EXECUTE') AS service_role
FROM funcoes;

SELECT c.relname, c.relrowsecurity AS rls, p.policyname, p.roles, p.cmd, p.qual, p.with_check
FROM pg_class c
LEFT JOIN pg_policies p ON p.tablename = c.relname AND p.schemaname = 'public'
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relname IN ('pedidos', 'pedido_payment_buyers', 'estoque_pronta_entrega',
                    'loja_config', 'produtos', 'api_rate_limits')
ORDER BY c.relname, p.policyname;

SELECT tgname, tgenabled FROM pg_trigger
WHERE tgrelid = 'public.pedidos'::regclass AND tgname = 'guard_sale_replenishment';

SELECT is_nullable FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'pedido_payment_buyers' AND column_name = 'cpf';

SELECT has_table_privilege('anon', 'public.estoque_publico', 'SELECT') AS vitrine,
       has_column_privilege('anon', 'public.estoque_pronta_entrega', 'custo', 'SELECT') AS custo_anon,
       to_regprocedure('rm_stock_private.available_items()') AS estoque_disponivel;
```

Confira se as seis tabelas têm RLS ativo, se o gatilho está habilitado (`O`) e se a consulta de CPF retorna `YES`. Uma função ausente ou valor nulo na primeira consulta indica uma dependência pendente. Revise todas as políticas permissivas, inclusive as herdadas de instalações anteriores.

## Testes em homologação

- Com visitante e conta comum, confirme a leitura do catálogo e das views `loja_config_publico` e `estoque_publico`. Nenhum desses perfis deve conseguir ler pedidos diretamente, consultar dados privados de pagamento, editar produtos ou chamar as funções acima. Verifique também que o administrador consegue operar uma venda direta e receber uma reposição legítima.
- **Confira a coluna de custo.** Na última consulta, espere `vitrine` verdadeiro, `custo_anon` falso e a função presente. Em homologação, use uma peça com saldo positivo e custo preenchido. A vitrine deve mostrar o saldo sem o custo para todos. A leitura direta da tabela deve falhar para visitantes, retornar zero linhas para uma conta comum e mostrar o custo correto no painel administrativo. Verifique também se peças com saldo zero somem da vitrine e continuam disponíveis para gestão.
- Simule uma aprovação simultânea à expiração. Se a aprovação já foi gravada, `expire_pending_order` deve retornar `false` e preservar pagamento e estoque. Se o Mercado Pago estiver indisponível ou ainda processando, a API deve adiar o cancelamento. Monitore `deferred` e investigue casos persistentes.
- Em pedido misto vencido há mais de 24 horas, sem pagamento e com cupom reservado, execute o cancelamento duas vezes. Confirme uma única devolução das peças reservadas, nenhuma entrada das peças sob encomenda e uma única liberação do cupom. A tentativa de receber esse pedido como reposição deve falhar sem alterar o saldo.
- A rotina em `/api/check-admin?action=cancel` exige `Authorization: Bearer <CRON_SECRET>` e usa o agendamento de `vercel.json`. O prazo de pagamento é de 24 horas desde a criação do pedido. A liberação automática depende da execução seguinte da rotina e da consulta ao provedor.
