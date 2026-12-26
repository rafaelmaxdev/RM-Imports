import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { productHtml, sitemap, type Listing, type Preview } from "../server/lib/catalog-meta.js";

const origin = new URL(process.env.VITE_APP_URL || "https://rm-imports.vercel.app").origin;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
let template: string | undefined;

// Use only the public catalog and the same anonymous key as the storefront.
async function products(query: Record<string, string>, signal: AbortSignal) {
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  const url = new URL("/rest/v1/produtos", process.env.VITE_SUPABASE_URL);
  if (!key) throw new Error("Catálogo não configurado");
  url.search = new URLSearchParams(query).toString();
  const response = await fetch(url, { signal, headers: { apikey: key, Prefer: "count=exact" } });
  if (!response.ok) throw new Error("Catálogo indisponível");
  const rows: Preview[] = await response.json();
  const count = Number(response.headers.get("content-range")?.split("/")[1]);
  return { rows, count };
}

async function productLinks() {
  const signal = AbortSignal.timeout(5000);
  const links = new Map<string, Listing>();
  let offset = 0;
  for (;;) {
    const { rows, count } = await products({
      select: "id,nome", order: "id.asc", limit: "750", offset: String(offset),
    }, signal);
    for (const item of rows) links.set(item.id, item);
    offset += rows.length;
    if (!rows.length || (Number.isFinite(count) ? offset >= count : rows.length < 750)) break;
  }
  return Array.from(links.values());
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).end();
  }
  res.setHeader("Cache-Control", "no-cache");
  if (req.query.sitemap === "1") {
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    try {
      const xml = sitemap(origin, await productLinks());
      res.setHeader("Vercel-CDN-Cache-Control", "public, max-age=3600, stale-while-revalidate=86400");
      return res.status(200).send(xml);
    } catch {
      res.setHeader("Retry-After", "60");
      return res.status(503).end();
    }
  }

  template ??= await readFile(resolve("dist/index.html"), "utf8");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  const id = req.query.id;
  if (typeof id !== "string" || !uuid.test(id)) return res.status(404).send(template);
  try {
    const { rows } = await products({
      select: "id,nome,capa:imagem_urls->>0,cache_capa:cached_image_urls->0",
      id: "eq." + id, limit: "1",
    }, AbortSignal.timeout(1500));
    if (!rows[0]) return res.status(404).send(template);
    const html = productHtml(template, origin, rows[0]);
    res.setHeader("Vercel-CDN-Cache-Control", "public, max-age=300, stale-while-revalidate=1800");
    return res.status(200).send(html);
  } catch {
    // A preview outage must never prevent the browser from opening the store.
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send(template);
  }
}
