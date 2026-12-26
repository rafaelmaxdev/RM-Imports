import { beforeEach, describe, expect, it, vi } from "vitest";
import { getCatalog, getProduto, getProdutos } from "../lib/db";

const db = vi.hoisted(() => ({
  select: vi.fn(), order: vi.fn(), range: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(),
}));
vi.mock("../lib/supabase", () => ({ supabase: { from: () => db } }));
vi.mock("../lib/cache", () => ({ getCached: vi.fn(), setCache: vi.fn(), isCacheStale: () => true }));

beforeEach(() => {
  vi.resetAllMocks();
  db.select.mockReturnThis();
  db.order.mockReturnThis();
  db.eq.mockReturnThis();
});

describe("catalog payloads", () => {
  it("uses only covers and keeps paging when the database caps each response", async () => {
    db.range.mockResolvedValueOnce({ data: [{ id: "A", capa: "a", cache_capa: { small: "s" } }], count: 2 })
      .mockResolvedValueOnce({ data: [{ id: "B", capa: null }], count: 2 });
    const [rows, same] = await Promise.all([getCatalog(), getCatalog()]);
    expect(rows).toBe(same);
    expect(rows).toMatchObject([
      { id: "A", imagem_urls: ["a"], cached_image_urls: [{ small: "s" }] },
      { id: "B", imagem_urls: [] },
    ]);
    const [query] = db.select.mock.calls[0];
    expect(query).toContain("capa:imagem_urls->>0");
    expect(query).not.toContain("yupoo_url");
    expect(query).not.toContain("imagem_urls_feminina");
    expect(db.range.mock.calls).toEqual([[0, 749], [1, 750]]);
  });

  it("gets the full gallery on a valid product page and for management", async () => {
    expect(await getProduto("invalid")).toBeNull();
    expect(db.select).not.toHaveBeenCalled();
    const id = "2eae604a-40cd-4328-bfb3-85e60b2a47a7";
    const data = { id, imagem_urls: ["a", "b"], imagem_urls_feminina: ["c"] };
    db.maybeSingle.mockResolvedValue({ data });
    db.range.mockResolvedValue({ data: [data], count: 1 });
    expect(await getProduto(id)).toMatchObject(data);
    expect(db.eq).toHaveBeenCalledWith("id", id);
    expect(await getProdutos()).toMatchObject([data]);
    for (const [query] of db.select.mock.calls) expect(query).toContain("imagem_urls_feminina");
  });

  it("propagates a failure without caching an empty list or blocking a retry", async () => {
    db.range.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ data: [] });
    await expect(getCatalog()).rejects.toThrow("offline");
    expect(await getCatalog()).toEqual([]);
  });
});
