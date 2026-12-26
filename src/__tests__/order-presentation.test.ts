import { describe, expect, it } from "vitest";
import { fulfillmentMessage, isReplenishment, paymentView } from "../lib/orderPresentation";
import type { OrderAddress, OrderItem } from "../types";

const stock = { prontaEntrega: true } as OrderItem;
const special = { prontaEntrega: false } as OrderItem;
const pickup = { deliveryMethod: "retirada" } as OrderAddress;

describe("payment confirmation", () => {
  it("uses only the order status to confirm payment", () => {
    expect(paymentView("pendente", "approved")).toBe("checking");
    expect(paymentView("pendente", null, "approved")).toBe("checking");
    expect(paymentView("pendente", "rejected")).toBe("pay");
    expect(paymentView("cancelado", "approved")).toBe("closed");
    expect(paymentView("reembolsado", "approved")).toBe("closed");
    expect(paymentView("pago", "rejected")).toBe("confirmed");
    expect(paymentView(undefined, "approved")).toBe("unknown");
  });
});

describe("order fulfillment", () => {
  it("keeps customer reservations separate from incoming store stock", () => {
    expect(isReplenishment({ pronta_entrega: true, itens: [stock, special] })).toBe(false);
    expect(isReplenishment({ pronta_entrega: true, itens: [stock] })).toBe(false);
    expect(isReplenishment({ pronta_entrega: true, itens: [special] })).toBe(true);
    expect(isReplenishment({ pronta_entrega: false, itens: [special] })).toBe(false);
  });

  it("separates pickup, delivery and production in a mixed order", () => {
    const message = fulfillmentMessage({ itens: [stock, special], endereco: pickup });
    expect(message).toContain("retirada em Caruaru");
    expect(message).toContain("reservadas");
    expect(message).toContain("produção");
    expect(message).not.toContain("Bezerros");
    const inStock = fulfillmentMessage({ itens: [stock] });
    expect(inStock).toContain("entrega em Bezerros");
    expect(inStock).not.toContain("produção");
  });
});
