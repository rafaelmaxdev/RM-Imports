-- Run after security_hardening, fix_stock_consistency and fix_stock_function_permissions.
BEGIN;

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

COMMIT;
