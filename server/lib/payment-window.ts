export const PAYMENT_WINDOW_MS = 24 * 60 * 60 * 1000;

// Retries and late preference creation must not extend the original payment window.
export function paymentDeadline(createdAt: unknown): number | null {
  const created = typeof createdAt === "string" ? Date.parse(createdAt) : NaN;
  return Number.isFinite(created) ? created + PAYMENT_WINDOW_MS : null;
}
