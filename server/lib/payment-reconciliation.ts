import type { SupabaseClient } from "@supabase/supabase-js";

export interface MercadoPagoPaymentCandidate {
  id: unknown;
  status: unknown;
  external_reference: unknown;
  currency_id: unknown;
  transaction_amount: unknown;
  payment_type_id: unknown;
  money_release_date?: unknown;
  date_approved?: unknown;
}

export function mapMercadoPagoPaymentType(
  type: unknown,
): "pix" | "credit_card" | "debit_card" | undefined {
  switch (type) {
    case "credit_card":
    case "prepaid_card":
      return "credit_card";
    case "debit_card":
      return "debit_card";
    case "bank_transfer":
    case "ticket":
      return "pix";
    default:
      return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isMissingCreditReleasePeriodColumn(error: unknown): boolean {
  return isRecord(error)
    && error.code === "42703"
    && typeof error.message === "string"
    && error.message.includes("credit_release_period");
}

function hasValidPaymentId(value: unknown): boolean {
  if (typeof value === "string") return /^[0-9]{6,30}$/.test(value);
  return typeof value === "number"
    && Number.isInteger(value)
    && /^[0-9]{6,30}$/.test(String(value));
}

export function findApprovedPayment(
  candidates: unknown,
  orderId: string,
  expectedTotal: number,
): MercadoPagoPaymentCandidate | undefined {
  if (!Array.isArray(candidates) || typeof orderId !== "string" || !Number.isFinite(expectedTotal)) {
    return undefined;
  }

  for (const candidate of candidates) {
    if (
      !isRecord(candidate)
      || candidate.status !== "approved"
      || candidate.external_reference !== orderId
      || candidate.currency_id !== "BRL"
      || !hasValidPaymentId(candidate.id)
      || typeof candidate.transaction_amount !== "number"
      || !Number.isFinite(candidate.transaction_amount)
      || Math.abs(candidate.transaction_amount - expectedTotal) > 0.009
    ) {
      continue;
    }

    return candidate as unknown as MercadoPagoPaymentCandidate;
  }

  return undefined;
}

function parseDate(value: unknown): number | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

export function creditReleasePeriod(
  payment: unknown,
): "immediate" | "14_days" | "30_days" | undefined {
  if (!isRecord(payment) || payment.payment_type_id !== "credit_card") return undefined;

  const approvedAt = parseDate(payment.date_approved);
  const releaseAt = parseDate(payment.money_release_date);
  if (approvedAt === undefined || releaseAt === undefined || releaseAt < approvedAt) {
    return undefined;
  }

  const days = (releaseAt - approvedAt) / (24 * 60 * 60 * 1000);
  if (days <= 1) return "immediate";
  if (days <= 14) return "14_days";
  return "30_days";
}

// Only a complete search containing no active attempts is evidence that a
// pending order can expire. A missing page, invalid payment or outage is not.
export async function reconcilePendingPayment(
  db: SupabaseClient,
  accessToken: string | undefined,
  order: Record<string, unknown>,
): Promise<"reload" | "unpaid" | "defer"> {
  const total = Number(order.total);
  const id = order.id;
  if (!accessToken || order.status !== "pendente" || typeof id !== "string" ||
      !/^UL-[A-Z2-9]{8}$/.test(id) || !Number.isFinite(total) || total <= 0) return "defer";

  try {
    const response = await fetch(
      `https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(id)}&sort=date_created&criteria=desc&limit=50`,
      {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!response.ok) throw new Error("Mercado Pago request failed");
    const payload: unknown = await response.json();
    if (!isRecord(payload) || !Array.isArray(payload.results)) return "defer";
    const payment = findApprovedPayment(payload.results, id, total);
    if (!payment) {
      const { paging, results } = payload;
      const complete = isRecord(paging) && paging.offset === 0 && paging.total === results.length;
      return complete && results.every((attempt) =>
        isRecord(attempt) && attempt.external_reference === id &&
        (attempt.status === "cancelled" || attempt.status === "rejected"),
      ) ? "unpaid" : "defer";
    }

    const change: Record<string, unknown> = { status: "pago", mp_payment_id: String(payment.id) };
    const method = mapMercadoPagoPaymentType(payment.payment_type_id);
    if (method) change.payment_method = method;
    const period = creditReleasePeriod(payment);
    if (period) change.credit_release_period = period;
    const apply = () => db.from("pedidos").update(change)
      .eq("id", id).eq("status", "pendente").eq("total", total)
      .select("id,cupom_id").maybeSingle();
    let result = await apply();
    if (period && isMissingCreditReleasePeriodColumn(result.error)) {
      delete change.credit_release_period;
      result = await apply();
    }
    if (result.error) throw result.error;
    if (result.data?.cupom_id) {
      const { error } = await db.rpc("finalizar_uso_cupom", { p_pedido_id: id, p_status: "confirmado" });
      if (error) console.warn("[order] coupon confirmation failed");
    }
    // No updated row means another writer intervened, e.g. the webhook.
    return "reload";
  } catch {
    console.warn("[order] payment reconciliation unavailable");
    return "defer";
  }
}
