import type { OrderItem } from "../../src/types.js";
import { calculateServerItemPrice, validateProductVariant, type ServerCheckoutConfig, type ServerProductPricing } from "./checkout.js";

export type EditProduct = ServerProductPricing & {
  id: string; nome: string; temporada: string; feminino: boolean; yupoo_url: string | null;
};

export type ItemEdit = Pick<OrderItem, "productId" | "tamanho" | "genero" | "nomePersonalizado" | "numeroPersonalizado">;

export function itemEdit(item: OrderItem): ItemEdit {
  const { productId, tamanho, genero, nomePersonalizado, numeroPersonalizado } = item;
  return { productId, tamanho, genero, nomePersonalizado, numeroPersonalizado };
}

export function samePrice(item: OrderItem, product: EditProduct, size: string, config: ServerCheckoutConfig) {
  const options = { tamanho: size, personalizado: item.personalizado };
  const paid = Math.round(item.preco * 100);
  const current = calculateServerItemPrice(product, options, config);
  if (Math.round(current.preco * 100) === paid) return true;

  // Orders don't store a campaign ID. Only replay Black Friday if both saved
  // amounts match, including free personalization and any size surcharge.
  if (item.precoBase == null || item.precoBase <= item.preco) return false;
  const offer = calculateServerItemPrice(product, options, { ...config, black_friday: "manual" });
  return Math.round(offer.preco * 100) === paid &&
    Math.round(offer.precoBase * 100) === Math.round(item.precoBase * 100);
}

export function editItem(item: OrderItem, edit: ItemEdit, products: Map<string, EditProduct>, config: ServerCheckoutConfig): OrderItem {
  if (!edit || typeof edit !== "object") throw new Error("Alteração inválida.");
  const changedProduct = edit.productId !== item.productId;
  const changedVariant = changedProduct || edit.genero !== item.genero || edit.tamanho !== item.tamanho;
  const changedPrint = edit.nomePersonalizado !== item.nomePersonalizado || edit.numeroPersonalizado !== item.numeroPersonalizado;
  if (!changedVariant && !changedPrint) return item;
  if (item.prontaEntrega) throw new Error("Não é possível alterar uma peça reservada no estoque.");
  if (changedProduct && item.quantityGroup) throw new Error("A promoção por quantidade exige o mesmo modelo.");
  const next = { ...item };
  if (changedVariant) {
    const product = edit.productId && products.get(edit.productId);
    if (changedProduct && !product) throw new Error("Modelo indisponível.");
    const variant = { tamanho: edit.tamanho, genero: edit.genero, personalizado: item.personalizado };
    validateProductVariant(product || { ...item, id: item.productId, feminino: item.genero === "Feminino" }, variant);
    // Preserve historical promotions when only correcting the original variant.
    if (changedProduct && product) {
      if (!samePrice(item, product, edit.tamanho, config)) throw new Error("O modelo deve ter o mesmo preço da peça original.");
      Object.assign(next, { productId: product.id, nome: product.nome, tipo: product.tipo,
        temporada: product.temporada, yupooUrl: product.yupoo_url ?? "" });
    } else if (edit.tamanho !== item.tamanho && [edit.tamanho, item.tamanho].some(t => t === "G2" || t === "G3")) {
      throw new Error("Este tamanho altera o valor do pedido.");
    }
    Object.assign(next, variant, { feminino: edit.genero === "Feminino" });
  }
  if (changedPrint) {
    if (!item.personalizado) throw new Error("A peça não possui personalização.");
    const name = typeof edit.nomePersonalizado === "string" ? edit.nomePersonalizado.trim().toUpperCase() : "";
    const number = edit.numeroPersonalizado;
    if (!name || name.length > 40 || typeof number !== "string" || !/^\d{1,4}$/.test(number)) {
      throw new Error("Informe o nome e o número da personalização.");
    }
    next.nomePersonalizado = name;
    next.numeroPersonalizado = number;
  }
  return next;
}
