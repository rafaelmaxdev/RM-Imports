import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { getPedidos, updatePedidoStatus, deletePedido, updatePedidoAdminOrder, updatePedidoProntaEntrega, addOrderItemsToEstoque } from "./lib/db";
import { clearCache } from "./lib/cache";
import type { DbProduto } from "./lib/db";
import type { LojaConfig, Order } from "./types";
import AdminOrderForm from "./AdminOrderForm";
import AdminOrderEdit from "./AdminOrderEdit";
import { formatarMoeda } from "./types";
import { supabase } from "./lib/supabase";
import { STATUS_CONFIG_ADMIN, STATUS_FLOW, PAYMENT_LABELS_SHORT } from "./lib/status";
import { buscaPorPalavras } from "./lib/utils";
import { montarMensagemCliente } from "./lib/customerNotification";
import { isReplenishment } from "./lib/orderPresentation";

function isActiveOrder(order: Order) {
  return !["entregue", "cancelado", "reembolsado"].includes(order.status) && !order.reposicao;
}

export default function AdminOrders({ produtos, config }: { produtos: DbProduto[]; config: LojaConfig }) {
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Order | null>(null);
  const [editedId, setEditedId] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [peFilter, setPeFilter] = useState(false);
  const [novosPedidos, setNovosPedidos] = useState(0);
  const ultimoTotalRef = useRef(0);
  const [adminUpdatingId, setAdminUpdatingId] = useState<string | null>(null);
  const adminUpdatingIdRef = useRef<string | null>(null);

  const loadOrders = useCallback(async (isRefresh = false) => {
    const startedAt = Date.now();
    if (isRefresh) setRefreshing(true);
    try {
      if (isRefresh) clearCache("pedidos");
      const all = await getPedidos();
      const ativos = all.filter(isActiveOrder);
      ultimoTotalRef.current = ativos.length;
      setOrders(ativos);
    } catch (err: unknown) {
      console.error("Erro ao carregar pedidos:", err instanceof Error ? err.message : err);
    } finally {
      setLoading(false);
      if (isRefresh) {
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, 500 - (Date.now() - startedAt))));
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  // Poll for new orders every 30s
  useEffect(() => {
    if (loading) return;
    const interval = setInterval(async () => {
      try {
        const all = await getPedidos();
        const ativos = all.filter(isActiveOrder);
        const total = ativos.length;
        if (ultimoTotalRef.current > 0 && total > ultimoTotalRef.current) {
          setNovosPedidos((p) => p + (total - ultimoTotalRef.current));
        }
        ultimoTotalRef.current = total;
      } catch {
        // Polling errors are ignored; the next cycle retries without notifying the user.
      }
    }, 30000);
    return () => clearInterval(interval);
  }, [loading]);

  const filteredOrders = useMemo(() => orders.filter((order) => {
    if (statusFilter !== "all" && order.status !== statusFilter) return false;
    if (peFilter && !order.pronta_entrega) return false;
    if (!search.trim()) return true;
    const campos = [
      order.id,
      order.endereco?.nome,
      order.endereco?.telefone,
      order.mp_payment_id,
      ...order.itens.map((item) => item.nome),
    ].filter(Boolean).join(" ");
    return buscaPorPalavras(search, campos);
  }), [orders, statusFilter, peFilter, search]);

  async function handleStatusChange(id: string, newStatus: string) {
    const currentOrder = orders.find((o) => o.id === id);
    const label = STATUS_CONFIG_ADMIN[newStatus]?.label || newStatus;

    // If refunding, call the refund API first
    if (newStatus === "reembolsado") {
      if (!currentOrder) return;

      if (currentOrder.mp_payment_id) {
        if (!confirm(`Reembolsar pedido ${id} no Mercado Pago e alterar status para "${label}"?`)) return;

        try {
          const { data: { session } } = await supabase.auth.getSession();
          const token = session?.access_token;
          const res = await fetch("/api/refund", {
            method: "POST",
            headers: { 
              "Content-Type": "application/json",
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({ orderId: id }),
          });

          const data = await res.json();

          if (!res.ok) {
            alert(`Erro ao reembolsar: ${data.error || data.details || "Erro desconhecido"}`);
            return;
          }

          alert(`Reembolso processado com sucesso!${data.refundId ? ` ID: ${data.refundId}` : ""}`);
        } catch (err: unknown) {
          alert("Erro de conexão ao processar reembolso. Tente novamente.");
          console.error("Refund error:", err instanceof Error ? err.message : err);
          return;
        }
      } else {
        // No MP payment ID — just update status (manual payment)
        if (!confirm(`Alterar status para "${label}"? (Pedido sem pagamento no Mercado Pago)`)) return;
        try {
          await updatePedidoStatus(id, newStatus);
        } catch (err: unknown) {
          alert(err instanceof Error && err.message ? err.message : "Erro ao atualizar status do pedido.");
          return;
        }
      }
    } else {
      if (!confirm(`Alterar status para "${label}"?`)) return;
      try {
        if (newStatus === "em_estoque" && currentOrder && isReplenishment(currentOrder)) {
          await addOrderItemsToEstoque(id);
        } else {
          await updatePedidoStatus(id, newStatus);
        }
      } catch (err: unknown) {
        alert(err instanceof Error && err.message ? err.message : "Erro ao atualizar status do pedido.");
        return;
      }
    }

    clearCache("pedidos");

    // A sale containing reserved items still needs delivery or pickup.
    const isFinalStatus = ["entregue", "cancelado", "reembolsado"].includes(newStatus);
    const isPEStock = currentOrder && isReplenishment(currentOrder) && newStatus === "em_estoque";
    if (isFinalStatus || isPEStock) {
      setOrders((prev) => prev.filter((o) => o.id !== id));
    } else {
      setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, status: newStatus as Order["status"] } : o)));
    }
  }

  async function handleDelete(id: string) {
    const order = orders.find((o) => o.id === id);
    if (!order) return;
    if (order.status !== "cancelado") {
      alert("Apenas pedidos cancelados podem ser excluídos. Cancele o pedido primeiro.");
      return;
    }
    if (!confirm(`Excluir pedido ${id}? Esta ação não pode ser desfeita.`)) return;
    try {
      await deletePedido(id);
      setOrders((prev) => prev.filter((o) => o.id !== id));
    } catch (err: unknown) {
      alert(err instanceof Error && err.message ? err.message : "Erro ao excluir pedido.");
    }
  }

  async function handleAdminOrderToggle(order: Order) {
    if (adminUpdatingIdRef.current) return;

    const newVal = !order.admin_order;
    const confirmation = newVal
      ? "Marcar como Admin e liberar sem pagamento? Não conta como receita/lucro."
      : "Remover Admin? Se liberado sem pagamento e ainda não enviado, volta a Pendente.";
    if (!confirm(confirmation)) return;

    adminUpdatingIdRef.current = order.id;
    setAdminUpdatingId(order.id);
    try {
      const result = await updatePedidoAdminOrder(order.id, newVal);
      setOrders((prev) => prev.map((o) => o.id === order.id
        ? { ...o, ...result, status: result.status as Order["status"] }
        : o));
    } catch (err: unknown) {
      const message = err instanceof Error && err.message
        ? err.message
        : typeof err === "object" && err !== null && "message" in err && typeof err.message === "string" && err.message
          ? err.message
          : "Erro ao atualizar pedido Admin.";
      alert(message);
    } finally {
      if (adminUpdatingIdRef.current === order.id) adminUpdatingIdRef.current = null;
      setAdminUpdatingId((current) => current === order.id ? null : current);
    }
  }

  if (loading) {
    return <div className="text-center py-16 text-text-muted text-lg">Carregando pedidos...</div>;
  }

  if (editing) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8">
        <AdminOrderEdit order={editing} produtos={produtos} config={config} onCancel={() => setEditing(null)}
          onSaved={itens => {
            setOrders(prev => prev.map(o => o.id === editing.id ? { ...o, itens } : o));
            setSearch("");
            setEditedId(editing.id);
            setEditing(null);
          }} />
      </div>
    );
  }

  if (creating) {
    return (
      <div className="mx-auto max-w-3xl py-8 sm:px-4">
        <AdminOrderForm produtos={produtos} config={config} onCancel={() => setCreating(false)}
          onCreated={(order) => {
            setOrders((prev) => [order, ...prev]);
            ultimoTotalRef.current += 1;
            setStatusFilter("all");
            setPeFilter(false);
            setSearch("");
            setExpandedId(order.id);
            setCreatedId(order.id);
            setCreating(false);
            window.scrollTo(0, 0);
          }}
        />
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl text-primary m-0">Pedidos ({filteredOrders.length})</h2>
        <button type="button" onClick={() => { setCreatedId(null); setCreating(true); }} disabled={refreshing}
          className="min-h-10 cursor-pointer rounded-md bg-purple-700 px-3 text-sm font-semibold text-white hover:bg-purple-800">
          + Novo pedido Admin
        </button>
      </div>
      <div className="mb-6">
        <div className="flex gap-2 items-center w-full flex-wrap">
          <button
            className={`px-3 py-2 text-sm font-semibold rounded-md cursor-pointer transition-all whitespace-nowrap ${
              refreshing
                ? "bg-accent/20 text-accent/60"
                : "bg-accent/10 text-accent hover:bg-accent/20"
            }`}
            onClick={() => loadOrders(true)}
            disabled={refreshing}
            aria-busy={refreshing}
          >
            {refreshing ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block animate-spin motion-reduce:animate-none" aria-hidden="true">↻</span> Atualizando…
              </span>
            ) : (
              "↻ Atualizar"
            )}
          </button>
          <select
            className="px-3 py-2 border border-border rounded-md text-sm bg-card-bg"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">Todos</option>
            <option value="pendente">Pendente</option>
            <option value="pago">Pago</option>
            <option value="enviado_fornecedor">Enviado fornecedor</option>
            <option value="em_producao">Em produção</option>
            <option value="a_caminho">A caminho</option>
            <option value="em_estoque">Em estoque</option>
            <option value="em_entrega">Em entrega</option>
          </select>
          <button
            className={`px-3 py-2 text-sm font-semibold rounded-md cursor-pointer transition-colors whitespace-nowrap ${
              peFilter
                ? "bg-teal-500 text-white"
                : "bg-gray-100 text-text-muted hover:bg-gray-200"
            }`}
            onClick={() => setPeFilter((prev) => !prev)}
          >
            📦 PE
          </button>
          <input
            type="text"
            placeholder="Buscar ID, nome, tel..."
            className="px-3 py-2 border border-border rounded-md text-sm flex-1 sm:w-52 min-w-0"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {novosPedidos > 0 && (
        <div className="mb-4 p-3 bg-green-100 border border-green-300 rounded-md flex items-center justify-between">
          <span className="text-sm font-semibold text-green-800">🆕 {novosPedidos} novo{novosPedidos > 1 ? 's' : ''} pedido{novosPedidos > 1 ? 's' : ''}!</span>
          <button
            className="px-3 py-1.5 text-xs font-semibold bg-green-600 text-white rounded cursor-pointer hover:opacity-90"
            onClick={() => { loadOrders(true); setNovosPedidos(0); }}
          >
            Recarregar
          </button>
        </div>
      )}

      {filteredOrders.length === 0 ? (
        <p className="text-center text-text-muted py-8">Nenhum pedido encontrado.</p>
      ) : (
        <div className="flex flex-col gap-4">
          {filteredOrders.map((order) => {
            const isExpanded = expandedId === order.id;
            const totalItens = order.itens.length;
            const totalPersonalizacoes = order.itens.filter((i) => i.personalizado).length;
            const totalPE = order.itens.filter((i) => i.prontaEntrega).length;
            const statusInfo = STATUS_CONFIG_ADMIN[order.status] || STATUS_CONFIG_ADMIN.pendente;
            const exempt = order.admin_payment_exempt && !order.mp_payment_id;
            const paymentLabel = order.payment_method ? PAYMENT_LABELS_SHORT[order.payment_method] || order.payment_method : null;

            return (
              <div key={order.id} className="bg-card-bg rounded-md shadow-card overflow-hidden">
                {/* Header */}
                <div
                  className="p-4 cursor-pointer hover:bg-bg-base transition-colors"
                  onClick={() => setExpandedId(isExpanded ? null : order.id)}
                >
                  <div className="flex justify-between items-start">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-lg text-primary">{order.id}</span>
                        <span className={`inline-block px-2 py-0.5 rounded text-xs font-semibold ${statusInfo.bg} ${statusInfo.text}`}>
                          {exempt && order.status === "pago" ? "Liberado sem cobrança" : statusInfo.label}
                        </span>
                        {paymentLabel && (
                          <span className="inline-block px-2 py-0.5 rounded text-xs font-semibold bg-blue-100 text-blue-800">
                            {paymentLabel}
                          </span>
                        )}
                        {order.admin_order && (
                          <span className="inline-block px-2 py-0.5 rounded text-xs font-semibold bg-purple-100 text-purple-800">
                            👤 Admin
                          </span>
                        )}
                        {order.pronta_entrega && (
                          <span className={`inline-block px-2 py-0.5 rounded text-xs font-semibold ${order.reposicao ? "bg-teal-100 text-teal-800" : "bg-amber-100 text-amber-800"}`}>
                            {isReplenishment(order) ? "Reposição de estoque" : totalPE < totalItens ? "Pedido misto" : "Pronta entrega"}
                          </span>
                        )}
                        {order.cupom_codigo && (
                          <span className="inline-block px-2 py-0.5 rounded text-xs font-semibold bg-pink-100 text-pink-800">
                            🏷️ {order.cupom_codigo}{order.cupom_desconto ? ` (-${formatarMoeda(order.cupom_desconto)})` : ""}
                          </span>
                        )}
                      </div>
                      <div className="text-sm text-text-muted mt-1">
                        {order.data} às {order.hora} • {totalItens} {totalItens === 1 ? "item" : "itens"}
                        {totalPersonalizacoes > 0 && ` • ${totalPersonalizacoes} personalização${totalPersonalizacoes > 1 ? "ões" : ""}`}
                        {totalPE > 0 && ` • ${totalPE} pronta entrega`}
                      </div>
                      {order.id === createdId && exempt && order.status === "pago" ? (
                        <div role="status" className="mt-1 text-xs font-semibold text-green-700">
                          Pedido criado. Já está disponível em Pacotes.
                        </div>
                      ) : order.status === "pago" && (
                        <div className="text-xs text-accent font-semibold mt-1">
                          📦 Vá em "Pacotes" para montar e enviar ao fornecedor
                        </div>
                      )}
                      {order.endereco && (
                        <div className="text-sm text-text-muted mt-0.5">
                          {order.endereco.nome} • {order.endereco.cidade}/{order.endereco.estado}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="font-bold text-lg text-accent">{formatarMoeda(order.total)}</div>
                      {order.status === "cancelado" && (
                        <button
                          className="px-2 py-1 text-xs font-semibold bg-red-100 text-red-700 rounded cursor-pointer hover:bg-red-200 transition-colors border-none"
                          onClick={(e) => { e.stopPropagation(); if (confirm(`Excluir pedido ${order.id} permanentemente?`)) handleDelete(order.id); }}
                          title="Excluir pedido cancelado"
                        >
                          Excluir
                        </button>
                      )}
                      <span className={`text-text-muted text-sm transition-transform ${isExpanded ? "rotate-180" : ""}`}>▼</span>
                    </div>
                  </div>
                </div>

                {/* Expanded details */}
                {isExpanded && (
                  <div className="px-4 pb-4 border-t border-border">
                    {editedId === order.id && <p role="status" className="mt-3 text-sm font-semibold text-green-700">Alterações salvas.</p>}
                    {!order.reposicao && order.itens.some(item => !item.prontaEntrega) && (
                      <button type="button" disabled={refreshing} className="mt-4 rounded-lg border border-purple-700 px-4 py-2 text-sm font-semibold text-purple-700"
                        onClick={() => { setEditedId(null); setCreatedId(null); setEditing(order); window.scrollTo(0, 0); }}>
                        Editar pedido
                      </button>
                    )}
                    {/* Items */}
                    <div className="mt-4">
                      <h4 className="text-sm font-semibold text-text-muted mb-2">Itens do Pedido</h4>
                      <div className="flex flex-col gap-2">
                        {order.itens.map((item, i) => (
                          <div key={i} className="flex items-start gap-3 p-3 bg-bg-base rounded-md">
                            <div className="flex-1 min-w-0">
                              <div className="font-semibold text-sm">
                                {item.nome}
                                {item.prontaEntrega && (
                                  <span className="ml-1.5 text-[9px] font-extrabold px-1 py-0.5 bg-teal-500 text-white rounded-sm uppercase tracking-wider align-middle">
                                    PE {item.peMarkup ? `+R$${item.peMarkup}` : ''}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-muted mt-1">
                                <span className="px-1.5 py-0.5 bg-primary/10 rounded">{item.tipo}</span>
                                <span>Tam: {item.tamanho}</span>
                                <span>Modelo: {item.genero}</span>
                                {item.temporada && <span>Temp: {item.temporada}</span>}
                              </div>
                              {item.personalizado && (
                                <div className="text-xs text-accent font-semibold mt-1">
                                  ✦ Personalizado: {item.nomePersonalizado} #{item.numeroPersonalizado}
                                </div>
                              )}
                            </div>
                            <div className="font-bold text-sm text-accent whitespace-nowrap">
                              {item.precoBase != null && item.precoBase > item.preco ? (
                                <span className="flex items-baseline gap-1">
                                  <span className="text-text-muted text-xs line-through">{formatarMoeda(item.precoBase)}</span>
                                  <span>{formatarMoeda(item.preco)}</span>
                                </span>
                              ) : (
                                <span>{formatarMoeda(item.preco)}</span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {order.mp_payment_id && (
                      <div className="mt-4">
                        <h4 className="text-sm font-semibold text-text-muted mb-2">ID da Transação</h4>
                        <div className="p-3 bg-bg-base rounded-md text-sm font-mono">{order.mp_payment_id}</div>
                      </div>
                    )}

                    {/* Address */}
                    {order.endereco && (
                      <div className="mt-4">
                        <h4 className="text-sm font-semibold text-text-muted mb-2">Endereço de Entrega</h4>
                        <div className="p-3 bg-bg-base rounded-md text-sm">
                          <div className="font-semibold">{order.endereco.nome}</div>
                          <div>{order.endereco.rua}, {order.endereco.numero}{order.endereco.complemento ? ` - ${order.endereco.complemento}` : ""}</div>
                          <div>{order.endereco.bairro} - {order.endereco.cidade}/{order.endereco.estado}</div>
                          <div>CEP: {order.endereco.cep} • Tel: {order.endereco.telefone}</div>
                        </div>
                      </div>
                    )}

                    {/* Status Actions */}
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center pt-4 mt-4 border-t border-border gap-3">
                      <div className="font-bold text-lg">{exempt ? "Valor de referência" : "Total"}: {formatarMoeda(order.total)}</div>
                      <div className="flex gap-2 flex-wrap">
                        {STATUS_FLOW[order.status]?.map((nextStatus) => {
                          if (nextStatus === "cancelado" || (nextStatus === "reembolsado" && exempt)) return null;
                          const next = STATUS_CONFIG_ADMIN[nextStatus];
                          const btnColors: Record<string, string> = {
                            pago: "bg-green-500",
                            enviado_fornecedor: "bg-blue-500",
                            em_producao: "bg-purple-500",
                            a_caminho: "bg-indigo-500",
                            em_estoque: "bg-teal-500",
                            em_entrega: "bg-cyan-500",
                            entregue: "bg-emerald-500",
                            reembolsado: "bg-gray-500",
                          };
                          return (
                            <button
                              key={nextStatus}
                              className={`inline-flex items-center justify-center px-4 py-2.5 rounded-md border-none text-sm font-semibold cursor-pointer transition-opacity hover:opacity-85 text-white ${btnColors[nextStatus] || "bg-gray-500"} min-h-9 whitespace-nowrap`}
                              onClick={() => handleStatusChange(order.id, nextStatus)}
                            >
                              ✓ {next.label}
                            </button>
                          );
                        })}
                        {order.endereco?.telefone && (
                          <a
                            href={`https://wa.me/55${order.endereco.telefone.replace(/\D/g, "").replace(/^55/, "")}?text=${encodeURIComponent(montarMensagemCliente(order))}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center justify-center px-4 py-2.5 rounded-md border-none text-sm font-semibold cursor-pointer transition-opacity hover:opacity-85 text-white bg-green-600 min-h-9 whitespace-nowrap no-underline"
                          >
                            📱 Notificar Cliente
                          </a>
                        )}
                      </div>
                    </div>

                    {/* Admin Order Toggle */}
                    <div className="flex items-center gap-2 pt-3 mt-3 border-t border-border">
                      <button
                        className={`px-3 py-1.5 text-xs font-semibold rounded-md border-none cursor-pointer transition-opacity hover:opacity-85 ${
                          order.admin_order ? "bg-purple-500 text-white" : "bg-gray-200 text-gray-600"
                        }`}
                        onClick={() => void handleAdminOrderToggle(order)}
                        disabled={adminUpdatingId !== null}
                        aria-busy={adminUpdatingId === order.id}
                      >
                        {order.admin_order ? "👤 Pedido do Admin" : "👤 Marcar como Admin"}
                      </button>
                      {totalPE === 0 && <button
                        className={`px-3 py-1.5 text-xs font-semibold rounded-md border-none cursor-pointer transition-opacity hover:opacity-85 ${
                          order.pronta_entrega ? "bg-teal-500 text-white" : "bg-gray-200 text-gray-600"
                        }`}
                        onClick={async () => {
                          const newVal = !order.pronta_entrega;
                          if (!confirm(newVal ? "Marcar como reposição da loja? As peças entrarão no estoque quando chegarem." : "Desmarcar reposição de estoque?")) return;
                          try {
                            await updatePedidoProntaEntrega(order.id, newVal);
                            setOrders((prev) => prev.map((o) => o.id === order.id ? { ...o, pronta_entrega: newVal } : o));
                          } catch {
                            alert("Não foi possível atualizar a reposição.");
                          }
                        }}
                      >
                        {order.pronta_entrega ? "Desmarcar reposição" : "Marcar para reposição"}
                      </button>}
                    </div>

                    {/* Add to PE stock button (for stock replenishment orders) */}
                    {isReplenishment(order) && ["a_caminho", "em_estoque"].includes(order.status) && (
                      <div className="pt-3 mt-3 border-t border-border">
                        <button
                          className="w-full py-2.5 text-sm font-semibold bg-teal-600 text-white rounded-md cursor-pointer hover:opacity-90 transition-opacity"
                          onClick={async () => {
                            if (!confirm(`Adicionar itens do pedido ${order.id} ao estoque de pronta entrega?`)) return;
                            try {
                              await addOrderItemsToEstoque(order.id);
                              clearCache("pedidos");
                              setOrders((prev) => prev.filter((o) => o.id !== order.id));
                              alert("Itens adicionados ao estoque!");
                            } catch (err: unknown) {
                              console.error("Erro ao adicionar ao estoque:", err instanceof Error ? err.message : err);
                              alert("Erro ao adicionar ao estoque.");
                            }
                          }}
                        >
                          📦 Adicionar ao Estoque PE
                        </button>
                      </div>
                    )}

                    {/* Cancel button — available for any non-final status */}
                    {!["entregue", "cancelado", "reembolsado"].includes(order.status) && (
                      <div className="pt-3 mt-3 border-t border-border">
                        <button
                          className="w-full py-2.5 text-sm font-semibold bg-red-500 text-white rounded-md cursor-pointer hover:opacity-90 transition-opacity"
                          onClick={() => handleStatusChange(order.id, "cancelado")}
                        >
                          ✕ Cancelar Pedido
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
