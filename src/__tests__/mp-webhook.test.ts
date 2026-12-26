import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPayment: vi.fn(),
  createClient: vi.fn(),
}));
vi.mock("mercadopago", () => ({
  MercadoPagoConfig: vi.fn(),
  Payment: vi.fn(function PaymentMock() { return { get: mocks.getPayment }; }),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));

const orderId = "UL-ABC23456";
const paymentId = "182300416946";
const secret = "local-webhook-test-secret";

async function setup(status: string, orderStatus = "pendente", savedPaymentId: string | null = null) {
  const payment = {
    id: paymentId,
    status,
    status_detail: status === "rejected" ? "cc_rejected_high_risk" : "accredited",
    external_reference: orderId,
    currency_id: "BRL",
    transaction_amount: 139.92,
    payment_type_id: "credit_card",
  };
  mocks.getPayment.mockResolvedValue(payment);
  const filters: [string, unknown][] = [];
  const result = { data: [{ id: orderId }], error: null as { code?: string; message: string } | null };
  const write = {
    eq: vi.fn((key: string, value: unknown) => { filters.push([key, value]); return write; }),
    select: vi.fn(async () => result),
  };
  const update = vi.fn(() => write);
  const rpc = vi.fn(async () => ({ error: null }));
  const supabase = {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn(async () => ({
            data: { id: orderId, total: 139.92, status: orderStatus, mp_payment_id: savedPaymentId },
            error: null,
          })),
        })),
      })),
      update,
    })),
    rpc,
  };
  mocks.createClient.mockReturnValue(supabase);
  vi.stubEnv("MP_ACCESS_TOKEN", "local-test-token");
  vi.stubEnv("VITE_SUPABASE_URL", "https://unit-test.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "local-service-key");
  vi.stubEnv("MP_WEBHOOK_SECRET", secret);
  vi.resetModules();
  const handler = (await import("../../api/mp-webhook")).default;
  const ts = String(Math.floor(Date.now() / 1000));
  const requestId = "test-request";
  const hash = createHmac("sha256", secret)
    .update(`id:${paymentId};request-id:${requestId};ts:${ts};`).digest("hex");
  const request = {
    method: "POST",
    headers: { "x-signature": `ts=${ts},v1=${hash}`, "x-request-id": requestId },
    body: { type: "payment", data: { id: paymentId } },
  } as unknown as VercelRequest;
  const response = {
    statusCode: 0,
    status(code: number) { this.statusCode = code; return this; },
    send: vi.fn(),
    json: vi.fn(),
  };
  const run = () => handler(request, response as unknown as VercelResponse);
  return { run, response, update, rpc, filters, result, payment, request };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("Mercado Pago payment attempts", () => {
  it.each(["rejected", "cancelled", "pending", "in_process", "in_mediation"])(
    "keeps an unpaid order available after a %s attempt without releasing stock or coupon",
    async (status) => {
      const test = await setup(status);
      await test.run();
      expect(test.response.statusCode).toBe(200);
      expect(test.update).not.toHaveBeenCalled();
      expect(test.rpc).not.toHaveBeenCalled();
    },
  );

  it.each(["rejected", "cancelled", "pending", "in_process"])(
    "does not overwrite an approved order with an older %s attempt", async (status) => {
      const test = await setup(status, "pago", "181291557913");
      await test.run();
      expect(test.update).not.toHaveBeenCalled();
      expect(test.rpc).not.toHaveBeenCalled();
    },
  );

  it("accepts a later approval and confirms the reserved coupon", async () => {
    const test = await setup("approved");
    await test.run();
    expect(test.response.statusCode).toBe(200);
    expect(test.update).toHaveBeenCalledWith({
      status: "pago", mp_payment_id: paymentId, payment_method: "credit_card",
    });
    expect(test.filters).toContainEqual(["status", "pendente"]);
    expect(test.rpc).toHaveBeenCalledWith("finalizar_uso_cupom", {
      p_pedido_id: orderId, p_status: "confirmado",
    });
  });

  it("retries after a concurrent order change without coupon or stock side effects", async () => {
    const test = await setup("approved");
    test.result.data = [];
    await test.run();
    expect(test.response.statusCode).toBe(500);
    expect(test.rpc).not.toHaveBeenCalled();
  });

  it("allows a duplicate approval to retry coupon finalization", async () => {
    const test = await setup("approved", "pago", paymentId);
    await test.run();
    expect(test.response.statusCode).toBe(200);
    expect(test.rpc).toHaveBeenCalledWith("finalizar_uso_cupom", {
      p_pedido_id: orderId, p_status: "confirmado",
    });
  });

  it.each(["pago", "em_producao", "entregue", "cancelado", "reembolsado"])(
    "does not replace or reopen a %s order on another approval", async (status) => {
      const test = await setup("approved", status, "181291557913");
      await test.run();
      expect(test.update).not.toHaveBeenCalled();
      expect(test.rpc).not.toHaveBeenCalled();
    },
  );

  it.each(["refunded", "charged_back"])("ignores %s for a different payment", async (status) => {
    const test = await setup(status, "pago", "181291557913");
    await test.run();
    expect(test.update).not.toHaveBeenCalled();
    expect(test.rpc).not.toHaveBeenCalled();
  });

  it("preserves processing of a refund of the approved payment", async () => {
    const test = await setup("refunded", "pago", paymentId);
    await test.run();
    expect(test.response.statusCode).toBe(200);
    expect(test.update).toHaveBeenCalledWith({
      status: "reembolsado", mp_payment_id: paymentId, payment_method: "credit_card",
    });
    expect(test.rpc).toHaveBeenCalledWith("restore_order_stock_once", { p_order_id: orderId });
  });

  it("still rejects notifications without a valid signature", async () => {
    const test = await setup("approved");
    test.request.headers["x-signature"] = "ts=0,v1=invalid";
    await test.run();
    expect(test.response.statusCode).toBe(401);
    expect(mocks.getPayment).not.toHaveBeenCalled();
    expect(test.update).not.toHaveBeenCalled();
  });

  it("still checks the amount before recognizing a payment", async () => {
    const test = await setup("approved");
    test.payment.transaction_amount = 1;
    await test.run();
    expect(test.update).not.toHaveBeenCalled();
    expect(test.rpc).not.toHaveBeenCalled();
  });
});
