import type { Order } from "../types";
import { PACKAGE_STATUS_PIPELINE } from "./status";

// The gateway redirect describes a payment attempt. Only the order API can
// confirm the sale, including when a webhook arrives after the redirect.
export function paymentView(status: Order["status"] | undefined, ...returns: (string | null)[]) {
  if (PACKAGE_STATUS_PIPELINE.some((step) => step === status)) return "confirmed";
  if (status === "cancelado" || status === "reembolsado") return "closed";
  if (status !== "pendente") return "unknown";
  return returns.some((value) => value && ["approved", "pending", "in_process", "authorized"].includes(value))
    ? "checking" : "pay";
}

type Fulfillment = Pick<Order, "pronta_entrega" | "itens" | "reposicao">;

// The legacy order flag is used both for selling existing units and for
// purchasing stock. Reserved units always carry their own line flag.
export function isReplenishment(order: Fulfillment) {
  return !!order.pronta_entrega && !order.itens.some((item) => item.prontaEntrega);
}

export function fulfillmentMessage(order: Pick<Order, "itens" | "endereco">) {
  const stock = order.itens.some((item) => item.prontaEntrega);
  const madeToOrder = order.itens.some((item) => !item.prontaEntrega);
  const pickup = order.endereco?.deliveryMethod === "retirada";
  const destination = pickup ? "a retirada em Caruaru" : "a entrega em Bezerros";
  const stockNotice = stock ? `As peças de pronta entrega estão reservadas. Vamos combinar ${destination} com você.` : "";
  const productionNotice = madeToOrder
    ? `Para as peças sob encomenda, a produção leva até 7 dias úteis. Depois disso, o prazo para ${destination} é de até 30 dias úteis.`
    : "";
  return [stockNotice, productionNotice].filter(Boolean).join(" ");
}
