import { readFileSync } from "node:fs";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { productHtml } from "../../server/lib/catalog-meta";
import handler from "../../api/catalog";

const html = readFileSync("index.html", "utf8");
const origin = "https://rm-imports.vercel.app";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("shared product links", () => {
  it.each(["Casa", "Fora"])("serves the image, title and canonical for %s in raw HTML", model => {
    const id = model.toLowerCase();
    const nome = "Sport Recife · " + model;
    const image = "https://img.r2.dev/" + id + ".jpg";
    const url = origin + "/produto/" + id + "/sport-recife-" + id;
    const page = productHtml(html, origin, { id, nome, cache_capa: { large: image } });
    expect(page).toContain(">" + nome + " | RM Imports</title>");
    expect(page).toMatch(new RegExp('rel="canonical"[^>]*href="' + url + '"'));
    for (const [key, value] of [["og:url", url], ["og:image", image], ["twitter:image", image]]) {
      expect(page).toMatch(new RegExp('"' + key + '"[^>]*content="' + value + '"'));
    }
    expect(page).toContain('src="/src/main.tsx"');
    expect(page).not.toContain("og:image:width");
  });

  it("escapes names and ignores an invalid cover address", () => {
    const page = productHtml(html, origin, { id: "a", nome: 'A </title><b>"$&', capa: "file:///local" });
    expect(page).not.toContain("</title><b>");
    expect(page).toContain("A &lt;/title&gt;&lt;b&gt;&quot;$&amp;");
    expect(page).not.toContain("file:");
  });

  it("includes every public link across pages and excludes order and admin pages", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://db.invalid");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "public");
    const fetch = vi.fn();
    for (const item of [{ id: "a", nome: "Atlético" }, { id: "b", nome: "São Paulo" }]) {
      fetch.mockResolvedValueOnce(new Response(JSON.stringify([item]), { headers: { "Content-Range": "0-0/2" } }));
    }
    vi.stubGlobal("fetch", fetch);
    const req = { method: "GET", query: { sitemap: "1" } } as unknown as VercelRequest;
    const res = { setHeader: vi.fn(), send: vi.fn(), status: vi.fn().mockReturnThis(), end: vi.fn() };
    await handler(req, res as unknown as VercelResponse);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(fetch.mock.calls[1][0].searchParams.get("offset")).toBe("1");
    const xml = res.send.mock.calls[0][0];
    expect(xml).toContain("/produto/a/atletico</loc>");
    expect(xml).toContain("/produto/b/sao-paulo</loc>");
    expect(xml).not.toMatch(/meu-pedido|admin/);
  });
});
