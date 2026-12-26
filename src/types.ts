import { blackFridayPrice, BLACK_FRIDAY_DISCOUNT, isBlackFridayActive, isPromotionActive } from "../server/lib/promotions.js";
import { fixedPrint } from "../server/lib/fixed-print.js";
import { imageVariant } from "../server/lib/image-variants.js";
import { precoPersonalizacao } from "../server/lib/checkout.js";
export { PRECO_PERSONALIZACAO_BASE, precoPersonalizacao } from "../server/lib/checkout.js";

export interface CartItem {
  productId: string;
  nome: string;
  imagemUrl: string;
  yupooUrl: string;
  tipo: string;
  temporada: string;
  tamanho: string;
  genero: string;
  personalizado: boolean;
  nomePersonalizado?: string;
  numeroPersonalizado?: string;
  preco: number;
  precoBase: number;       // Total price without any discount (base + add-ons)
  feminino: boolean;
  prontaEntrega?: boolean; // True when buying from stock
  peMarkup?: number;       // PE markup value used when added to cart
  cachedImageUrls?: CachedImageMap | null;
  precoIncluiEstampaFixa?: boolean;
  blackFriday?: boolean;
  quantityGroup?: 2 | 3;
}

export interface OrderItem {
  productId?: string;
  nome: string;
  tipo: string;
  temporada: string;
  tamanho: string;
  genero: string;
  personalizado: boolean;
  nomePersonalizado?: string;
  numeroPersonalizado?: string;
  preco: number;
  precoBase?: number;      // Total price without any discount (base + add-ons); optional for backward compat
  quantityGroup?: 2 | 3;   // Only set for paid and free members of a completed offer
  yupooUrl: string;
  feminino: boolean;
  prontaEntrega?: boolean;
  peMarkup?: number;
}

export interface OrderAddress {
  nome: string;
  rua: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  estado: string;
  cep: string;
  telefone: string;
  email?: string;
  cpf?: string;
  deliveryMethod: "entrega" | "retirada" | "venda_direta";
}

export type PaymentMethod = "pix" | "credit_card" | "debit_card";

export interface Order {
  id: string;
  data: string;
  hora: string;
  itens: OrderItem[];
  total: number;
  status: "pendente" | "pago" | "enviado_fornecedor" | "em_producao" | "a_caminho" | "em_estoque" | "em_entrega" | "entregue" | "cancelado" | "reembolsado";
  endereco?: OrderAddress;
  payment_method?: PaymentMethod;
  mp_preference_id?: string;
  mp_payment_id?: string;
  admin_order?: boolean;
  admin_payment_exempt?: boolean;
  pronta_entrega?: boolean;
  reposicao?: boolean;
  cupom_codigo?: string;
  cupom_desconto?: number;
  telefone_normalizado?: string;
  cupom_id?: string;
  influenciador_handle?: string;
  rev_share_percentual?: number;
  valor_base_comissao?: number;
  comissao_calculada?: number;
  credit_release_period?: string;
  created_at?: string;
  orderAccessToken?: string;
  status_history?: OrderStatusEvent[];
}

export interface OrderStatusEvent {
  status: Order["status"];
  from_status?: Order["status"];
  changed_at: string;
  source?: "status_transition" | "mercado_pago" | "store_reported";
}

export interface EstoqueItem {
  id: string;
  produto_id: string;
  tamanho: string;
  quantidade: number;
  personalizado: boolean;
  nome_personalizado?: string | null;
  numero_personalizado?: string | null;
  feminino: boolean;
  custo?: number | null;
  created_at: string;
  // Joined from produtos
  produto_nome?: string;
  produto_imagem?: string;
  produto_imagens_femininas?: string[];
  produto_tipo?: string;
  produto_time?: string;
  produto_liga?: string;
  produto_temporada?: string;
  produto_cached_image_urls?: CachedImageMap | null;
}

export const PRECOS_BASE: Record<string, number> = {
  "Torcedor": 129.90,
  "Jogador": 169.90,
  "Retrô": 169.90,
  "Manga Longa Torcedor": 159.90,
  "Manga Longa Jogador": 169.90,
  "Manga Longa Retrô": 169.90,
  "Goleiro": 129.90,
  "Treinamento": 139.90,
  "Polo": 139.90,
  "NBA": 189.90,
};

export interface LojaConfig {
  precos_base: Record<string, number>;
  precos_promocao: Record<string, number>;
  promocao_ativa: Record<string, boolean>;
  desconto_global?: number | null;
  desconto_global_ends_at?: string | null;
  desconto_global_nome?: string | null;
  black_friday?: string | null;
  promocoes_time?: Record<string, { tipo: string; valor: number | null; preco: number | null; ends_at?: string | null; nome?: string | null; substituir_nome_time?: boolean }>;
  pronta_entrega_markup: number;
  custo_base: Record<string, number>;
  personalizacao_custo: Record<string, number>;
  ano_temporada_lancamento: number;
  desconto_temporada_anterior: Record<string, number>;
}

export const DEFAULT_CONFIG: LojaConfig = {
  precos_base: {
    "Torcedor": 149.90,
    "Jogador": 169.90,
    "Retrô": 169.90,
    "Manga Longa Torcedor": 159.90,
    "Manga Longa Jogador": 169.90,
    "Manga Longa Retrô": 169.90,
    "Goleiro": 149.90,
    "Treinamento": 149.90,
    "Polo": 139.90,
    "NBA": 189.90,
  },
  precos_promocao: {
    "Torcedor": 109.90,
    "Jogador": 139.90,
    "Retrô": 149.90,
    "Manga Longa Torcedor": 139.90,
    "Manga Longa Jogador": 149.90,
    "Manga Longa Retrô": 149.90,
    "Goleiro": 109.90,
    "Treinamento": 119.90,
    "Polo": 119.90,
    "NBA": 169.90,
  },
  promocao_ativa: {
    "Torcedor": false,
    "Jogador": false,
    "Retrô": false,
    "Manga Longa Torcedor": false,
    "Manga Longa Jogador": false,
    "Manga Longa Retrô": false,
    "Goleiro": false,
    "Treinamento": false,
    "Polo": false,
    "NBA": false,
  },
  desconto_global: null,
  desconto_global_ends_at: null,
  desconto_global_nome: null,
  promocoes_time: {},
  pronta_entrega_markup: 20,
  ano_temporada_lancamento: 2026,
  desconto_temporada_anterior: {
    "Torcedor": 6.671,
    "Jogador": 5.266,
    "Retrô": 0,
    "Manga Longa Torcedor": 0,
    "Manga Longa Jogador": 0,
    "Manga Longa Retrô": 0,
    "Goleiro": 0,
    "Treinamento": 0,
    "Polo": 0,
    "NBA": 0,
  },
  custo_base: {
    "Torcedor": 8.50,
    "Jogador": 12,
    "Retrô": 13,
    "Manga Longa Torcedor": 14,
    "Manga Longa Jogador": 17,
    "Manga Longa Retrô": 17,
    "Goleiro": 0,
    "Treinamento": 0,
    "Polo": 0,
    "NBA": 0,
  },
  personalizacao_custo: {
    "Torcedor": 2,
    "Jogador": 3,
  },
};

export const TIPOS_CATEGORIA = ["Torcedor", "Jogador", "Retrô", "Manga Longa Torcedor", "Manga Longa Jogador", "Manga Longa Retrô", "Goleiro", "Treinamento", "Polo", "NBA"] as const;

export type PromocaoTipo = "porcentagem" | "novo_preco" | "leve_pague" | "leve_3_pague_2" | null;

/** Tipos que NÃO permitem personalização (nome/número) */
export const TIPOS_SEM_PERSONALIZACAO = ["Polo"];

export interface PromocaoInfo {
  base: number;
  promo: number | null;
  emPromocao: boolean;
  promocaoTipo: PromocaoTipo;
  promocaoValor: number | null;
  badge: string | null;
  discountLabel: string | null;
  endsAt?: string | null;
}

function getPrecoBaseSazonal(
  tipo: string,
  basePrice: number,
  config: LojaConfig,
  temporada?: string,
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

  return Math.round((basePrice * (1 - desconto / 100)) * 100) / 100;
}

export function getPrecoProduto(
  tipo: string,
  config: LojaConfig,
  precoCustomizado?: number | null,
  promocaoTipo?: PromocaoTipo,
  promocaoValor?: number | null,
  time?: string,
  temporada?: string,
  produtoId?: string,
): PromocaoInfo {
  const preco = getPrecoProdutoSemEstampa(tipo, config, precoCustomizado, promocaoTipo, promocaoValor, time, temporada);
  const estampa = fixedPrint(produtoId);
  if (!estampa) return preco;

  return {
    ...preco,
    base: Math.round((preco.base + estampa.price) * 100) / 100,
    promo: preco.promo === null || isBlackFridayActive(config.black_friday)
      ? preco.promo
      : Math.round((preco.promo + estampa.price) * 100) / 100,
  };
}

function getPrecoProdutoSemEstampa(
  tipo: string,
  config: LojaConfig,
  precoCustomizado?: number | null,
  promocaoTipo?: PromocaoTipo,
  promocaoValor?: number | null,
  time?: string,
  temporada?: string,
): PromocaoInfo {
  const basePrice = getPrecoBaseSazonal(tipo, config.precos_base[tipo] ?? 89.90, config, temporada);

  if (isBlackFridayActive(config.black_friday)) {
    const base = promocaoTipo !== "novo_preco" && precoCustomizado != null && Number.isFinite(precoCustomizado) && precoCustomizado > 0
      ? precoCustomizado : basePrice;
    return {
      base,
      promo: blackFridayPrice(base),
      emPromocao: true,
      promocaoTipo: "porcentagem",
      promocaoValor: BLACK_FRIDAY_DISCOUNT,
      badge: "PROMO",
      discountLabel: `${BLACK_FRIDAY_DISCOUNT}% OFF`,
      endsAt: config.black_friday === "manual" ? null : config.black_friday,
    };
  }

  // 1. Individual product promo takes priority
  if (promocaoTipo === "porcentagem" && promocaoValor) {
    const desconto = basePrice * (promocaoValor / 100);
    const promoPrice = Math.round((basePrice - desconto) * 100) / 100;
    return {
      base: basePrice,
      promo: promoPrice,
      emPromocao: true,
      promocaoTipo,
      promocaoValor,
      badge: "PROMO",
      discountLabel: `${promocaoValor}% OFF`,
    };
  }

  if (promocaoTipo === "novo_preco" && precoCustomizado != null) {
    const discountPercent = Math.round(((basePrice - precoCustomizado) / basePrice) * 100);
    return {
      base: basePrice,
      promo: precoCustomizado,
      emPromocao: true,
      promocaoTipo,
      promocaoValor: null,
      badge: "PROMO",
      discountLabel: `${discountPercent}% OFF`,
    };
  }

  if (promocaoTipo === "leve_pague") {
    return {
      base: basePrice,
      promo: null,
      emPromocao: true,
      promocaoTipo,
      promocaoValor: null,
      badge: "PROMO",
      discountLabel: "Leve 2, pague 1",
    };
  }

  if (promocaoTipo === "leve_3_pague_2") {
    return {
      base: basePrice,
      promo: null,
      emPromocao: true,
      promocaoTipo,
      promocaoValor: null,
      badge: "PROMO",
      discountLabel: "Leve 3, pague 2",
    };
  }

  // 2. Custom price overrides category/team/global promos
  if (precoCustomizado != null && precoCustomizado < basePrice) {
    const discountPercent = Math.round(((basePrice - precoCustomizado) / basePrice) * 100);
    return {
      base: basePrice,
      promo: precoCustomizado,
      emPromocao: true,
      promocaoTipo: null,
      promocaoValor: null,
      badge: "PROMO",
      discountLabel: discountPercent > 0 ? `${discountPercent}% OFF` : null,
    };
  }

  if (precoCustomizado != null) {
    return {
      base: precoCustomizado,
      promo: null,
      emPromocao: false,
      promocaoTipo: null,
      promocaoValor: null,
      badge: null,
      discountLabel: null,
    };
  }

  // 3. Team-level promo
  if (time && config.promocoes_time?.[time]) {
    const teamPromo = config.promocoes_time[time];
    if (isPromotionActive(teamPromo.ends_at) && teamPromo.tipo === "porcentagem" && teamPromo.valor) {
      const desconto = basePrice * (teamPromo.valor / 100);
      const promoPrice = Math.round((basePrice - desconto) * 100) / 100;
      return {
        base: basePrice,
        promo: promoPrice,
        emPromocao: true,
        promocaoTipo: "porcentagem",
        promocaoValor: teamPromo.valor,
        badge: "PROMO",
        discountLabel: `${teamPromo.valor}% OFF`,
        endsAt: teamPromo.ends_at ?? null,
      };
    }
    if (isPromotionActive(teamPromo.ends_at) && teamPromo.tipo === "novo_preco" && teamPromo.preco != null) {
      const discountPercent = Math.round(((basePrice - teamPromo.preco) / basePrice) * 100);
      return {
        base: basePrice,
        promo: teamPromo.preco,
        emPromocao: true,
        promocaoTipo: "novo_preco",
        promocaoValor: null,
        badge: "PROMO",
        discountLabel: `${discountPercent}% OFF`,
        endsAt: teamPromo.ends_at ?? null,
      };
    }
  }

  // 4. Category-level promo
  const emPromocao = config.promocao_ativa[tipo] ?? false;
  if (emPromocao) {
    const promo = config.precos_promocao[tipo] ?? basePrice;
    const discountPercent = Math.round(((basePrice - promo) / basePrice) * 100);
    return {
      base: basePrice,
      promo,
      emPromocao: true,
      promocaoTipo: null,
      promocaoValor: null,
      badge: "PROMO",
      discountLabel: `${discountPercent}% OFF`,
    };
  }

  // 5. Global site-wide discount
  if (isPromotionActive(config.desconto_global_ends_at) && config.desconto_global && config.desconto_global > 0) {
    const desconto = basePrice * (config.desconto_global / 100);
    const promoPrice = Math.round((basePrice - desconto) * 100) / 100;
    return {
      base: basePrice,
      promo: promoPrice,
      emPromocao: true,
      promocaoTipo: "porcentagem",
      promocaoValor: config.desconto_global,
      badge: "PROMO",
      discountLabel: `${config.desconto_global}% OFF`,
      endsAt: config.desconto_global_ends_at ?? null,
    };
  }

  return {
    base: basePrice,
    promo: null,
    emPromocao: false,
    promocaoTipo: null,
    promocaoValor: null,
    badge: null,
    discountLabel: null,
  };
}

export interface Cupom {
  id: string;
  codigo: string;
  tipo: "porcentagem" | "fixo";
  valor: number;
  desconto_maximo: number | null;
  uso_maximo: number | null;
  usos_atuais: number;
  valor_minimo_pedido: number | null;
  data_expiracao: string | null;
  ativo: boolean;
  created_at: string;
  // Optional for coupons created before the influencer configuration existed.
  uso_unico_por_cliente?: boolean;
  telefones_sem_limite?: string[];
  influenciador?: boolean;
  influenciador_handle?: string | null;
  rev_share_percentual?: number | null;
  observacao_interna?: string | null;
}

export const ADICIONAL_TAMANHO: Record<string, number> = {
  "G2": 10.00,
  "G3": 20.00,
};

/** Tamanhos exibidos para o cliente (modelo brasileiro) */
export const TAMANHOS = ["P", "M", "G", "GG", "G1", "G2", "G3"];

/** Tamanhos disponíveis por tipo de produto */
export const TAMANHOS_POR_TIPO: Record<string, string[]> = {
  "Torcedor": ["P", "M", "G", "GG", "G1", "G2", "G3"],
  "Manga Longa Torcedor": ["P", "M", "G", "GG", "G1"],
  "Manga Longa Jogador": ["P", "M", "G", "GG", "G1", "G2", "G3"],
  "Manga Longa Retrô": ["P", "M", "G", "GG", "G1"],
  "Goleiro": ["P", "M", "G", "GG", "G1"],
  "Jogador": ["P", "M", "G", "GG", "G1", "G2", "G3"],
  "Retrô": ["P", "M", "G", "GG", "G1"],
  "Treinamento": ["P", "M", "G", "GG", "G1"],
  "NBA": ["P", "M", "G", "GG", "G1"],
  "Polo": ["P", "M", "G", "GG"],
};

/** Tamanhos da versão feminina */
export const TAMANHOS_FEMININA = ["P", "M", "G", "GG"];

/** Retorna tamanhos disponíveis para o tipo e gênero do produto */
export function tamanhosDisponiveis(tipo: string, feminino: boolean): string[] {
  if (feminino) return TAMANHOS_FEMININA;
  return TAMANHOS_POR_TIPO[tipo] ?? TAMANHOS;
}

/** Mapeamento de tamanho BR → internacional para envio ao fornecedor */
export const TAMANHO_FORNECEDOR: Record<string, string> = {
  "P": "S",
  "M": "M",
  "G": "L",
  "GG": "XL",
  "G1": "2XL",
  "G2": "3XL",
  "G3": "4XL",
};

/** Exibe tamanho no formato brasileiro para o cliente */
export function tamanhoCliente(tamanhoInternacional: string): string {
  const map: Record<string, string> = {
    "S": "P",
    "M": "M",
    "L": "G",
    "XL": "GG",
    "2XL": "G1",
    "3XL": "G2",
    "4XL": "G3",
  };
  return map[tamanhoInternacional] || tamanhoInternacional;
}

export const FABRICANTES = ["Nike", "Adidas", "Puma", "New Balance", "Umbro", "Kappa", "Joma", "Outro"];

export const WHATSAPP_NUMBER = import.meta.env.VITE_WHATSAPP_NUMBER || "5511999999999";
export const WHATSAPP_SUPPORT = import.meta.env.VITE_WHATSAPP_SUPPORT || "5511999999999";

export function gerarId(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let result = "UL-";
  for (let i = 0; i < 8; i++) {
    result += chars.charAt(bytes[i] % chars.length);
  }
  return result;
}

export function calcularPreco(
  tipo: string,
  tamanho: string,
  personalizado: boolean,
  config?: LojaConfig,
  precoCustomizado?: number | null,
  promocaoTipo?: PromocaoTipo,
  promocaoValor?: number | null,
  time?: string,
  temporada?: string,
): number {
  const { promo, base } = getPrecoProduto(tipo, config ?? DEFAULT_CONFIG, precoCustomizado, promocaoTipo, promocaoValor, time, temporada);
  let preco = promo ?? base;
  if (ADICIONAL_TAMANHO[tamanho]) preco += ADICIONAL_TAMANHO[tamanho];
  if (personalizado && !isBlackFridayActive(config?.black_friday)) preco += precoPersonalizacao(tipo);
  return Math.round(preco * 100) / 100;
}

export function formatarMoeda(valor: number): string {
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/** @deprecated Use formatarMoeda instead */
export const formatarPreco = formatarMoeda;

export function montarMensagemPagamento(order: Order): string {
  let msg = `*RM Imports - Pedido ${order.id}*\n`;
  msg += `Data: ${order.data} às ${order.hora}\n\n`;
  msg += `*Resumo do Pedido:*\n`;

  order.itens.forEach((item, i) => {
    msg += `\n*${i + 1}. ${item.nome}*`;
    if (item.prontaEntrega) msg += ` 📦 PE`;
    msg += `\n`;
    msg += `   • Tamanho: ${item.tamanho}\n`;
    msg += `   • Modelo: ${item.genero}\n`;
    msg += `   • Tipo: ${item.tipo}\n`;
    if (item.personalizado) {
      msg += `   • Nome: ${item.nomePersonalizado}\n`;
      msg += `   • Número: ${item.numeroPersonalizado}\n`;
    }
    if (item.precoBase != null && item.precoBase > item.preco) {
      msg += `   • Valor: ~~${formatarMoeda(item.precoBase)}~~ ${formatarMoeda(item.preco)}\n`;
    } else {
      msg += `   • Valor: ${formatarMoeda(item.preco)}\n`;
    }
  });

  if (order.endereco) {
    const e = order.endereco;
    msg += `\n*Endereço de Entrega:*\n`;
    msg += `${e.nome}\n`;
    msg += `${e.rua}, ${e.numero}${e.complemento ? ` - ${e.complemento}` : ""}\n`;
    msg += `${e.bairro} - ${e.cidade}/${e.estado}\n`;
    msg += `CEP: ${e.cep}\n`;
    msg += `Tel: ${e.telefone}\n`;
  }

  msg += `\n━━━━━━━━━━━━━━━\n`;
  msg += `*Total: ${formatarMoeda(order.total)}*\n\n`;
  msg += `Aguardo confirmação do pagamento.`;
  return msg;
}

export function montarMensagemItem(item: OrderItem): string {
  const tamanhoBR = tamanhoCliente(item.tamanho);
  const tamanhoSolicitado = ({
    P: "P",
    M: "M",
    G: "G",
    GG: "XL",
    G1: "2XL",
    G2: "3XL",
    G3: "4XL",
  } as Record<string, string>)[tamanhoBR] ?? item.tamanho;

  const lines: string[] = [];
  if (item.personalizado) {
    lines.push(`Nome: ${item.nomePersonalizado}`);
    lines.push(`Número: ${item.numeroPersonalizado}`);
  }
  lines.push(`Modelo: ${item.tipo}`);
  lines.push(`Tamanho: ${tamanhoSolicitado}`);
  lines.push(item.genero);
  return lines.join("\n");
}

export function montarMensagemPacote(orders: Order[]): string {
  const items = orders.flatMap((o) => o.itens);
  const lines: string[] = [];

  items.forEach((item, i) => {
    if (i > 0) lines.push("-------");
    lines.push("");
    lines.push(montarMensagemItem(item));
  });

  return lines.join("\n").trimEnd();
}

const IMAGE_CACHE_V = "v3";

export function proxyImageUrl(url: string): string {
  if (!url) return "";
  if (url.startsWith("data:")) return url;
  if (url.startsWith("/api/image")) return url; // already proxied
  return `/api/image?url=${encodeURIComponent(url)}&${IMAGE_CACHE_V}`;
}

/**
 * Converte URL de imagem Yupoo para um tamanho menor.
 * Yupoo suporta: small.jpg, medium.jpg, large.jpg
 * Usa "small" para grid (thumbnails) e "medium" para detalhes.
 */
export function yupooThumbnailUrl(url: string, size: "small" | "medium" | "large" = "small"): string {
  if (!url) return "";
  if (url.startsWith("data:")) return url;
  if (url.startsWith("/api/image")) return url; // already proxied
  const replaced = imageVariant(url, size);
  return `/api/image?url=${encodeURIComponent(replaced)}&${IMAGE_CACHE_V}`;
}

/** Pre-cached Supabase Storage URLs per image, indexed by size variant */
export type CachedImageMap = { small?: string; medium?: string; large?: string }[];

/**
 * Returns the best available URL for a product image.
 * Uses pre-cached Supabase Storage URLs directly when available,
 * eliminating the /api/image proxy and reducing Supabase egress.
 * Falls back to the proxy for uncached images.
 */
export function getCachedImageUrl(
  imageUrl: string,
  cachedUrls: CachedImageMap | undefined | null,
  index: number,
  size: "small" | "medium" | "large" = "medium",
): string {
  if (!imageUrl) return "";
  if (imageUrl.startsWith("data:")) return imageUrl;

  // Use pre-cached Supabase Storage URL directly when available.
  // This eliminates the /api/image proxy for cached images, reducing
  // Supabase Storage egress by letting browsers cache the direct URL.
  if (cachedUrls && Array.isArray(cachedUrls) && index < cachedUrls.length) {
    const cached = cachedUrls[index];
    if (cached && cached[size]) {
      return cached[size]!;
    }
  }

  // Fallback to proxy for uncached images
  return yupooThumbnailUrl(imageUrl, size);
}
