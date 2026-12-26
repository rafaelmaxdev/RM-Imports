import type { VercelRequest, VercelResponse } from "@vercel/node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImageCache } from "../../server/lib/image-variants";
import { precacheImages } from "../lib/precache";

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), fetchImage: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));
vi.mock("../../server/lib/security.js", () => ({
  isAdminToken: () => true, bearerToken: vi.fn(), clientIp: vi.fn(), consumeRateLimit: () => true,
}));
vi.mock("../../server/lib/r2.js", () => ({
  isR2Configured: () => true, uploadToR2: (key: string) => "https://cache.test/" + key,
}));
vi.mock("../../server/lib/image-fetch.js", () => ({ fetchImage: mocks.fetchImage }));

const id = "b52508aa-922d-4b02-ac4c-52fda04bf042";
const album = "https://photo.yupoo.com/xingkong-sports/ab12/";
const source = album + "beef.jpg";
const cached = "https://cache.test/existing.jpg";

async function setup(urls = [source], existing: ImageCache[] = []) {
  const product = { id, imagem_urls: urls, imagem_urls_feminina: [] as string[], cached_image_urls: existing };
  const save = vi.fn().mockResolvedValue({ data: { id } });
  const write = {
    eq: () => write, is: () => write, select: () => write, abortSignal: () => write, maybeSingle: save,
  };
  const update = vi.fn<(row: { cached_image_urls: ImageCache[] }) => typeof write>(() => write);
  const products = {
    select: () => products, order: () => products, limit: () => products, eq: () => products,
    gte: vi.fn(() => products), abortSignal: async () => ({ data: [product] }),
    range: async () => ({ data: [product] }), update,
  };
  const images = {
    select: () => images, eq: () => images, single: async () => ({ data: null }),
    upsert: vi.fn().mockResolvedValue({ error: null }),
  };
  mocks.createClient.mockReturnValue({ from: (table: string) => table === "produtos" ? products : images });
  const handler = (await import("../../api/precache")).default;
  const run = async (body: object = { batch: true }) => {
    const request = { method: "POST", headers: {}, socket: {}, body } as VercelRequest;
    const response = { status: vi.fn(() => response), json: vi.fn() };
    await handler(request, response as unknown as VercelResponse);
    return response.json.mock.calls[0][0];
  };
  return { run, update, save, product, products, images };
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv("VITE_SUPABASE_URL", "https://local.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "local-mock");
  mocks.fetchImage.mockResolvedValue({ buffer: new Uint8Array(), contentType: "image/jpeg" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("precache batches", () => {
  it("does no work for a complete gallery", async () => {
    const { run, update } = await setup([source], [{ small: cached, medium: cached, large: cached }]);
    expect(await run()).toMatchObject({ totalCached: 0, totalSkipped: 1, totalFailed: 0, nextCursor: null });
    expect(update).not.toHaveBeenCalled();
    expect(mocks.fetchImage).not.toHaveBeenCalled();
  });

  it("retains valid sizes on partial failure and reports the product as incomplete", async () => {
    const { run, images } = await setup([source], [{ small: cached }]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    images.upsert.mockResolvedValueOnce({ error: { message: "write failed" } });
    const result = await run({ produtoId: id });
    expect(mocks.fetchImage.mock.calls.map(([url]) => url)).toEqual([album + "medium.jpg", album + "big.jpg"]);
    expect(result).toMatchObject({ totalCached: 0, totalFailed: 1 });
    expect(result.cached_image_urls[0]).toEqual({ small: cached, large: expect.stringContaining("https://cache.test/") });
  });

  it("does not return unsaved URLs on an update conflict and deduplicates unchanged sources", async () => {
    const { run, save } = await setup(["https://photo.yupoo.com/other/a.jpg"]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    save.mockResolvedValueOnce({ data: null });
    const result = await run({ produtoId: id });
    expect(mocks.fetchImage).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ totalCached: 0, totalFailed: 1 });
    expect(result.cached_image_urls).toBeUndefined();
  });

  it("resumes inside a large album and counts the product only when finished", async () => {
    const { run, products, product, update } = await setup(Array.from({ length: 13 }, (_, i) => album + i + "/a.jpg"));
    const first = await run();
    expect(first).toMatchObject({ totalCached: 0, totalFailed: 0, nextCursor: { id, index: 12 } });
    product.cached_image_urls = update.mock.calls[0][0].cached_image_urls;
    const last = await run({ batch: true, cursor: first.nextCursor });
    expect(products.gte).toHaveBeenCalledWith("id", id);
    expect(last).toMatchObject({ totalCached: 1, totalFailed: 0, nextCursor: null });
    expect(mocks.fetchImage).toHaveBeenCalledTimes(13 * 3);
  });

  it("rejects untrusted sources and invalid cursors before any image fetch", async () => {
    const { run } = await setup(["https://photo.yupoo.com.invalid/a.jpg", "http://photo.yupoo.com/a.jpg"]);
    expect(await run({ batch: true, cursor: { id, index: -1 } })).toHaveProperty("error");
    expect(await run()).toMatchObject({ totalCached: 0, totalFailed: 1 });
    expect(mocks.fetchImage).not.toHaveBeenCalled();
  });

  it("allows only the original and the derived sizes in the image proxy", async () => {
    await setup();
    const handler = (await import("../../api/image")).default;
    const request = { method: "GET", headers: {}, socket: {}, query: { url: album + "other.jpg" } };
    const response = { status: vi.fn(() => response), json: vi.fn(), send: vi.fn(), setHeader: vi.fn() };
    const run = () => handler(request as unknown as VercelRequest, response as unknown as VercelResponse);
    await run();
    expect(response.status).toHaveBeenCalledWith(403);
    expect(mocks.fetchImage).not.toHaveBeenCalled();
    request.query.url = album + "big.jpg";
    await run();
    expect(response.send).toHaveBeenCalledTimes(1);
    expect(mocks.fetchImage.mock.calls[0][0]).toBe(request.query.url);
  });

  it("resumes a dashboard run after interruption and clears the checkpoint once finished", async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      setItem: (key: string, value: string) => storage.set(key, value),
      getItem: (key: string) => storage.get(key),
      removeItem: (key: string) => storage.delete(key),
    });
    const page = { totalCached: 1, totalSkipped: 5, totalFailed: 2, nextCursor: { id, index: 7 } };
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => page })
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ...page, nextCursor: null }) });
    vi.stubGlobal("fetch", fetch);
    const client = {
      auth: { getSession: async () => ({ data: { session: { access_token: "test" } } }) },
    } as unknown as Parameters<typeof precacheImages>[0];
    await expect(precacheImages(client)).rejects.toThrow("HTTP 503");
    expect(storage.size).toBe(1);
    expect(await precacheImages(client)).toMatchObject({ totalCached: 2, totalSkipped: 10, totalFailed: 4 });
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({ batch: true, cursor: page.nextCursor });
    expect(storage.size).toBe(0);
  });
});
