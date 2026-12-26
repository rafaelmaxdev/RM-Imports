import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createClient } from "@supabase/supabase-js";
import { bearerToken, checkAdminToken } from "../server/lib/security.js";
import { reconcilePendingPayment } from "../server/lib/payment-reconciliation.js";
import { PAYMENT_WINDOW_MS } from "../server/lib/payment-window.js";

const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const supabase = serviceRoleKey && supabaseUrl ? createClient(supabaseUrl, serviceRoleKey) : null;

async function autoCancelExpiredOrders(db: NonNullable<typeof supabase>) {
  const cutoff = new Date(Date.now() - PAYMENT_WINDOW_MS).toISOString();
  const { data: expired, error } = await db
    .from("pedidos")
    .select("id,status,total")
    .eq("status", "pendente")
    .is("mp_payment_id", null)
    .lt("created_at", cutoff);
  if (error) throw error;

  const counts = { cancelled: 0, deferred: 0 };
  for (let i = 0; i < expired.length; i += 4) {
    await Promise.all(expired.slice(i, i + 4).map(async (order) => {
      const result = await reconcilePendingPayment(db, process.env.MP_ACCESS_TOKEN, order);
      if (result === "reload") return;
      if (result === "defer") {
        counts.deferred++;
        return;
      }
      const { data, error } = await db.rpc("expire_pending_order", { p_order_id: order.id });
      if (error) throw error;
      if (data === true) counts.cancelled++;
    }));
  }
  if (counts.deferred) console.warn("[check-admin] deferred pending orders", counts.deferred);
  return counts;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!supabase) return res.status(500).json({ error: "Serviço indisponível." });
  const action = typeof req.query.action === "string" ? req.query.action : null;

  if (action === "cancel") {
    if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret || bearerToken(req.headers.authorization) !== cronSecret) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    if (!process.env.MP_ACCESS_TOKEN) return res.status(503).json({ error: "Conciliação indisponível." });
    try {
      return res.status(200).json(await autoCancelExpiredOrders(supabase));
    } catch {
      console.error("[check-admin] expired order processing failed");
      return res.status(500).json({ error: "Não foi possível processar os pedidos vencidos." });
    }
  }

  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  try {
    const { status, isAdmin } = await checkAdminToken(supabase, bearerToken(req.headers.authorization));
    return res.status(status).json({ isAdmin });
  } catch {
    return res.status(503).json({ error: "Não foi possível verificar o acesso." });
  }
}
