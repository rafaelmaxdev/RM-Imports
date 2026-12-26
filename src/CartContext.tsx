import { createContext, useContext, useState, useEffect, useCallback, useMemo, type ReactNode } from "react";
import type { CartItem, LojaConfig, Order, OrderAddress, PaymentMethod } from "./types";
import type { DbProduto } from "./lib/db";
import { DEFAULT_CONFIG, gerarId, precoPersonalizacao } from "./types";
import { saveOrderAccessToken } from "./lib/orderAccess";
import { track } from "@vercel/analytics";
import { getMPDeviceSessionId } from "./lib/mpDevice";
import { normalizeBuyerIdentity } from "../server/lib/buyer-identity";
import { fixedPrint } from "../server/lib/fixed-print";
import { calculateCartPrices } from "../server/lib/checkout";
import { isBlackFridayActive } from "../server/lib/promotions";
import usePromotionClock from "./hooks/usePromotionClock";

export class CheckoutReviewError extends Error {
  readonly couponChanged: boolean;

  constructor(message: string, couponChanged: boolean) {
    super(message);
    this.couponChanged = couponChanged;
  }
}

type CartEdit = Pick<CartItem, "tamanho" | "personalizado" | "nomePersonalizado" | "numeroPersonalizado">;

interface CartContextType {
  cart: CartItem[];
  lastAddedItem: CartItem | null;
  addToCart: (item: CartItem) => void;
  dismissAddedItem: () => void;
  removeFromCart: (index: number) => void;
  updateCartItem: (index: number, changes: CartEdit) => void;
  clearCart: () => void;
  syncPrices: (products: readonly DbProduto[], config: LojaConfig) => void;
  total: number;
  createOrder: (endereco: OrderAddress, paymentMethod: PaymentMethod, cupom?: { codigo: string; desconto: number }) => Promise<Order | null>;
  createMPPreference: (orderId: string, orderAccessToken: string) => Promise<{ preferenceId: string; initPoint: string } | null>;
}

const CartContext = createContext<CartContextType | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setCart] = useState<CartItem[]>(() => {
    try {
      const saved = localStorage.getItem("ul_cart");
      const items: CartItem[] = saved ? JSON.parse(saved) : [];
      return items.map((item) => {
        const estampa = fixedPrint(item.productId);
        if (!estampa || item.precoIncluiEstampaFixa) return item;

        const adicional = item.blackFriday ? 0
          : estampa.price - (item.personalizado ? precoPersonalizacao(item.tipo) : 0);
        return {
          ...item,
          personalizado: false,
          nomePersonalizado: undefined,
          numeroPersonalizado: undefined,
          preco: Math.round((item.preco + adicional) * 100) / 100,
          precoBase: Math.round(((item.precoBase ?? item.preco) + adicional) * 100) / 100,
          precoIncluiEstampaFixa: true,
        };
      });
    } catch {
      return [];
    }
  });
  const [showAdded, setShowAdded] = useState(false);
  const [pricing, setPricing] = useState<{ products: readonly DbProduto[]; config: LojaConfig } | null>(null);
  const syncPrices = useCallback((products: readonly DbProduto[], config: LojaConfig) => {
    setPricing((prev) => prev?.products === products && prev.config === config ? prev : { products, config });
  }, []);
  const config = pricing?.config ?? DEFAULT_CONFIG;
  const now = usePromotionClock(config);
  const productsById = useMemo(() => new Map(pricing?.products.map((product) => [product.id, product])), [pricing?.products]);
  const cart = useMemo(() => {
    if (!productsById.size || !items.length) return items;
    const prices = calculateCartPrices(items, productsById, config, now);
    const blackFriday = isBlackFridayActive(config.black_friday, now);
    return items.map((item, index) => {
      const price = prices[index];
      if (!price) return item;
      return {
        ...item,
        preco: price.preco,
        precoBase: price.precoBase,
        quantityGroup: price.quantityGroup,
        blackFriday,
        peMarkup: item.prontaEntrega ? config.pronta_entrega_markup : undefined,
      };
    });
  }, [items, productsById, config, now]);
  const lastAddedItem = showAdded ? cart.at(-1) ?? null : null;

  useEffect(() => {
    try {
      localStorage.setItem("ul_cart", JSON.stringify(cart));
    } catch {
      // Browsers that block storage can still check out from the current page.
    }
  }, [cart]);

  const addToCart = useCallback((item: CartItem) => {
    setCart((prev) => [...prev, item]);
    setShowAdded(true);
  }, []);

  const dismissAddedItem = useCallback(() => {
    setShowAdded(false);
  }, []);

  const removeFromCart = useCallback((index: number) => {
    setCart((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const updateCartItem = useCallback((index: number, changes: CartEdit) => {
    setCart((prev) => prev.map((item, i) =>
      i === index && !item.prontaEntrega ? { ...item, ...changes } : item));
  }, []);

  const clearCart = useCallback(() => {
    setCart([]);
    setShowAdded(false);
  }, []);

  const total = useMemo(() => cart.reduce((sum, item) => sum + Math.round(item.preco * 100), 0) / 100, [cart]);

  const createMPPreference = useCallback(
    async (orderId: string, orderAccessToken: string): Promise<{ preferenceId: string; initPoint: string } | null> => {
      try {
        const deviceId = await getMPDeviceSessionId();
        const res = await fetch("/api/create-preference", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId, orderAccessToken, ...(deviceId ? { deviceId } : {}) }),
        });

        if (!res.ok) {
          const err = await res.json();
          console.error("MP preference error:", res.status, err);
          return null;
        }

        return await res.json();
      } catch (err) {
        console.error("Error creating MP preference:", err);
        return null;
      }
    },
    []
  );

  const createOrder = useCallback(
    async (endereco: OrderAddress, paymentMethod: PaymentMethod, cupom?: { codigo: string; desconto: number }): Promise<Order | null> => {
      if (cart.length === 0) return null;

      const orderId = gerarId();
      const { email, cpf, ...publicAddress } = endereco;
      const buyer = normalizeBuyerIdentity({ email, cpf });
      const items = cart.map((item) => ({
        productId: item.productId,
        tamanho: item.tamanho,
        genero: item.genero,
        personalizado: item.personalizado,
        ...(item.personalizado
          ? {
              nomePersonalizado: item.nomePersonalizado,
              numeroPersonalizado: item.numeroPersonalizado,
            }
          : {}),
        prontaEntrega: item.prontaEntrega ?? false,
      }));

      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId,
          address: publicAddress,
          buyer,
          paymentMethod,
          couponCode: cupom?.codigo,
          expectedSubtotalCents: Math.round(total * 100),
          expectedTotalCents: Math.round((total - (cupom?.desconto ?? 0)) * 100),
          expectedBlackFriday: cart.some((item) => item.blackFriday),
          items,
        }),
      });
      const data = (await res.json()) as { order?: Order; orderAccessToken?: string; error?: string; code?: string };

      if (!res.ok) {
        if (data.code === "PRICE_CHANGED" || data.code === "COUPON_CHANGED") {
          throw new CheckoutReviewError(data.error ?? "Confira o novo total.", data.code === "COUPON_CHANGED");
        }
        throw new Error(data.error || "Não foi possível criar o pedido.");
      }

      const order = data.order;
      if (!order) throw new Error("Não foi possível criar o pedido.");
      const orderAccessToken = data.orderAccessToken;
      if (!orderAccessToken) throw new Error("Não foi possível proteger o acesso ao pedido.");
      saveOrderAccessToken(order.id, orderAccessToken);
      track("checkout_created", {
        order_id: order.id,
        value: order.total,
        item_count: order.itens.length,
        payment_method: paymentMethod,
      });

      let mpResult: { preferenceId: string; initPoint: string } | null = null;
      try {
        mpResult = await createMPPreference(order.id, orderAccessToken);
      } catch (mpErr) {
        console.error("Erro ao gerar preferência de pagamento:", mpErr);
      }

      const securedOrder = { ...order, orderAccessToken };
      const saved = mpResult ? { ...securedOrder, mp_preference_id: mpResult.preferenceId } : securedOrder;
      clearCart();
      return saved;
    },
    [cart, total, clearCart, createMPPreference]
  );

  const contextValue = useMemo(
    () => ({ cart, lastAddedItem, addToCart, dismissAddedItem, removeFromCart, updateCartItem, clearCart, syncPrices, total, createOrder, createMPPreference }),
    [cart, lastAddedItem, addToCart, dismissAddedItem, removeFromCart, updateCartItem, clearCart, syncPrices, total, createOrder, createMPPreference]
  );

  return (
    <CartContext.Provider value={contextValue}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
