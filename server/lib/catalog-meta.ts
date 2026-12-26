import { slugify } from "../../src/lib/utils.js";
import { imageVariant, type ImageCache } from "./image-variants.js";

export type Listing = { id: string; nome: string };
export type Preview = Listing & { capa?: string | null; cache_capa?: ImageCache | null };

export const PUBLIC_ROUTES = [
  "/", "/pronta-entrega", "/tamanhos", "/politica-de-entrega", "/politica-de-reembolso",
  "/politica-de-troca-e-devolucao", "/politica-de-privacidade",
];

function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function link(origin: string, product: Listing) {
  return `${origin}/produto/${encodeURIComponent(product.id)}/${slugify(product.nome)}`;
}

export function sitemap(origin: string, products: Listing[]) {
  const urls = [...PUBLIC_ROUTES.map(path => origin + path), ...products.map(p => link(origin, p))];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(url => `  <url><loc>${escape(url)}</loc></url>`).join("\n")}
</urlset>\n`;
}

function cover(origin: string, { capa, cache_capa }: Preview) {
  const cached = cache_capa?.large || cache_capa?.medium || cache_capa?.small;
  if (cached && /^https:\/\/[\w.-]+\.(r2\.dev|supabase\.co)\//i.test(cached)) return cached;
  if (capa && /^https:\/\/[\w.-]+\.yupoo\.com\//i.test(capa)) {
    return origin + "/api/image?url=" + encodeURIComponent(imageVariant(capa, "large"));
  }
  return origin + "/rm-imports-social.png";
}

// Keep Vite's asset paths and preserve the original storefront head for SPA navigation.
export function productHtml(template: string, origin: string, product: Preview) {
  const title = product.nome + " | RM Imports";
  const description = product.nome + ". Confira as fotos, os tamanhos e o preço na RM Imports.";
  const url = link(origin, product);
  const image = cover(origin, product);
  const fields: Record<string, string> = {
    description, "og:title": title, "og:description": description, "og:type": "product",
    "og:url": url, "og:image": image, "og:image:alt": product.nome,
    "twitter:title": title, "twitter:description": description, "twitter:image": image,
    "twitter:image:alt": product.nome,
  };

  return template
    .replace(/<title>([^<]*)<\/title>/i, (_, original) =>
      `<title data-store-default="${original}">${escape(title)}</title>`)
    .replace(/<link rel="canonical" href="([^"]*)"/, (_, original) =>
      `<link rel="canonical" data-store-default="${original}" href="${escape(url)}"`)
    .replace(/<meta (name|property)="([^"]+)" content="([^"]*)"\s*\/?>/g, (tag, attr, key, original) => {
      if (["og:image:width", "og:image:height", "og:image:type"].includes(key)) return "";
      if (!Object.hasOwn(fields, key)) return tag;
      return `<meta ${attr}="${key}" data-store-default="${original}" content="${escape(fields[key])}" />`;
    });
}
