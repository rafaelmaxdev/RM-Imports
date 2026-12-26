import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { checkAdminAccess } from "../lib/adminAccess";
import config from "../../vite.config";

const auth = vi.hoisted(() => ({ createClient: vi.fn(), getUser: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: auth.createClient }));

beforeEach(() => {
  vi.stubEnv("VITE_SUPABASE_URL", "https://shop.invalid");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "public-test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "private-test");
  vi.stubEnv("DEV_SUPABASE_SERVICE_ROLE_KEY", "");
  auth.createClient.mockReturnValue({ auth: { getUser: auth.getUser } });
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// Exercise the real Vite middleware in memory, without opening a port.
async function local(url = "/api/check-admin", method = "GET") {
  const plugin = config.plugins?.find(p => p && "name" in p && p.name === "rm-local-api") as {
    configureServer(server: unknown): void;
  };
  const use = vi.fn();
  plugin.configureServer({ config: { mode: "development" }, middlewares: { use } });
  const res = { statusCode: 0, setHeader: vi.fn(), end: vi.fn() };
  await use.mock.calls[0][0]({ url, method, headers: { authorization: "Bearer session" } }, res);
  return { status: res.statusCode, body: JSON.parse(res.end.mock.calls[0][0]) };
}

describe("admin access", () => {
  it("checks the current user with the public key when no separate test database exists", async () => {
    auth.getUser.mockResolvedValue({ data: { user: { app_metadata: { role: "admin" } } }, error: null });
    expect(await local()).toEqual({ status: 200, body: { isAdmin: true } });
    expect(auth.createClient).toHaveBeenCalledWith("https://shop.invalid", "public-test");
    expect(auth.getUser).toHaveBeenCalledWith("session");
  });

  it("does not grant access based on editable user metadata", async () => {
    auth.getUser.mockResolvedValue({ data: { user: { user_metadata: { role: "admin" } } }, error: null });
    expect(await local()).toEqual({ status: 200, body: { isAdmin: false } });
  });

  it("keeps cancellation and writes disabled without the isolated environment", async () => {
    expect((await local("/api/check-admin?action=cancel")).status).toBe(503);
    expect((await local("/api/check-admin", "POST")).status).toBe(503);
    expect((await local("/api/checkout", "POST")).status).toBe(503);
    expect(auth.createClient).not.toHaveBeenCalled();
  });

  it("distinguishes an expired session from an Auth outage on the deployed route", async () => {
    const { default: handler } = await import("../../api/check-admin");
    const req = { method: "GET", query: {}, headers: { authorization: "Bearer session" } } as VercelRequest;
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 401 } })
      .mockResolvedValueOnce({ data: { user: null }, error: { status: 500 } })
      .mockRejectedValueOnce(new Error("offline"));
    for (const status of [401, 503, 503]) {
      await handler(req, res as unknown as VercelResponse);
      expect(res.status).toHaveBeenLastCalledWith(status);
    }
  });

  it("only shows access denied for an explicit, successful negative check", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ isAdmin: true }))
      .mockResolvedValueOnce(Response.json({ isAdmin: false }))
      .mockResolvedValueOnce(Response.json({ isAdmin: false }, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ isAdmin: false }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(new Response("<html>"))
      .mockRejectedValueOnce(new Error("offline"));
    vi.stubGlobal("fetch", request);
    for (const expected of ["ok", "denied", "login", "unavailable", "unavailable", "unavailable", "unavailable"]) {
      expect(await checkAdminAccess("session", new AbortController().signal)).toBe(expected);
    }
  });
});
