import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'crypto';
import { isR2Configured, uploadToR2 } from '../server/lib/r2.js';
import { bearerToken, clientIp, consumeRateLimit, isAdminToken } from '../server/lib/security.js';
import { fetchImage } from '../server/lib/image-fetch.js';
import { IMAGE_SIZES, galleryUrls, imageReferer, imageVariant, type ImageCache } from '../server/lib/image-variants.js';

const ALLOWED_DOMAINS = [
  "photo.yupoo.com",
  "img.yupoo.com",
  "yupoo.com",
];

const BUCKET = 'images';

const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const supabase = supabaseUrl && serviceRoleKey ? createClient(supabaseUrl, serviceRoleKey) : null;

function urlToKey(url: string): string {
  const hash = createHash('sha256').update(url).digest('hex').slice(0, 24);
  const ext = url.match(/\.(jpg|jpeg|png|webp|gif)/i)?.[1] || 'jpg';
  return `${hash}.${ext}`;
}

/** Cache a single image URL and return the best available URL */
async function cacheImage(url: string, db: NonNullable<typeof supabase>): Promise<string | null> {
  try {
    const source = new URL(url);
    if (source.protocol !== 'https:' || !ALLOWED_DOMAINS.some(d => source.hostname === d || source.hostname.endsWith('.' + d))) return null;
  } catch {
    return null;
  }
  const storageKey = urlToKey(url);

  // Check if already cached in image_cache table
  try {
    const { data, error } = await db
      .from('image_cache')
      .select('storage_key, r2_url')
      .eq('url_hash', storageKey)
      .single();

    if (data && !error) {
      // Prefer R2 URL (zero egress)
      if (data.r2_url) {
        return data.r2_url;
      }
      // Fall back to Supabase Storage URL
      const { data: publicUrlData } = db.storage.from(BUCKET).getPublicUrl(data.storage_key);
      return publicUrlData.publicUrl;
    }
  } catch {
    // Cache miss
  }

  // Fetch from Yupoo and cache
  try {
    const { buffer: bufferData, contentType } = await fetchImage(url, ALLOWED_DOMAINS, {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Referer': imageReferer(url),
    });

    let r2Url: string | null = null;

    // Upload to R2 (zero egress) or fall back to Supabase Storage
    if (isR2Configured()) {
      try {
        r2Url = await uploadToR2(storageKey, bufferData, contentType);
      } catch (err) {
        console.warn('[api/precache] R2 upload failed, falling back to Supabase Storage:', err);
      }
    }

    if (!r2Url) {
      const { error: uploadError } = await db.storage
        .from(BUCKET)
        .upload(storageKey, bufferData, {
          contentType,
          upsert: true,
          cacheControl: 'public, max-age=31536000',
        });

      if (uploadError) {
        console.error('[api/precache] Upload error:', uploadError.message);
        return null;
      }
    }

    // Record in image_cache table
    const { error } = await db
      .from('image_cache')
      .upsert(
        { url_hash: storageKey, storage_key: storageKey, content_type: contentType, r2_url: r2Url },
        { onConflict: 'url_hash' }
      );

    if (error) {
      console.error('[api/precache] Image cache write failed:', error.message);
      return null;
    }
    return r2Url || db.storage.from(BUCKET).getPublicUrl(storageKey).data.publicUrl;
  } catch (err) {
    console.error('[api/precache] Fetch error:', err);
    return null;
  }
}

export const config = { maxDuration: 60 };

const PAGE_SIZE = 100;
const PHOTO_LIMIT = 12;
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
type Cursor = { id: string; index: number };

function missingSizes(source: string, entry: ImageCache) {
  return IMAGE_SIZES.filter(size => {
    const cached = entry[size];
    if (typeof cached !== 'string' || !cached.startsWith('https://')) return true;
    // The old pre-cache could point all three sizes to the same unscaled source.
    return imageVariant(source, size) !== source && cached.endsWith('/' + urlToKey(source));
  });
}

async function fillMissing(source: string, entry: ImageCache, db: NonNullable<typeof supabase>) {
  const requests = new Map<string, Promise<string | null>>();
  const sizes = missingSizes(source, entry);
  const tasks = sizes.map(size => {
    const url = imageVariant(source, size);
    if (!requests.has(url)) requests.set(url, cacheImage(url, db));
    return requests.get(url)!;
  });

  // Do not let an upload stall the whole invocation. Late results may populate
  // image_cache, but can never mutate a product after its gallery was saved.
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const results = await Promise.race([
      Promise.all(tasks),
      new Promise<null>(resolve => { timeout = setTimeout(() => resolve(null), 22_000); }),
    ]);
    results?.forEach((url, i) => {
      if (url) entry[sizes[i]] = url;
    });
    return results?.some(Boolean) ?? false;
  } finally {
    clearTimeout(timeout);
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Reserve time for the last photo and the product write before Vercel's timeout.
  const started = Date.now();
  const signal = AbortSignal.timeout(54_000);
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  if (!supabase) {
    res.status(500).json({ error: "Serviço indisponível." });
    return;
  }

  const db = supabase;
  if (!await isAdminToken(db, bearerToken(req.headers.authorization))) {
    res.status(403).json({ error: "Forbidden" }); return;
  }
  if (!await consumeRateLimit(db, "precache", clientIp(req.headers, req.socket.remoteAddress), 10, 60)) {
    res.setHeader('Retry-After', '60');
    res.status(429).json({ error: "Muitas requisições. Aguarde um momento." }); return;
  }

  const { produtoId, batch, cursor } = req.body ?? {};
  const single = batch !== true;
  if ((single && (typeof produtoId !== 'string' || !UUID.test(produtoId))) ||
      (cursor != null && (typeof cursor.id !== 'string' || !UUID.test(cursor.id) ||
        !Number.isSafeInteger(cursor.index) || cursor.index < 0 || (single && cursor.id !== produtoId)))) {
    res.status(400).json({ error: 'Produto ou cursor inválido.' });
    return;
  }

  let query = db.from('produtos')
    .select('id, imagem_urls, imagem_urls_feminina, cached_image_urls')
    .order('id').limit(single ? 1 : PAGE_SIZE + 1);
  if (single) query = query.eq('id', produtoId);
  else if (cursor) query = query.gte('id', cursor.id);
  const { data: products, error } = await query.abortSignal(signal);
  if (error || !products) {
    res.status(503).json({ error: 'Não foi possível consultar os produtos.' });
    return;
  }
  if (single && !products.length) {
    res.status(404).json({ error: 'Produto não encontrado.' });
    return;
  }

  const totals = { totalCached: 0, totalSkipped: 0, totalFailed: 0 };
  let photos = 0;
  let nextCursor: Cursor | null = null;
  let singleCache: ImageCache[] | undefined;

  for (const [row, product] of products.entries()) {
    const sources = galleryUrls(product);
    const cache: ImageCache[] = sources.map((_, i) => ({ ...product.cached_image_urls?.[i] }));
    const start = cursor?.id === product.id ? cursor.index : 0;
    if (row === PAGE_SIZE || Date.now() - started >= 25_000) {
      nextCursor = { id: product.id, index: start };
      break;
    }
    if (single) singleCache = cache;
    if (!start && sources.every((url, i) => !missingSizes(url, cache[i]).length)) {
      totals.totalSkipped++;
      continue;
    }

    let changed = false;
    for (let index = start; index < sources.length; index++) {
      const url = sources[index];
      if (!missingSizes(url, cache[index]).length) continue;
      if (photos >= PHOTO_LIMIT || Date.now() - started >= 25_000) {
        nextCursor = { id: product.id, index };
        break;
      }
      photos++;
      if (await fillMissing(url, cache[index], db)) changed = true;
    }

    if (changed) {
      // Avoid overwriting a reordered gallery or another worker's cache.
      let write = db.from('produtos').update({ cached_image_urls: cache }).eq('id', product.id);
      for (const field of ['imagem_urls', 'imagem_urls_feminina', 'cached_image_urls'] as const) {
        const value = product[field];
        write = value == null ? write.is(field, null) : write.eq(field, JSON.stringify(value));
      }
      const saved = await write.select('id').abortSignal(signal).maybeSingle();
      if (saved.error || !saved.data) {
        console.error('[api/precache] Product write failed:', product.id, saved.error?.message);
        totals.totalFailed++;
        singleCache = undefined;
        nextCursor = null;
        continue;
      }
    }
    if (nextCursor) break;
    if (sources.some((url, i) => missingSizes(url, cache[i]).length)) totals.totalFailed++;
    else totals.totalCached++;
  }

  res.json({ ...totals, nextCursor, cached_image_urls: singleCache });
}
