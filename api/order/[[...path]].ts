import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createClient } from "@supabase/supabase-js";
import { setCorsHeaders } from "../../server/lib/cors.js";
import { normalizeBrazilPhone } from "../../server/lib/checkout.js";
import { saveOrderEdit } from "../../server/lib/save-order-edit.js";
import {
  bearerToken,
  clientIp,
  consumeRateLimit,
  createOrderAccessToken,
  isAdminToken,
  verifyOrderAccessToken,
} from "../../server/lib/security.js";
import { reconcilePendingPayment } from "../../server/lib/payment-reconciliation.js";

const supabaseUrl = process.env.VITE_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const mpAccessToken = process.env.MP_ACCESS_TOKEN;

const supabase = supabaseUrl && serviceRoleKey
  ? createClient(supabaseUrl, serviceRoleKey)
  : null;

const PUBLIC_ORDER_FIELDS = "id,data,hora,itens,total,status,endereco,payment_method,mp_preference_id,pronta_entrega,created_at,telefone_normalizado,cupom_codigo,cupom_desconto";
const ORDER_ID_PATTERN = /^UL-[A-Z2-9]{8}$/;
const PUBLIC_RESPONSE_FIELDS = [
  "id", "data", "hora", "itens", "total", "status", "endereco", "payment_method",
  "mp_preference_id", "pronta_entrega", "created_at", "cupom_codigo", "cupom_desconto", "status_history",
] as const;
const PUBLIC_ADDRESS_FIELDS = [
  "nome", "rua", "numero", "complemento", "bairro", "cidade", "estado", "cep", "telefone", "deliveryMethod",
] as const;
const PUBLIC_STATUS_SOURCES = ["status_transition", "mercado_pago", "store_reported"] as const;
type PublicStatusSource = typeof PUBLIC_STATUS_SOURCES[number];

function isPublicStatusSource(value: unknown): value is PublicStatusSource {
  return typeof value === "string" && (PUBLIC_STATUS_SOURCES as readonly string[]).includes(value);
}

function flattenCandidates(value: unknown): unknown[] {
  return Array.isArray(value) ? value.flatMap(flattenCandidates) : [value];
}

export function resolveOrderPath(rawPath: unknown, url?: string): string | undefined {
  const candidates = flattenCandidates(rawPath)
    .flatMap((value) => typeof value === "string" ? value.split("/") : [])
    .filter(Boolean);
  const urlMatch = url?.match(/\/api\/order\/([^/?#]+)/);
  if (urlMatch) candidates.push(decodeURIComponent(urlMatch[1]));

  return candidates.find((candidate) => candidate === "search" || ORDER_ID_PATTERN.test(candidate))
    ?? candidates.at(-1);
}

function requestedPhone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    return normalizeBrazilPhone(value);
  } catch {
    return null;
  }
}

function publicOrder(order: Record<string, unknown>, accessToken: string) {
  const safe = Object.fromEntries(
    PUBLIC_RESPONSE_FIELDS
      .filter((field) => field in order)
      .map((field) => [field, order[field]]),
  ) as Record<string, unknown>;
  if ("status_history" in safe) {
    safe.status_history = Array.isArray(safe.status_history)
      ? safe.status_history.flatMap((event) => {
        if (!isRecord(event) || typeof event.status !== "string" || typeof event.changed_at !== "string") return [];
        return [{
          status: event.status,
          ...(typeof event.from_status === "string" ? { from_status: event.from_status } : {}),
          changed_at: event.changed_at,
          ...(isPublicStatusSource(event.source) ? { source: event.source } : {}),
        }];
      })
      : [];
  }
  if ("endereco" in safe) {
    const endereco = typeof safe.endereco === "string" ? JSON.parse(safe.endereco) : safe.endereco;
    safe.endereco = isRecord(endereco)
      ? Object.fromEntries(
        PUBLIC_ADDRESS_FIELDS
          .filter((field) => field in endereco)
          .map((field) => [field, endereco[field]]),
      )
      : endereco;
  }
  return {
    ...safe,
    itens: typeof safe.itens === "string" ? JSON.parse(safe.itens) : safe.itens,
    endereco: typeof safe.endereco === "string" ? JSON.parse(safe.endereco) : safe.endereco,
    orderAccessToken: accessToken,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMissingStatusHistoryError(error: unknown): boolean {
  if (!isRecord(error)) return false;
  const code = error.code;
  if (code !== "42703" && code !== 42703 && code !== "PGRST204") return false;
  return [error.message, error.details, String(error)].some(
    (value) => typeof value === "string" && value.includes("status_history"),
  );
}

async function fetchPublicOrder(
  column: "id" | "mp_payment_id",
  value: string,
): Promise<(Record<string, unknown> & { id: string }) | null> {
  if (!supabase) return null;

  const query = (fields: string) => supabase
    .from("pedidos")
    .select(fields)
    .eq(column, value)
    .maybeSingle();

  try {
    let result = await query(`${PUBLIC_ORDER_FIELDS},status_history`);
    let legacy = false;
    if (result.error && isMissingStatusHistoryError(result.error)) {
      legacy = true;
      result = await query(PUBLIC_ORDER_FIELDS);
    }
    const data = result.data as unknown;
    if (result.error || !data || !isRecord(data)) return null;
    if (legacy) {
      const legacyOrder = { ...data };
      delete legacyOrder.status_history;
      return legacyOrder as Record<string, unknown> & { id: string };
    }
    return data as Record<string, unknown> & { id: string };
  } catch {
    return null;
  }
}

async function refreshedOrder(order: Record<string, unknown>) {
  if (!supabase || typeof order.id !== "string") return order;
  const result = await reconcilePendingPayment(supabase, mpAccessToken, order);
  return result === "reload" ? (await fetchPublicOrder("id", order.id)) ?? order : order;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  setCorsHeaders(req, res, "GET, POST, OPTIONS");
  res.setHeader("Cache-Control", "private, no-store");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET" && req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  if (!supabase || !serviceRoleKey) return res.status(500).json({ error: "Serviço indisponível." });
  const ip = clientIp(req.headers, req.socket.remoteAddress);
  if (!await consumeRateLimit(supabase, "order", ip, 30, 60)) {
    return res.status(429).json({ error: "Muitas requisições. Aguarde um momento." });
  }

  const path = resolveOrderPath([req.query.path, req.query.id], req.url);
  const payment = req.query.payment;
  const phone = requestedPhone(req.headers["x-order-phone"] ?? req.query.phone);
  const admin = await isAdminToken(supabase, bearerToken(req.headers.authorization));

  if (req.method === "POST") {
    if (!admin) return res.status(403).json({ error: "Forbidden: admin role required" });
    if (!path || !ORDER_ID_PATTERN.test(path)) return res.status(400).json({ error: "ID do pedido inválido." });

    if (req.body?.action === "editItems") {
      return saveOrderEdit(supabase, path, req.body, res);
    }

    const status = (req.body as { status?: unknown } | null)?.status;
    if (status !== "cancelado" && status !== "reembolsado") {
      return res.status(400).json({ error: "Status final inválido." });
    }

    let result = await supabase.rpc("finalize_order_admin", {
      p_order_id: path,
      p_status: status,
    });
    if (result.error) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      result = await supabase.rpc("finalize_order_admin", {
        p_order_id: path,
        p_status: status,
      });
    }
    if (result.error) {
      console.error("[order] failed to finalize order", {
        code: result.error.code,
        message: result.error.message,
      });
      return res.status(500).json({ error: "Não foi possível finalizar o pedido." });
    }
    return res.status(200).json({ success: true });
  }

  // ── Payment ID search ──
  if (path === "search") {
    if (typeof payment !== "string" || !/^\d{6,30}$/.test(payment)) {
      return res.status(400).json({ error: "Informe um ID de pagamento com 6 a 30 dígitos." });
    }
    if (!phone) return res.status(400).json({ error: "Informe o telefone usado no pedido." });

    const order = await fetchPublicOrder("mp_payment_id", payment);

    if (!order || order.telefone_normalizado !== phone) {
      return res.status(404).json({ error: "Nenhum pedido encontrado com esses dados." });
    }

    return res.status(200).json(publicOrder(order, createOrderAccessToken(order.id, serviceRoleKey)));
  }

  // ── Order ID search ──
  const id = path;
  if (!id) return res.status(400).json({ error: "Informe o ID do pedido." });
  if (!ORDER_ID_PATTERN.test(id)) return res.status(400).json({ error: "ID do pedido inválido." });

  if (admin) {
    const { data: order } = await supabase.from("pedidos").select("*").eq("id", id).single();
    if (!order) return res.status(404).json({ error: "Order not found" });
    const reconciledOrder = await refreshedOrder(order);
    return res.status(200).json({
      ...reconciledOrder,
      itens: typeof reconciledOrder.itens === "string" ? JSON.parse(reconciledOrder.itens) : reconciledOrder.itens,
      endereco: reconciledOrder.endereco ? (typeof reconciledOrder.endereco === "string" ? JSON.parse(reconciledOrder.endereco) : reconciledOrder.endereco) : null,
    });
  }

  const orderTokenHeader = Array.isArray(req.headers["x-order-token"])
    ? req.headers["x-order-token"][0]
    : req.headers["x-order-token"];
  const tokenIsValid = verifyOrderAccessToken(id, orderTokenHeader, serviceRoleKey);
  if (!tokenIsValid && !phone) {
    return res.status(401).json({ error: "Informe o telefone usado no pedido." });
  }

  const order = await fetchPublicOrder("id", id);

  if (!order || (!tokenIsValid && order.telefone_normalizado !== phone)) {
    return res.status(404).json({ error: "Pedido não encontrado." });
  }
  const reconciledOrder = await refreshedOrder(order);
  return res.status(200).json(publicOrder(reconciledOrder, createOrderAccessToken(order.id, serviceRoleKey)));
}
