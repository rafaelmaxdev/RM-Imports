import type { VercelRequest, VercelResponse } from "@vercel/node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  createClient: vi.fn(), rpc: vi.fn(), fetch: vi.fn(), update: vi.fn(),
  eq: vi.fn(), is: vi.fn(), lt: vi.fn(), maybeSingle: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({ createClient: mock.createClient }));
const pending = { id: "UL-ABCDEFGH", total: 120, status: "pendente" };
const approved = {
  id: 1234567, transaction_amount: 120, external_reference: pending.id,
  currency_id: "BRL", status: "approved", payment_type_id: "bank_transfer",
};

async function runJob(attempts: unknown[], total = attempts.length) {
  mock.fetch.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ results: attempts, paging: { total, offset: 0 } }),
  });
  const { default: handler } = await import("../../api/check-admin");
  const req = {
    method: "GET", query: { action: "cancel" }, headers: { authorization: "Bearer cron-test" },
  } as unknown as VercelRequest;
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  await handler(req, res as unknown as VercelResponse);
  return res;
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv("SUPABASE_URL", "https://example.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-test");
  vi.stubEnv("MP_ACCESS_TOKEN", "mp-test");
  vi.stubEnv("CRON_SECRET", "cron-test");
  vi.stubGlobal("fetch", mock.fetch);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  mock.createClient.mockReturnValue({
    from: () => ({
      select: vi.fn().mockReturnThis(),
      eq: mock.eq.mockReturnThis(),
      is: mock.is.mockReturnThis(),
      lt: mock.lt.mockResolvedValue({ data: [pending], error: null }),
      update: mock.update.mockReturnThis(),
      maybeSingle: mock.maybeSingle.mockResolvedValue({ data: { id: pending.id, cupom_id: "coupon" }, error: null }),
    }),
    rpc: mock.rpc.mockResolvedValue({ data: true, error: null }),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("expired order reconciliation", () => {
  it("applies a matching payment and confirms its coupon instead of expiring it", async () => {
    const res = await runJob([approved]);
    expect(mock.update).toHaveBeenCalledWith({ status: "pago", mp_payment_id: "1234567", payment_method: "pix" });
    expect(mock.eq).toHaveBeenCalledWith("total", pending.total);
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith("finalizar_uso_cupom", { p_pedido_id: pending.id, p_status: "confirmado" });
    expect(res.json).toHaveBeenCalledWith({ cancelled: 0, deferred: 0 });
  });

  it("only issues a conditional expiration after a complete search", async () => {
    const res = await runJob([{ ...approved, status: "rejected" }]);
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith("expire_pending_order", { p_order_id: pending.id });
    expect(res.json).toHaveBeenCalledWith({ cancelled: 1, deferred: 0 });
  });

  it("does not count a cancellation if a webhook won the race", async () => {
    mock.rpc.mockResolvedValueOnce({ data: false, error: null });
    const res = await runJob([]);
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith("expire_pending_order", { p_order_id: pending.id });
    expect(res.json).toHaveBeenCalledWith({ cancelled: 0, deferred: 0 });
  });

  it.each([
    { attempts: [], total: 1 },
    { attempts: [{ ...approved, transaction_amount: 99 }], total: 1 },
    { attempts: [{ ...approved, status: "in_process" }], total: 1 },
    { attempts: [{ ...approved, status: "pending" }], total: 1 },
    { attempts: [null], total: 1 },
  ])("defers cancellation for incomplete, active or inconsistent results ($attempts)", async ({ attempts, total }) => {
    const res = await runJob(attempts, total);
    expect(mock.rpc).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ cancelled: 0, deferred: 1 });
  });

  it("retains reservations when the provider is unavailable", async () => {
    mock.fetch.mockRejectedValueOnce(new Error("network"));
    const res = await runJob([]);
    expect(mock.rpc).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ cancelled: 0, deferred: 1 });
  });
});
