-- Apply after security_hardening.sql and fix_security_linter_findings.sql.
-- The store view keeps its existing columns. Only admins may read the base rows.
BEGIN;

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

COMMIT;
