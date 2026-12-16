import type { VercelResponse } from "@vercel/node";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isDeepStrictEqual } from "node:util";
import type { OrderItem } from "../../src/types.js";
import { buildConfig } from "./checkout-config.js";
import { editItem, type EditProduct, type ItemEdit } from "./order-edit.js";

export async function saveOrderEdit(db: SupabaseClient, id: string,
  body: { original: OrderItem[]; edits: ItemEdit[]; status: string }, res: VercelResponse) {
  const conflict = () => res.status(409).json({ error: "O pedido mudou. Atualize a lista e revise as alterações." });
  const failure = () => res.status(500).json({ error: "Não foi possível salvar o pedido. Tente novamente." });
  const { data: order, error } = await db.from("pedidos").select("itens,status,reposicao").eq("id", id).maybeSingle();
  if (error) return failure();
  if (!order || order.status !== body.status || order.reposicao ||
      !["pendente", "pago", "enviado_fornecedor", "em_producao", "a_caminho", "em_estoque", "em_entrega"].includes(order.status)) return conflict();
  const original: OrderItem[] = typeof order.itens === "string" ? JSON.parse(order.itens) : order.itens;
  if (!isDeepStrictEqual(original, body.original)) return conflict();
  if (!Array.isArray(body.edits) || body.edits.length !== original.length) {
    return res.status(400).json({ error: "A quantidade de peças deve permanecer igual." });
  }

  const ids = [...new Set(body.edits.map(e => e?.productId).filter((v): v is string => typeof v === "string"))];
  const [catalog, settings] = await Promise.all([
    ids.length ? db.from("produtos").select("id,nome,tipo,time,temporada,feminino,yupoo_url,preco_customizado,promocao_tipo,promocao_valor").in("id", ids)
      : { data: [], error: null },
    db.from("loja_config").select("key,value"),
  ]);
  if (catalog.error || settings.error) return failure();
  const products = new Map<string, EditProduct>(catalog.data.map(p => [p.id, p]));
  const config = buildConfig(settings.data);
  let itens: OrderItem[];
  try {
    itens = original.map((item, i) => editItem(item, body.edits[i], products, config));
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : "Alteração inválida." });
  }
  if (isDeepStrictEqual(itens, original)) return res.status(400).json({ error: "Nenhuma alteração para salvar." });
  const result = await db.from("pedidos").update({ itens }).eq("id", id)
    .eq("status", order.status).eq("itens", JSON.stringify(order.itens)).select("itens").maybeSingle();
  if (result.error) return failure();
  if (!result.data) return conflict();
  return res.status(200).json({ itens: result.data.itens });
}
