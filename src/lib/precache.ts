import type { CachedImageMap } from "../types";
import type { supabase } from "./supabase";

type Cursor = { id: string; index: number };
type Totals = { totalCached: number; totalFailed: number; totalSkipped: number };
type Result = Totals & { nextCursor: Cursor | null; cached_image_urls?: CachedImageMap };
const checkpoint = "rm-precache-progress-v1";

/** A batch may span many serverless requests, including part of a gallery. */
export async function precacheImages(
  db: typeof supabase,
  productId?: string,
  report?: (totals: Totals, paused: boolean) => void,
) {
  let cursor: Cursor | null = null;
  const totals = { totalCached: 0, totalFailed: 0, totalSkipped: 0 };
  if (!productId) {
    try {
      const progress = JSON.parse(sessionStorage.getItem(checkpoint) ?? "null");
      if (progress?.cursor) {
        cursor = progress.cursor;
        Object.assign(totals, progress.totals);
      }
    } catch { /* Storage may be disabled. Saved photos will still be skipped. */ }
  }

  let paused = false;
  while (true) {
    const { data: { session } } = await db.auth.getSession();
    if (!session?.access_token) throw new Error("Não autenticado");
    const response = await fetch("/api/precache", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify(productId ? { produtoId: productId, cursor } : { batch: true, cursor }),
    });
    if (response.status === 429 && !paused) {
      paused = true;
      report?.(totals, true);
      const seconds = Number(response.headers.get("Retry-After")) || 60;
      await new Promise(resolve => setTimeout(resolve, seconds * 1000));
      continue;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    paused = false;
    const page: Result = await response.json();
    totals.totalCached += page.totalCached;
    totals.totalFailed += page.totalFailed;
    totals.totalSkipped += page.totalSkipped;
    if (cursor && cursor.id === page.nextCursor?.id && cursor.index === page.nextCursor.index) {
      throw new Error("O processamento não avançou.");
    }
    cursor = page.nextCursor;
    if (!productId) {
      try {
        if (cursor) sessionStorage.setItem(checkpoint, JSON.stringify({ cursor, totals }));
        else sessionStorage.removeItem(checkpoint);
      } catch { /* Resume in memory when storage is unavailable. */ }
    }
    if (!cursor) return { ...totals, cached_image_urls: page.cached_image_urls };
    report?.(totals, false);
  }
}
