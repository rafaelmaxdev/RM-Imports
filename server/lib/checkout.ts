import { blackFridayPrice, isBlackFridayActive, isPromotionActive } from "./promotions.js";
import { nbaPlayer } from "./nba-jerseys.js";
import { fixedPrint } from "./fixed-print.js";

export interface ServerProductPricing {
  id?: string;
  tipo: string;
  time?: string | null;
  temporada?: string | null;
  preco_customizado?: number | null;
  promocao_tipo?: string | null;
  promocao_valor?: number | null;
}

export interface ServerProductVariantProduct {
  id?: string;
  tipo: string;
  nome?: string;
  feminino: boolean;
}

export interface ServerProductVariantOptions {
  tamanho: string;
  genero: string;
  personalizado: boolean;
}

export interface ServerItemPricingOptions {
  tamanho: string;
  personalizado: boolean;
  prontaEntrega?: boolean;
}

export interface ServerTeamPromotion {
  tipo: string;
  valor?: number | null;
  preco?: number | null;
  ends_at?: string | null;
}

export interface ServerCheckoutConfig {
  precos_base?: Record<string, number>;
  precos_promocao?: Record<string, number>;
  promocao_ativa?: Record<string, boolean>;
  desconto_global?: number | null;
  desconto_global_ends_at?: string | null;
  black_friday?: string | null;
  promocoes_time?: Record<string, ServerTeamPromotion>;
  pronta_entrega_markup?: number | null;
  ano_temporada_lancamento?: number;
  desconto_temporada_anterior?: Record<string, number>;
}

const TAMANHOS = ["P", "M", "G", "GG", "G1", "G2", "G3"];
const TAMANHOS_FEMININA = ["P", "M", "G", "GG"];
const TAMANHOS_POR_TIPO: Record<string, string[]> = {
  Torcedor: ["P", "M", "G", "GG", "G1", "G2", "G3"],
  "Manga Longa Torcedor": ["P", "M", "G", "GG", "G1"],
  "Manga Longa Jogador": ["P", "M", "G", "GG", "G1", "G2", "G3"],
  "Manga Longa Retrô": ["P", "M", "G", "GG", "G1"],
  Goleiro: ["P", "M", "G", "GG", "G1"],
  Jogador: ["P", "M", "G", "GG", "G1", "G2", "G3"],
  Retrô: ["P", "M", "G", "GG", "G1"],
  Treinamento: ["P", "M", "G", "GG", "G1"],
  NBA: ["P", "M", "G", "GG", "G1"],
  Polo: ["P", "M", "G", "GG"],
};

export const INVALID_PRODUCT_VARIANT_MESSAGE = "Tamanho, modelo ou personalização indisponível para este produto.";
export const PROMOTION_COUPON_ERROR = "Cupons não podem ser combinados com produtos em promoção. Remova o cupom ou os produtos promocionais para continuar.";

export const PRECO_PERSONALIZACAO_BASE = 20;

export function precoPersonalizacao(tipo: string): number {
  return tipo === "Torcedor" ? PRECO_PERSONALIZACAO_BASE : 25;
}

export function validateProductVariant(
  product: ServerProductVariantProduct,
  options: ServerProductVariantOptions,
): void {
  if (
    !product ||
    typeof product.tipo !== "string" ||
    typeof product.feminino !== "boolean" ||
    !options ||
    typeof options.tamanho !== "string" ||
    typeof options.genero !== "string" ||
    typeof options.personalizado !== "boolean"
  ) {
    throw new Error(INVALID_PRODUCT_VARIANT_MESSAGE);
  }

  const validGender = options.genero === "Masculino" || options.genero === "Feminino";
  const availableSizes = options.genero === "Feminino"
    ? product.feminino ? TAMANHOS_FEMININA : []
    : TAMANHOS_POR_TIPO[product.tipo] ?? TAMANHOS;

  if (
    !validGender ||
    !availableSizes.includes(options.tamanho) ||
    (options.personalizado && (product.tipo === "Polo" || nbaPlayer(product) || fixedPrint(product.id)))
  ) {
    throw new Error(INVALID_PRODUCT_VARIANT_MESSAGE);
  }
}

const VALID_DDDS = new Set([
  "11", "12", "13", "14", "15", "16", "17", "18", "19",
  "21", "22", "24", "27", "28",
  "31", "32", "33", "34", "35", "37", "38",
  "41", "42", "43", "44", "45", "46", "47", "48", "49",
  "51", "53", "54", "55",
  "61", "62", "63", "64", "65", "66", "67", "68", "69",
  "71", "73", "74", "75", "77", "79",
  "81", "82", "83", "84", "85", "86", "87", "88", "89",
  "91", "92", "93", "94", "95", "96", "97", "98", "99",
]);

export function normalizeBrazilPhone(value: string): string {
  if (typeof value !== "string") throw new Error("Telefone inválido");

  const digits = value.replace(/\D/g, "");
  if (!digits) throw new Error("Telefone inválido");

  const normalized = digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
  const ddd = normalized.slice(2, 4);

  if (!/^55\d{2}\d{8,9}$/.test(normalized) || !VALID_DDDS.has(ddd)) {
    throw new Error("Telefone inválido");
  }

  return normalized;
}

export function isValidDeliveryCep(value: string): boolean {
  return /^\d{5}-?\d{3}$/.test(value.trim()) && value.replace("-", "").trim() !== "00000000";
}

function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

export function hasPromotionalDiscount(
  items: readonly { preco: number; precoBase?: number }[],
): boolean {
  return items.some((item) => roundCents(item.preco) < roundCents(item.precoBase ?? item.preco));
}

export function limitarDescontoCupom(descontoSolicitado: number, subtotal: number, subtotalBase: number): number {
  const sobra = roundCents(Math.max(0, subtotalBase * 0.20 - (subtotalBase - subtotal)));
  return Math.min(roundCents(Math.max(0, descontoSolicitado)), sobra);
}

function configuredPositiveNumber(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function configuredMarkup(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function isValidDiscountPercentage(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 100;
}

function getServerSeasonalBasePrice(
  tipo: string,
  basePrice: number,
  temporada: string | null | undefined,
  config: ServerCheckoutConfig,
): number {
  const primeiroAno = typeof temporada === "string" ? temporada.match(/\d{4}/)?.[0] : undefined;
  const desconto = config.desconto_temporada_anterior?.[tipo];

  if (
    tipo.includes("Retrô") ||
    primeiroAno === undefined ||
    typeof config.ano_temporada_lancamento !== "number" ||
    !Number.isFinite(config.ano_temporada_lancamento) ||
    Number(primeiroAno) >= config.ano_temporada_lancamento ||
    typeof desconto !== "number" ||
    !Number.isFinite(desconto) ||
    desconto <= 0 ||
    desconto >= 100
  ) {
    return basePrice;
  }

  return roundCents(basePrice * (1 - desconto / 100));
}

function basePriceFor(product: ServerProductPricing, config: ServerCheckoutConfig): number {
  return getServerSeasonalBasePrice(
    product.tipo,
    configuredPositiveNumber(config.precos_base?.[product.tipo]) ?? 89.90,
    product.temporada,
    config,
  );
}

export function calculateServerItemPrice(
  product: ServerProductPricing,
  options: ServerItemPricingOptions,
  config: ServerCheckoutConfig,
  now = Date.now(),
): { preco: number; precoBase: number } {
  const basePrice = basePriceFor(product, config);
  const customPrice = configuredPositiveNumber(product.preco_customizado);
  const sizeMarkup = options.tamanho === "G2" ? 10 : options.tamanho === "G3" ? 20 : 0;
  const peMarkup = options.prontaEntrega ? configuredMarkup(config.pronta_entrega_markup) : 0;
  const print = fixedPrint(product.id);
  if (isBlackFridayActive(config.black_friday, now)) {
    const base = product.promocao_tipo !== "novo_preco" ? customPrice ?? basePrice : basePrice;
    return {
      preco: roundCents(blackFridayPrice(base) + sizeMarkup + peMarkup),
      precoBase: roundCents(base + sizeMarkup + peMarkup + (print?.price ?? 0)),
    };
  }
  let unitPrice = basePrice;
  let priceBase = basePrice;
  let resolved = false;

  // Keep the same priority as getPrecoProduto: individual, custom, team,
  // category, then global promotion.
  if (product.promocao_tipo === "porcentagem" && isValidDiscountPercentage(product.promocao_valor)) {
    unitPrice = roundCents(basePrice - basePrice * (product.promocao_valor / 100));
    resolved = true;
  } else if (product.promocao_tipo === "novo_preco" && customPrice !== null) {
    unitPrice = customPrice;
    resolved = true;
  } else if (product.promocao_tipo === "leve_pague" || product.promocao_tipo === "leve_3_pague_2") {
    // The quantity-dependent discount is applied by the cart, not per unit.
    resolved = true;
  }

  if (!resolved && customPrice !== null) {
    if (customPrice < basePrice) {
      unitPrice = customPrice;
    } else {
      unitPrice = customPrice;
      priceBase = customPrice;
    }
    resolved = true;
  }

  const teamPromotion = product.time ? config.promocoes_time?.[product.time] : undefined;
  if (!resolved && isPromotionActive(teamPromotion?.ends_at, now) && teamPromotion?.tipo === "porcentagem" && isValidDiscountPercentage(teamPromotion.valor)) {
    unitPrice = roundCents(basePrice - basePrice * (teamPromotion.valor / 100));
    resolved = true;
  } else if (!resolved && isPromotionActive(teamPromotion?.ends_at, now) && teamPromotion?.tipo === "novo_preco") {
    const teamPrice = configuredPositiveNumber(teamPromotion.preco);
    if (teamPrice !== null) {
      unitPrice = teamPrice;
      resolved = true;
    }
  }

  if (!resolved && config.promocao_ativa?.[product.tipo]) {
    unitPrice = configuredPositiveNumber(config.precos_promocao?.[product.tipo]) ?? basePrice;
    resolved = true;
  }

  if (!resolved && isPromotionActive(config.desconto_global_ends_at, now) && isValidDiscountPercentage(config.desconto_global)) {
    unitPrice = roundCents(basePrice - basePrice * (config.desconto_global / 100));
  }

  if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
    unitPrice = basePrice;
  }

  const personalizationMarkup = print?.price ?? (options.personalizado ? precoPersonalizacao(product.tipo) : 0);
  const addOns = sizeMarkup + personalizationMarkup + peMarkup;
  const fallbackPrice = roundCents(89.90 + addOns);
  const price = roundCents(unitPrice + addOns);
  const basePriceWithAddOns = roundCents(priceBase + addOns);

  return {
    preco: Number.isFinite(price) && price > 0 ? price : fallbackPrice,
    precoBase: Number.isFinite(basePriceWithAddOns) && basePriceWithAddOns > 0 ? basePriceWithAddOns : fallbackPrice,
  };
}

type CartPrice = { preco: number; precoBase: number; quantityGroup?: 2 | 3; groupComplete?: boolean };

/** Rebuild each line from the catalog, even when a saved cart already contains a discount. */
export function calculateCartPrices(
  items: readonly (ServerItemPricingOptions & { productId: string })[],
  products: ReadonlyMap<string, ServerProductPricing>,
  config: ServerCheckoutConfig,
  now = Date.now(),
): (CartPrice | null)[] {
  const pending = new Map<string, CartPrice[]>();
  const blackFriday = isBlackFridayActive(config.black_friday, now);
  return items.map((item) => {
    const product = products.get(item.productId);
    if (!product) return null;
    const price: CartPrice = calculateServerItemPrice(product, item, config, now);
    const quantityGroup = product.promocao_tipo === "leve_pague" ? 2
      : product.promocao_tipo === "leve_3_pague_2" ? 3 : null;
    if (blackFriday || !quantityGroup) return price;

    price.quantityGroup = quantityGroup;
    const group = pending.get(item.productId) ?? [];
    group.push(price);
    if (group.length === quantityGroup) {
      // Keep the add-ons and identify every member for later order edits, including the paid units.
      price.preco = roundCents(price.preco - basePriceFor(product, config));
      for (const member of group) member.groupComplete = true;
      pending.delete(item.productId);
    } else {
      pending.set(item.productId, group);
    }
    return price;
  });
}
