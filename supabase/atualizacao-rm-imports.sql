-- RM Imports | Atualização de pedidos, estoque e CPF opcional | 25/12/2026
-- Execute o arquivo inteiro, como postgres, no SQL Editor do projeto da loja.
-- Primeiro valide em homologação. Confirme o backup e pause o cancelamento
-- automático na Vercel até publicar a nova API. Não exponha rm_stock_private.
-- Não executa cancelamentos, não recalcula saldos antigos e não altera sessões.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $preparacao$
DECLARE
  assinatura text;
  relacao text;
BEGIN
  FOREACH relacao IN ARRAY ARRAY[
    'public.pedidos', 'public.produtos', 'public.estoque_pronta_entrega',
    'public.estoque_publico'
  ] LOOP
    IF to_regclass(relacao) IS NULL THEN
      RAISE EXCEPTION 'Antes de atualizar, confira a instalação da loja. Relação ausente: %', relacao;
    END IF;
  END LOOP;

  FOREACH assinatura IN ARRAY ARRAY[
    'public.is_admin()', 'public.finalizar_uso_cupom(text,text)',
    'public.reserve_order_stock(text)', 'public.restore_order_stock_once(text)',
    'public.finalize_order_admin(text,text)'
  ] LOOP
    IF to_regprocedure(assinatura) IS NULL THEN
      RAISE EXCEPTION 'Falta uma função anterior: %. Confira as dependências em SUPABASE.md.', assinatura;
    END IF;
  END LOOP;

  -- Valida os nomes das colunas sem consultar o conteúdo dos pedidos.
  PERFORM p.id, p.status, p.itens, p.reposicao, p.stock_reserved_at,
          p.stock_restored_at, p.mp_payment_id, p.cupom_id, p.created_at
    FROM public.pedidos p WHERE false;
  PERFORM e.id, e.produto_id, e.tamanho, e.quantidade, e.personalizado, e.feminino,
          e.nome_personalizado, e.numero_personalizado, e.custo, e.created_at
    FROM public.estoque_pronta_entrega e WHERE false;
  IF has_function_privilege('authenticated', 'public.finalize_order_admin(text,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.finalize_order_admin(text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Confira a migração anterior fix_stock_function_permissions.sql antes de continuar.';
  END IF;
END;
$preparacao$;

-- 1. Dados privados do checkout. Cria a tabela somente se ainda não existir.
-- Payment identity is never included in public order/address responses.
CREATE TABLE IF NOT EXISTS public.pedido_payment_buyers (
  pedido_id text PRIMARY KEY REFERENCES public.pedidos(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  cpf text NOT NULL CHECK (cpf ~ '^[0-9]{11}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.pedido_payment_buyers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pedido_payment_buyers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pedido_payment_buyers TO service_role;

-- No browser policies: the backend uses its service-role credential.

DO $cpf$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'pedido_payment_buyers'
      AND column_name = 'cpf' AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.pedido_payment_buyers ALTER COLUMN cpf DROP NOT NULL;
  END IF;
END;
$cpf$;

-- 2. Cancelamento de pendências e devolução somente de unidades reservadas.
-- Existing admin clients can still request replenishment for a sale. Reject
-- that transition so all stock writes in the RPC roll back together.
CREATE OR REPLACE FUNCTION public.guard_sale_replenishment()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.itens::jsonb @> '[{"prontaEntrega":true}]'::jsonb THEN
    RAISE EXCEPTION 'Reserved stock cannot be received as replenishment';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_sale_replenishment ON public.pedidos;
CREATE TRIGGER guard_sale_replenishment
BEFORE UPDATE OF reposicao ON public.pedidos
FOR EACH ROW WHEN (OLD.reposicao IS NOT TRUE AND NEW.reposicao IS TRUE)
EXECUTE FUNCTION public.guard_sale_replenishment();

CREATE OR REPLACE FUNCTION public.restore_order_stock_once(p_order_id text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  order_row public.pedidos%ROWTYPE;
  item jsonb;
  v_product_id uuid;
  v_existing_id uuid;
  is_personalized boolean;
  personalized_name text;
  personalized_number text;
  is_feminine boolean;
BEGIN
  SELECT * INTO order_row
  FROM public.pedidos
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND OR order_row.stock_reserved_at IS NULL OR order_row.stock_restored_at IS NOT NULL OR
     order_row.status NOT IN ('cancelado', 'reembolsado') OR COALESCE(order_row.reposicao, false) THEN
    RETURN false;
  END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(order_row.itens::jsonb)
  LOOP
    -- Same eligibility as reserve_order_stock. Direct sales also mark every line.
    IF NOT COALESCE((item ->> 'prontaEntrega')::boolean, false) THEN CONTINUE; END IF;
    v_product_id := NULL;
    IF NULLIF(item ->> 'productId', '') IS NOT NULL THEN
      BEGIN
        v_product_id := (item ->> 'productId')::uuid;
      EXCEPTION WHEN invalid_text_representation THEN
        v_product_id := NULL;
      END;
    END IF;
    IF v_product_id IS NULL THEN
      SELECT id INTO v_product_id FROM public.produtos WHERE nome = item ->> 'nome' LIMIT 1;
    END IF;
    IF v_product_id IS NULL THEN
      CONTINUE;
    END IF;

    is_personalized := COALESCE((item ->> 'personalizado')::boolean, false);
    personalized_name := CASE WHEN is_personalized THEN NULLIF(item ->> 'nomePersonalizado', '') ELSE NULL END;
    personalized_number := CASE WHEN is_personalized THEN NULLIF(item ->> 'numeroPersonalizado', '') ELSE NULL END;
    is_feminine := COALESCE((item ->> 'feminino')::boolean, false);

    v_existing_id := NULL;
    SELECT id INTO v_existing_id
    FROM public.estoque_pronta_entrega
    WHERE produto_id = v_product_id
      AND tamanho = item ->> 'tamanho'
      AND personalizado = is_personalized
      AND feminino = is_feminine
      AND nome_personalizado IS NOT DISTINCT FROM personalized_name
      AND numero_personalizado IS NOT DISTINCT FROM personalized_number
    FOR UPDATE;

    IF v_existing_id IS NULL THEN
      INSERT INTO public.estoque_pronta_entrega (
        produto_id, tamanho, quantidade, personalizado,
        nome_personalizado, numero_personalizado, feminino
      ) VALUES (
        v_product_id, item ->> 'tamanho', 1, is_personalized,
        personalized_name, personalized_number, is_feminine
      );
    ELSE
      UPDATE public.estoque_pronta_entrega SET quantidade = quantidade + 1 WHERE id = v_existing_id;
    END IF;
  END LOOP;

  UPDATE public.pedidos SET stock_restored_at = clock_timestamp() WHERE id = p_order_id;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.restore_order_stock_once(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_order_stock_once(text) TO service_role;

-- The job must not reuse the manual cancellation path until the pending state
-- and the payment deadline have been rechecked under the same row lock.
CREATE OR REPLACE FUNCTION public.expire_pending_order(p_order_id text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  PERFORM 1 FROM public.pedidos
  WHERE id = p_order_id
    AND status = 'pendente'
    AND mp_payment_id IS NULL
    AND created_at <= now() - interval '24 hours'
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  -- Release coupon and restore only reserved units in the same transaction.
  PERFORM public.finalize_order_admin(p_order_id, 'cancelado');
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_pending_order(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_pending_order(text) TO service_role;

-- 3. Vitrine pública sem acesso ao custo de compra do estoque.
CREATE SCHEMA IF NOT EXISTS rm_stock_private;
REVOKE ALL ON SCHEMA rm_stock_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA rm_stock_private TO anon, authenticated, service_role;

-- No arguments or dynamic SQL. Never return a whole row from the stock table.
CREATE OR REPLACE FUNCTION rm_stock_private.available_items()
RETURNS TABLE (
  id uuid,
  produto_id uuid,
  tamanho text,
  quantidade integer,
  personalizado boolean,
  nome_personalizado text,
  numero_personalizado text,
  feminino boolean,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT e.id, e.produto_id, e.tamanho, e.quantidade, e.personalizado,
         e.nome_personalizado, e.numero_personalizado, e.feminino, e.created_at
  FROM public.estoque_pronta_entrega AS e
  WHERE e.quantidade > 0;
$$;

REVOKE ALL ON FUNCTION rm_stock_private.available_items() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rm_stock_private.available_items() TO anon, authenticated, service_role;

-- Keep the product join under the caller's permissions and row policies.
CREATE OR REPLACE VIEW public.estoque_publico
WITH (security_barrier = true, security_invoker = true)
AS
SELECT e.id, e.produto_id, e.tamanho, e.quantidade, e.personalizado,
       e.nome_personalizado, e.numero_personalizado, e.feminino, e.created_at,
       jsonb_build_object(
         'nome', p.nome,
         'imagem_urls', p.imagem_urls,
         'imagem_urls_feminina', p.imagem_urls_feminina,
         'cached_image_urls', p.cached_image_urls,
         'tipo', p.tipo,
         'time', p.time,
         'liga', p.liga,
         'temporada', p.temporada
       ) AS produtos
FROM rm_stock_private.available_items() AS e
JOIN public.produtos AS p ON p.id = e.produto_id;

REVOKE ALL ON public.estoque_publico FROM PUBLIC;
GRANT SELECT ON public.estoque_publico TO anon, authenticated, service_role;

ALTER TABLE public.estoque_pronta_entrega ENABLE ROW LEVEL SECURITY;
REVOKE SELECT ON public.estoque_pronta_entrega FROM PUBLIC, anon;
GRANT SELECT ON public.estoque_pronta_entrega TO authenticated;
DROP POLICY IF EXISTS estoque_public_read ON public.estoque_pronta_entrega;
DROP POLICY IF EXISTS estoque_admin_read ON public.estoque_pronta_entrega;
CREATE POLICY estoque_admin_read ON public.estoque_pronta_entrega
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));

-- Additional permissive policies left by older installations cannot expand reads.
DROP POLICY IF EXISTS estoque_restrict_read ON public.estoque_pronta_entrega;
CREATE POLICY estoque_restrict_read ON public.estoque_pronta_entrega
  AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
DROP POLICY IF EXISTS estoque_no_anonymous_read ON public.estoque_pronta_entrega;
CREATE POLICY estoque_no_anonymous_read ON public.estoque_pronta_entrega
  AS RESTRICTIVE FOR SELECT TO anon USING (false);

-- 4. Conferências antes de confirmar a transação.
DO $conferencia$
DECLARE
  assinatura text;
BEGIN
  FOREACH assinatura IN ARRAY ARRAY[
    'public.expire_pending_order(text)', 'public.restore_order_stock_once(text)',
    'public.reserve_order_stock(text)', 'public.finalize_order_admin(text,text)',
    'public.finalizar_uso_cupom(text,text)'
  ] LOOP
    IF has_function_privilege('anon', assinatura, 'EXECUTE')
       OR has_function_privilege('authenticated', assinatura, 'EXECUTE')
       OR NOT has_function_privilege('service_role', assinatura, 'EXECUTE') THEN
      RAISE EXCEPTION 'Permissões inesperadas em %. Confira SUPABASE.md.', assinatura;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.pedidos'::regclass
      AND tgname = 'guard_sale_replenishment' AND tgenabled IN ('O','A')
  ) THEN
    RAISE EXCEPTION 'A proteção contra reposição indevida está desativada.';
  END IF;

  IF has_column_privilege('anon', 'public.estoque_pronta_entrega', 'custo', 'SELECT')
     OR NOT has_column_privilege('authenticated', 'public.estoque_pronta_entrega', 'custo', 'SELECT') THEN
    RAISE EXCEPTION 'Confira as permissões da coluna de custo do estoque.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'pedido_payment_buyers'
      AND column_name = 'cpf' AND is_nullable = 'YES'
  ) THEN
    RAISE EXCEPTION 'Não foi possível tornar o CPF opcional.';
  END IF;
END;
$conferencia$;

-- Testa a leitura pública do estoque sem devolver produtos nem custos no resultado.
SET LOCAL ROLE anon;
SELECT 1 FROM public.estoque_publico LIMIT 1;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT 1 FROM public.estoque_publico LIMIT 1;
DO $acesso$
BEGIN
  IF NOT public.is_admin() AND EXISTS (SELECT 1 FROM public.estoque_pronta_entrega) THEN
    RAISE EXCEPTION 'Uma conta comum ainda consegue ler a tabela interna de estoque.';
  END IF;
END;
$acesso$;
RESET ROLE;

COMMIT;

SELECT 'OK - Atualização da RM Imports concluída' AS resultado;
