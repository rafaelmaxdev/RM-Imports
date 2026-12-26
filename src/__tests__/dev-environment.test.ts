import { describe, expect, it } from "vitest";
import { devApiEnvironment, devHandlerPath } from "../../server/lib/dev-environment";

const prod = { VITE_SUPABASE_URL: "https://shop.example/", SUPABASE_SERVICE_ROLE_KEY: "live" };
const dev = { VITE_SUPABASE_URL: "http://localhost:54321", DEV_SUPABASE_SERVICE_ROLE_KEY: "local" };

describe("development isolation", () => {
  it("refuses production URLs and credentials even with explicit development settings", () => {
    expect(devApiEnvironment(prod, prod)).toBeNull();
    expect(devApiEnvironment({ ...dev, VITE_SUPABASE_URL: "https://shop.example" }, prod)).toBeNull();
    expect(devApiEnvironment({ ...dev, DEV_SUPABASE_SERVICE_ROLE_KEY: "live" }, prod)).toBeNull();
    expect(devApiEnvironment({ ...dev, DEV_APP_URL: "https://rm-imports.vercel.app" }, prod)).toBeNull();
    expect(devApiEnvironment({ ...dev, DEV_MP_ACCESS_TOKEN: "real" }, prod)?.MP_ACCESS_TOKEN).toBe("");
    expect(devApiEnvironment({ ...dev, DEV_MP_ACCESS_TOKEN: "TEST-local" }, prod)?.MP_ACCESS_TOKEN).toBe("TEST-local");
  });

  it("uses local handlers for checkout, coupons and payments", () => {
    for (const name of ["checkout", "coupon", "create-preference", "mp-webhook", "refund", "precache"]) {
      expect(devHandlerPath("/api/" + name)?.file).toBe("/api/" + name + ".ts");
    }
    expect(devHandlerPath("/api/order/search")?.segments).toEqual(["search"]);
    expect(devHandlerPath("/api/unknown")).toBeNull();
  });
});
