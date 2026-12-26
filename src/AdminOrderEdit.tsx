import { useMemo, useState } from "react";
import { editItem, itemEdit, samePrice, type ItemEdit } from "../server/lib/order-edit";
import { validateProductVariant } from "../server/lib/checkout";
import { BuscaProduto } from "./AdminOrderForm";
import { clearCache } from "./lib/cache";
import type { DbProduto } from "./lib/db";
import { supabase } from "./lib/supabase";
import { ADICIONAL_TAMANHO, formatarMoeda, tamanhosDisponiveis, type LojaConfig, type Order, type OrderItem } from "./types";

const field = "mt-1 block w-full rounded-lg border border-border bg-card-bg p-2 text-sm font-normal";

function describe(item: OrderItem) {
  return [item.nome, item.genero, item.tamanho, item.personalizado && `${item.nomePersonalizado} #${item.numeroPersonalizado}`]
    .filter(Boolean).join(" · ");
}

function ModelPicker({ item, edit, produtos, config, onSelect }: {
  item: OrderItem; edit: ItemEdit; produtos: DbProduto[]; config: LojaConfig; onSelect: (product: DbProduto) => void;
}) {
  const options = useMemo(() => produtos.filter(p => {
    if (p.id === edit.productId || !samePrice(item, p, edit.tamanho, config)) return false;
    try {
      validateProductVariant(p, { ...edit, personalizado: item.personalizado });
      return true;
    } catch {
      return false;
    }
  }), [produtos, item, edit, config]);
  return <BuscaProduto produtos={options} inicial onSelect={onSelect}
    mensagemVazia="Nenhum produto nesta busca é compatível com o valor e as opções da peça." />;
}

export default function AdminOrderEdit({ order, produtos, config, onCancel, onSaved }: {
  order: Order; produtos: DbProduto[]; config: LojaConfig; onCancel: () => void; onSaved: (items: OrderItem[]) => void;
}) {
  const [edits, setEdits] = useState(() => order.itens.map(itemEdit));
  const [picker, setPicker] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const products = useMemo(() => new Map(produtos.map(p => [p.id, p])), [produtos]);

  async function save() {
    setError("");
    try {
      const changes = order.itens.flatMap((item, i) => {
        const next = editItem(item, edits[i], products, config);
        return describe(next) === describe(item) && next.productId === item.productId ? []
          : [`Peça ${i + 1}\nDe: ${describe(item)}\nPara: ${describe(next)}`];
      });
      if (!changes.length) throw new Error("Nenhuma alteração para salvar.");
      if (!window.confirm(`Confirmar alterações no pedido ${order.id}?\n\n${changes.join("\n\n")}\n\nTotal mantido em ${formatarMoeda(order.total)}.`)) return;
      setSaving(true);
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Entre novamente como administrador.");
      const response = await fetch(`/api/order/${encodeURIComponent(order.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ action: "editItems", status: order.status, original: order.itens, edits }),
      });
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.itens)) throw new Error(data.error || "Não foi possível salvar o pedido.");
      clearCache("pedidos");
      onSaved(data.itens);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível salvar o pedido.");
      setSaving(false);
    }
  }

  return (
    <fieldset disabled={saving} className="min-w-0 space-y-4 rounded-xl bg-card-bg p-4 shadow-card">
      <h2 className="text-lg font-bold">Editar pedido {order.id}</h2>
      <p className="text-sm text-text-muted">Somente modelos e tamanhos do mesmo valor. O total permanece em {formatarMoeda(order.total)}.</p>
      {!["pendente", "pago"].includes(order.status) && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">O pedido já avançou para o fornecedor. Confirme a troca com ele antes de salvar.</p>
      )}
      {order.itens.map((item, i) => {
        const edit = edits[i];
        const product = edit.productId ? products.get(edit.productId) : undefined;
        const update = (patch: Partial<ItemEdit>) => {
          setEdits(prev => prev.map((v, index) => index === i ? { ...v, ...patch } : v));
          setError("");
        };
        const sizes = tamanhosDisponiveis(product?.tipo ?? item.tipo, edit.genero === "Feminino")
          .filter(t => ADICIONAL_TAMANHO[t] === ADICIONAL_TAMANHO[item.tamanho]);
        return (
          <div key={i} className="space-y-3 rounded-lg border border-border p-3 text-sm">
            <p className="text-xs text-text-muted">Peça {i + 1} · {formatarMoeda(item.preco)} · Original: {describe(item)}</p>
            {item.prontaEntrega ? <p>Peça reservada no estoque. Troca indisponível.</p> : <>
              <p className="font-semibold">{product?.nome ?? item.nome}</p>
              <div className="flex gap-4 font-semibold text-purple-700">
                {item.quantityGroup ? (
                  <span className="font-normal text-text-muted">A promoção por quantidade exige o mesmo modelo.</span>
                ) : (
                  <button type="button" onClick={() => setPicker(picker === i ? null : i)}>{picker === i ? "Fechar busca" : "Trocar produto"}</button>
                )}
                <button type="button" onClick={() => { update(itemEdit(item)); setPicker(null); }}>Restaurar original</button>
              </div>
              {picker === i && <ModelPicker item={item} edit={edit} produtos={produtos} config={config}
                onSelect={p => { update({ productId: p.id }); setPicker(null); }} />}
              <div className="grid grid-cols-2 gap-3 font-semibold">
                <label>Gênero
                  <select className={field} value={edit.genero} disabled={!product?.feminino || !["P","M","G","GG"].includes(edit.tamanho)}
                    onChange={e => update({ genero: e.target.value })}>
                    <option>Masculino</option>
                    {(product?.feminino || edit.genero === "Feminino") && <option>Feminino</option>}
                  </select>
                </label>
                <label>Tamanho
                  <select className={field} value={edit.tamanho} onChange={e => update({ tamanho: e.target.value })}>
                    {sizes.map(t => <option key={t}>{t}</option>)}
                  </select>
                </label>
              </div>
              {item.personalizado && <div className="grid grid-cols-[1fr_6rem] gap-3 font-semibold">
                <label>Nome da estampa<input className={field} maxLength={40} value={edit.nomePersonalizado ?? ""}
                  onChange={e => update({ nomePersonalizado: e.target.value.toUpperCase() })} /></label>
                <label>Número<input className={field} inputMode="numeric" maxLength={4} value={edit.numeroPersonalizado ?? ""}
                  onChange={e => update({ numeroPersonalizado: e.target.value.replace(/\D/g, "") })} /></label>
              </div>}
            </>}
          </div>
        );
      })}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" onClick={onCancel} className="rounded-lg border border-border px-4 py-2">Cancelar</button>
        <button type="button" onClick={save} className="rounded-lg bg-purple-700 px-4 py-2 font-semibold text-white">
          {saving ? "Salvando…" : "Revisar alterações"}
        </button>
      </div>
    </fieldset>
  );
}
