import { useState, useMemo, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { formatarMoeda } from "./types";
import { STATUS_CONFIG } from "./lib/status";
import type { Order, OrderStatusEvent } from "./types";
import { getPedidoById } from "./lib/db";
import {
  getOrderAccessToken,
  getPersistentOrderAccessToken,
  isValidOrderAccessToken,
  isValidOrderId,
  removeOrderAccessToken,
  saveOrderAccessToken,
} from "./lib/orderAccess";
import {
  buildOrderTrackingLink,
  clearLastTrackedOrder,
  getLastTrackedOrderId,
  parseOrderTrackingId,
  rememberLastTrackedOrder,
} from "./lib/orderTracking";
import { getOrderItemPrices } from "./lib/orderItemPrices";
import { getDeliveryEstimate, getStatusChangeTime } from "./lib/deliveryEstimate";
import { paymentDeadline } from "../server/lib/payment-window";
import { fulfillmentMessage } from "./lib/orderPresentation";

const STATUS_PRIORITY: Record<string, number> = {
  pendente: 0, pago: 1, enviado_fornecedor: 2, em_producao: 3,
  a_caminho: 4, em_estoque: 5, em_entrega: 6, entregue: 7,
};
const TIMELINE_STATUSES = [
  "pendente", "pago", "em_producao",
  "a_caminho", "em_estoque", "em_entrega", "entregue",
] as const;
const ACCESS_REQUIRED_MESSAGE = "Confirme novamente o telefone da compra.";
const STATUS_DATE_FORMATTER = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Recife",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function formatStatusDate(changedAt: string | null): string | null {
  if (!changedAt) return null;
  const timestamp = Date.parse(changedAt);
  if (!Number.isFinite(timestamp)) return null;

  const parts = Object.fromEntries(
    STATUS_DATE_FORMATTER.formatToParts(new Date(timestamp))
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  ) as Record<string, string>;
  if (!parts.day || !parts.month || !parts.year || !parts.hour || !parts.minute) return null;
  return `${parts.day}/${parts.month}/${parts.year} às ${parts.hour}:${parts.minute}`;
}

function formatEstimateDate(date: string): string {
  const [year, month, day] = date.split("-");
  return `${day}/${month}/${year}`;
}

function getTimelineSource(
  history: unknown,
  status: string,
  changedAt: string | null,
): OrderStatusEvent["source"] {
  if (!changedAt || !Array.isArray(history)) return undefined;

  for (let index = history.length - 1; index >= 0; index -= 1) {
    const value = history[index];
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const event = value as { status?: unknown; changed_at?: unknown; source?: unknown };
    if (event.status !== status || event.changed_at !== changedAt) continue;
    if (event.source === "mercado_pago" || event.source === "store_reported" || event.source === "status_transition") {
      return event.source;
    }
    return undefined;
  }

  return undefined;
}

type PublicOrderResponse = Order & {
  itens: Order["itens"] | string;
  endereco?: Order["endereco"] | string | null;
  orderAccessToken?: unknown;
};

function parsePublicOrderResponse(value: unknown): PublicOrderResponse | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const raw = value as Record<string, unknown>;
  if (!isValidOrderId(raw.id)) return null;
  const id = raw.id;

  const itens = typeof raw.itens === "string" ? JSON.parse(raw.itens) : raw.itens;
  const endereco = typeof raw.endereco === "string" ? JSON.parse(raw.endereco) : raw.endereco;
  if (!Array.isArray(itens)) return null;

  return {
    ...raw,
    id,
    itens,
    endereco: endereco ?? undefined,
  } as unknown as PublicOrderResponse;
}

export default function MeusPedidos() {
  useEffect(() => {
    document.title = "Acompanhar Pedido — RM Imports";
    document.querySelector('meta[name="description"]')?.setAttribute("content", "Acompanhe o status do seu pedido na RM Imports.");
  }, []);
  const [searchParams] = useSearchParams();
  const searchQuery = searchParams.toString();
  const hasOrderQuery = searchParams.has("pedido");
  const queryOrderId = parseOrderTrackingId(searchQuery);
  const [busca, setBusca] = useState("");
  const [telefone, setTelefone] = useState("");
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [filtroStatus, setFiltroStatus] = useState("");
  const [lembrar, setLembrar] = useState(true);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const requestGenerationRef = useRef(0);
  const requestInFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestGenerationRef.current += 1;
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  function isCurrentRequest(generation: number): boolean {
    return mountedRef.current && requestGenerationRef.current === generation;
  }

  function showToast(message: string): void {
    if (!mountedRef.current) return;
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setToast("");
    }, 3000);
  }

  const active = useMemo(() => {
    if (filtroStatus) return orders.filter((o) => o.status === filtroStatus);
    return [...orders].sort((a, b) => (STATUS_PRIORITY[a.status] ?? 99) - (STATUS_PRIORITY[b.status] ?? 99));
  }, [orders, filtroStatus]);

  const statusOptions = useMemo(() => {
    const set = new Set(orders.map((o) => o.status));
    return [...set];
  }, [orders]);

  useEffect(() => {
    const generation = ++requestGenerationRef.current;
    requestInFlightRef.current = false;
    setLoading(false);
    setOrders([]);
    setError("");
    setTelefone("");
    setFiltroStatus("");
    setRefreshingId(null);

    const invalidate = () => {
      if (requestGenerationRef.current === generation) {
        requestGenerationRef.current += 1;
        requestInFlightRef.current = false;
      }
    };

    const rememberedId = getLastTrackedOrderId();
    const selectedId = hasOrderQuery ? queryOrderId : rememberedId;
    const selectedToken = selectedId ? getOrderAccessToken(selectedId) : null;
    const shouldRemember = !selectedToken || Boolean(selectedId && getPersistentOrderAccessToken(selectedId));
    setBusca(selectedId ?? "");
    setLembrar(shouldRemember);

    if (hasOrderQuery && !queryOrderId) {
      setError("Link de acompanhamento inválido.");
      return invalidate;
    }
    if (!selectedId) return invalidate;
    if (!getOrderAccessToken(selectedId)) {
      setError(ACCESS_REQUIRED_MESSAGE);
      return invalidate;
    }

    requestInFlightRef.current = true;
    setLoading(true);
    getPedidoById(selectedId, undefined, shouldRemember)
      .then((order) => {
        if (!isCurrentRequest(generation)) return;
        if (!order) {
          setOrders([]);
          setError(ACCESS_REQUIRED_MESSAGE);
          return;
        }
        if (shouldRemember) rememberLastTrackedOrder(order.id);
        else if (rememberedId === order.id) clearLastTrackedOrder();
        setOrders([order]);
        setError("");
      })
      .catch(() => {
        if (!isCurrentRequest(generation)) return;
        setOrders([]);
        setError(ACCESS_REQUIRED_MESSAGE);
      })
      .finally(() => {
        if (!isCurrentRequest(generation)) return;
        requestInFlightRef.current = false;
        setLoading(false);
      });

    return invalidate;
  }, [hasOrderQuery, queryOrderId, searchQuery]);

  async function handleSearch() {
    const q = busca.trim();
    const phone = telefone.trim();
    if (!q || !phone || requestInFlightRef.current) return;

    const generation = ++requestGenerationRef.current;
    requestInFlightRef.current = true;
    setLoading(true);
    setError("");
    setOrders([]);
    setFiltroStatus("");

    try {
      const up = q.toUpperCase();

      if (up.startsWith("UL-")) {
        const order = await getPedidoById(up, phone, lembrar);
        if (!isCurrentRequest(generation)) return;
        if (order) {
          if (lembrar) rememberLastTrackedOrder(order.id);
          else clearLastTrackedOrder();
          setOrders([order]);
          setError("");
          return;
        }
        setError("Pedido não encontrado. Confira o ID e o telefone informado na compra.");
        return;
      }

      if (!/^\d{6,30}$/.test(q)) {
        setError("Informe um ID do pedido no formato UL-XXXXXXXX ou um ID de pagamento com 6 a 30 dígitos.");
        return;
      }

      const res = await fetch(`/api/order/search?payment=${encodeURIComponent(q)}`, {
        headers: { "X-Order-Phone": phone },
      });
      if (!isCurrentRequest(generation)) return;
      if (res.ok) {
        const payload = await res.json();
        if (!isCurrentRequest(generation)) return;
        const data = parsePublicOrderResponse(payload);
        if (!data || typeof data.orderAccessToken !== "string" || !isValidOrderAccessToken(data.orderAccessToken)) {
          setError(ACCESS_REQUIRED_MESSAGE);
          return;
        }
        saveOrderAccessToken(data.id, data.orderAccessToken, lembrar);
        if (lembrar) rememberLastTrackedOrder(data.id);
        else clearLastTrackedOrder();
        setOrders([data]);
        setError("");
        return;
      }

      setError("Nenhum pedido encontrado.");
    } catch {
      if (!isCurrentRequest(generation)) return;
      setError("Erro de conexão. Tente novamente.");
    } finally {
      if (isCurrentRequest(generation)) {
        requestInFlightRef.current = false;
        setLoading(false);
      }
    }
  }

  async function refreshOrder(order: Order): Promise<void> {
    if (requestInFlightRef.current || refreshingId) return;

    const generation = ++requestGenerationRef.current;
    requestInFlightRef.current = true;
    setRefreshingId(order.id);
    setError("");

    try {
      const freshOrder = await getPedidoById(order.id, undefined, lembrar);
      if (!isCurrentRequest(generation)) return;
      if (!freshOrder) {
        removeOrderAccessToken(order.id);
        if (getLastTrackedOrderId() === order.id) clearLastTrackedOrder();
        setOrders([]);
        setTelefone("");
        setLembrar(false);
        setBusca(queryOrderId ?? order.id);
        setError(ACCESS_REQUIRED_MESSAGE);
        return;
      }

      if (lembrar) rememberLastTrackedOrder(freshOrder.id);
      setOrders((current) => current.map((currentOrder) => (
        currentOrder.id === freshOrder.id ? freshOrder : currentOrder
      )));
    } catch {
      if (isCurrentRequest(generation)) setError(ACCESS_REQUIRED_MESSAGE);
    } finally {
      if (isCurrentRequest(generation)) {
        requestInFlightRef.current = false;
        setRefreshingId(null);
      }
    }
  }

  function forgetAccess(orderId: string): void {
    if (!isValidOrderId(orderId)) return;

    requestGenerationRef.current += 1;
    requestInFlightRef.current = false;
    removeOrderAccessToken(orderId);
    if (getLastTrackedOrderId() === orderId) clearLastTrackedOrder();
    setOrders([]);
    setTelefone("");
    setLoading(false);
    setRefreshingId(null);
    setLembrar(false);
    setBusca(queryOrderId ?? orderId);
    setFiltroStatus("");
    setError(ACCESS_REQUIRED_MESSAGE);
  }

  async function copyTrackingLink(orderId: string): Promise<void> {
    try {
      const link = buildOrderTrackingLink(window.location.origin, orderId);
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(link);
      showToast("Link copiado.");
    } catch {
      showToast("Não foi possível copiar o link.");
    }
  }

  function podePagar(order: Order): boolean {
    if (order.status !== "pendente" || !order.mp_preference_id) return false;
    return (paymentDeadline(order.created_at) ?? 0) > now;
  }

  return (
    <div className="mx-auto max-w-2xl px-4 pb-16 pt-10 sm:px-6 sm:pt-14">
      <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-accent">Acompanhe sua compra</p>
      <h2 className="mb-3 mt-1 text-3xl font-black tracking-tight text-primary sm:text-4xl">Meu pedido</h2>
      <div className="mb-5 rounded-2xl border border-primary/10 bg-primary/5 p-4 text-sm leading-relaxed text-text-muted">
        Informe o ID do pedido ou pagamento junto com o telefone usado na compra.
      </div>

      <label className="mb-4 flex items-start gap-2 text-sm text-text-muted">
        <input
          type="checkbox"
          checked={lembrar}
          onChange={(e) => setLembrar(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-accent"
        />
        <span className="font-semibold text-primary">Lembrar neste dispositivo</span>
      </label>

      <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <input
          type="text"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") handleSearch(); }}
          placeholder="ID do pedido ou ID do pagamento"
          aria-label="ID do pedido ou ID do pagamento"
          className="min-h-12 min-w-0 flex-1 rounded-xl border border-border bg-card-bg px-4 text-sm shadow-card"
        />
        <input
          type="tel"
          value={telefone}
          onChange={(e) => setTelefone(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") handleSearch(); }}
          placeholder="Telefone da compra"
          autoComplete="tel"
          className="min-h-12 min-w-0 rounded-xl border border-border bg-card-bg px-4 text-sm shadow-card"
          aria-label="Telefone usado na compra"
        />
        <button
          className="min-h-12 shrink-0 cursor-pointer rounded-xl bg-accent px-5 text-sm font-bold text-white transition-colors hover:bg-[#d93648] disabled:opacity-50"
          onClick={handleSearch}
          disabled={loading || Boolean(refreshingId) || !busca.trim() || !telefone.trim()}
        >
          {loading ? "Buscando..." : "Buscar"}
        </button>
      </div>

      {loading && (
        <div className="flex flex-col gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="bg-card-bg rounded-lg border border-border overflow-hidden animate-pulse">
              <div className="p-4 border-b border-border">
                <div className="h-5 bg-gray-200 rounded w-1/3 mb-2" />
                <div className="h-3 bg-gray-200 rounded w-1/4" />
              </div>
              <div className="p-4 space-y-3">
                <div className="h-4 bg-gray-200 rounded w-3/4" />
                <div className="h-4 bg-gray-200 rounded w-1/2" />
              </div>
              <div className="p-4 border-t border-border">
                <div className="h-5 bg-gray-200 rounded w-1/4" />
              </div>
            </div>
          ))}
        </div>
      )}

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-sm text-red-700 mb-4">{error}</div>
      )}

      {toast && (
        <div role="status" aria-live="polite" className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white shadow-lg">
          {toast}
        </div>
      )}

      {active.length > 0 && statusOptions.length > 1 && (
        <div className="flex gap-1.5 mb-4 flex-wrap">
          <button
            className={`px-3 py-1 text-xs font-semibold rounded-full cursor-pointer transition-colors ${
              !filtroStatus ? "bg-accent text-white" : "bg-bg-base text-text-muted hover:text-primary"
            }`}
            onClick={() => setFiltroStatus("")}
          >Todos</button>
          {statusOptions.map((s) => (
            <button
              key={s}
              className={`px-3 py-1 text-xs font-semibold rounded-full cursor-pointer transition-colors ${
                filtroStatus === s ? "bg-accent text-white" : "bg-bg-base text-text-muted hover:text-primary"
              }`}
              onClick={() => setFiltroStatus(s)}
            >
              {STATUS_CONFIG[s]?.label || s}
            </button>
          ))}
        </div>
      )}

      {active.length > 0 && (
        <p className="text-xs text-text-muted mb-3">
          {active.length} {active.length === 1 ? "pedido encontrado" : "pedidos encontrados"}
        </p>
      )}

      {active.some((o) => podePagar(o)) && (
        <div className="p-3 bg-yellow-50 border border-yellow-200 rounded-md text-xs text-yellow-800 mb-4 leading-relaxed">
          ⏳ Você tem pedidos aguardando pagamento. O link de pagamento fica disponível por 24 horas após a criação do pedido.
        </div>
      )}

      {active.length === 0 && !loading && !error && orders.length > 0 && (
        <p className="text-sm text-text-muted text-center py-8">Nenhum pedido ativo encontrado.</p>
      )}

      {active.map((order) => {
        const pode = podePagar(order);
        const itemPrices = getOrderItemPrices(order);
        const subtotalCents = order.itens.reduce((sum, item) => (
          sum + (Number.isFinite(item.preco) && item.preco >= 0 ? Math.round(item.preco * 100) : 0)
        ), 0);
        const totalCents = Number.isFinite(order.total) && order.total >= 0
          ? Math.round(order.total * 100)
          : null;
        const savedDiscountCents = typeof order.cupom_desconto === "number" && Number.isFinite(order.cupom_desconto) && order.cupom_desconto >= 0
          ? Math.round(order.cupom_desconto * 100)
          : null;
        const calculatedDiscountCents = totalCents !== null && totalCents < subtotalCents
          ? subtotalCents - totalCents
          : 0;
        const couponCode = typeof order.cupom_codigo === "string" ? order.cupom_codigo.trim() : "";
        const discountCents = couponCode
          ? (savedDiscountCents && savedDiscountCents > 0 ? savedDiscountCents : 0)
          : (savedDiscountCents && savedDiscountCents > 0 ? savedDiscountCents : calculatedDiscountCents);
        const statusDates: Record<string, string | null> = {};
        const statusChangeTimes: Record<string, string | null> = {};
        TIMELINE_STATUSES.forEach((status) => {
          const changedAt = getStatusChangeTime(order.status_history, status);
          statusChangeTimes[status] = changedAt;
          statusDates[status] = formatStatusDate(changedAt);
        });
        const deliveryEstimate = getDeliveryEstimate(order, now);
        const showForecast = order.status === "a_caminho" && deliveryEstimate !== null;
        const showForecastUnavailable = order.status === "a_caminho" && deliveryEstimate === null;
        const isPickup = order.endereco?.deliveryMethod === "retirada";
        const closed = order.status === "cancelado" || order.status === "reembolsado";
        const allStock = order.itens.length > 0 && order.itens.every((item) => item.prontaEntrega);
        const statusMessage = order.status === "em_producao"
          ? "Aguardando envio. A previsão de chegada ao estoque será calculada quando o pacote sair."
          : order.status === "em_estoque"
            ? isPickup
              ? "Seu pedido chegou ao estoque. Avisaremos quando estiver disponível para retirada."
              : "Seu pedido chegou ao estoque. Avisaremos quando sair para entrega."
            : order.status === "em_entrega"
              ? isPickup
                ? "Seu pedido está disponível para retirada."
                : "Seu pedido saiu para entrega."
              : order.status === "pago" ? fulfillmentMessage(order) : null;
        return (
          <div key={order.id} className="bg-card-bg rounded-lg border border-border overflow-hidden mb-4">
            <div className="p-3 sm:p-4 border-b border-border bg-bg-base">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <span className="font-bold text-sm sm:text-lg text-primary break-all">{order.id}</span>
                  <span className="ml-2 text-xs sm:text-sm text-text-muted whitespace-nowrap">{order.data}</span>
                </div>
                <span className={`shrink-0 inline-block px-2 py-1 rounded text-[10px] sm:text-xs font-semibold whitespace-nowrap ${STATUS_CONFIG[order.status]?.bg || "bg-gray-100"} ${STATUS_CONFIG[order.status]?.text || "text-gray-700"}`}>
                  {isPickup && order.status === "em_entrega" ? "Disponível para retirada" : STATUS_CONFIG[order.status]?.label || order.status}
                </span>
              </div>
            </div>

            {/* Timeline */}
            {!closed && <div className="px-3 sm:px-4 py-3 space-y-1.5 border-b border-border">
              {TIMELINE_STATUSES.map((s) => {
                if (allStock && (s === "em_producao" || s === "a_caminho")) return null;
                const done = STATUS_PRIORITY[order.status] >= STATUS_PRIORITY[s];
                const current = order.status === s;
                const statusDate = done ? statusDates[s] : null;
                const source = getTimelineSource(order.status_history, s, statusChangeTimes[s]);
                const statusDateTitle = source === "mercado_pago"
                  ? "Horário confirmado pelo Mercado Pago"
                  : source === "store_reported" && s === "em_producao"
                    ? "Horário informado pela loja"
                    : undefined;
                return (
                  <div key={s} className="flex items-center gap-2">
                    <div className={`w-2.5 h-2.5 rounded-full shrink-0 ${done ? (current ? "bg-accent ring-2 ring-accent/30" : "bg-accent") : "bg-gray-300"}`} />
                    <span className={`text-[10px] sm:text-xs ${done ? "text-text-main font-medium" : "text-text-muted"}`}>
                      {isPickup && s === "em_entrega" ? "Disponível para retirada" : STATUS_CONFIG[s]?.label || s}
                      {statusDate && <span title={statusDateTitle} className="ml-1 font-normal text-text-muted">({statusDate})</span>}
                    </span>
                  </div>
                );
              })}
            </div>}

            {statusMessage && (
              <p className="mx-3 my-3 rounded-lg border border-primary/10 bg-primary/5 p-3 text-xs leading-relaxed text-text-muted sm:mx-4">
                {statusMessage}
              </p>
            )}

            {showForecast && deliveryEstimate && (
              <div className="mx-3 my-3 rounded-lg border border-primary/10 bg-primary/5 p-3 sm:mx-4">
                <p className="text-xs font-semibold text-primary sm:text-sm">Chegada estimada ao estoque</p>
                <p className="mt-1 text-sm font-bold text-primary">
                  De {formatEstimateDate(deliveryEstimate.startDate)} a {formatEstimateDate(deliveryEstimate.endDate)}
                </p>
                <p className="mt-1 text-[10px] leading-relaxed text-text-muted sm:text-xs">
                  21 a 28 dias corridos após o envio.
                </p>
                {deliveryEstimate.overdue && (
                  <p className="mt-1 text-[10px] leading-relaxed text-text-muted sm:text-xs">
                    A previsão de chegada foi ultrapassada. Estamos acompanhando o transporte.
                  </p>
                )}
              </div>
            )}

            {showForecastUnavailable && (
              <p className="mx-3 my-3 rounded-lg border border-primary/10 bg-primary/5 p-3 text-xs leading-relaxed text-text-muted sm:mx-4">
                Previsão disponível após o registro da data de envio ao estoque.
              </p>
            )}

            {order.status === "entregue" && (
              <p className="border-b border-border px-3 py-3 text-xs font-semibold text-primary sm:px-4">Pedido entregue</p>
            )}

            <div className="p-3 sm:p-4 border-b border-border">
              <h4 className="text-xs sm:text-sm font-semibold text-text-muted mb-2">Itens</h4>
              <div className="flex flex-col gap-1.5">
                {order.itens.map((item, i: number) => {
                  const prices = itemPrices[i];
                  return (
                  <div key={i} className="flex min-w-0 items-start gap-2.5 p-2 sm:p-2.5 bg-bg-base rounded-md">
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-xs sm:text-sm leading-tight">{item.nome}</div>
                      <div className="text-[10px] sm:text-xs text-text-muted mt-0.5">
                        {item.tipo} &middot; {item.tamanho} &middot; {item.genero}
                        <span className="block">{item.prontaEntrega ? "Pronta entrega" : "Sob encomenda"}</span>
                      </div>
                      {item.personalizado && (
                        <div className="text-[10px] sm:text-xs text-accent mt-0.5 font-medium">
                          ✦ {item.nomePersonalizado} #{item.numeroPersonalizado}
                        </div>
                      )}
                    </div>
                    <div className="flex max-w-full flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5 text-xs sm:text-sm font-semibold text-accent">
                      {prices.original > prices.final && (
                        <span className="shrink-0 text-text-muted line-through">{formatarMoeda(prices.original)}</span>
                      )}
                      <span className="shrink-0 whitespace-nowrap">{formatarMoeda(prices.final)}</span>
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>

            <div className="p-3 sm:p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-3 text-sm text-text-muted">
                <span>Subtotal</span>
                <span className="shrink-0">{formatarMoeda(subtotalCents / 100)}</span>
              </div>
              {discountCents > 0 && (
                <div className="flex items-center justify-between gap-3 text-sm text-green-600">
                  <span className="min-w-0 break-words">{couponCode ? `Cupom ${couponCode}` : "Desconto no pedido"}</span>
                  <span className="shrink-0">-{formatarMoeda(discountCents / 100)}</span>
                </div>
              )}
              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="font-bold text-sm sm:text-base">Total</span>
                <span className="shrink-0 font-bold text-base sm:text-lg text-accent">{formatarMoeda((totalCents ?? 0) / 100)}</span>
              </div>
            </div>

              <div className="flex flex-wrap gap-2 border-t border-border p-3 sm:p-4">
                <button
                  type="button"
                  onClick={() => void copyTrackingLink(order.id)}
                  className="rounded-md bg-primary px-3 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90"
                >
                  Copiar link
                </button>
                <button
                  type="button"
                  onClick={() => void refreshOrder(order)}
                  disabled={loading || refreshingId === order.id}
                  className="rounded-md border border-border px-3 py-2 text-xs font-semibold text-primary transition-colors hover:bg-bg-base disabled:opacity-50"
                >
                  {refreshingId === order.id ? "Atualizando..." : "Atualizar status"}
                </button>
                <button
                  type="button"
                  onClick={() => forgetAccess(order.id)}
                  className="rounded-md border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 transition-colors hover:bg-red-50"
                >
                  Esquecer acesso neste dispositivo
                </button>
              </div>

             {pode && (
              <div className="px-3 sm:px-4 pb-3 sm:pb-4">
                <a
                  href={`https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=${order.mp_preference_id}`}
                  target="_blank" rel="noreferrer"
                  className="block w-full py-3 text-sm font-semibold bg-accent text-white rounded-md text-center no-underline hover:opacity-90 transition-opacity"
                >
                  Pagar Agora
                </a>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
