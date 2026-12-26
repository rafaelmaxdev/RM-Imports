-- Apply before deploying the checkout without the CPF field.
-- Existing private identity records and access restrictions are preserved.
BEGIN;
ALTER TABLE public.pedido_payment_buyers ALTER COLUMN cpf DROP NOT NULL;
COMMIT;
