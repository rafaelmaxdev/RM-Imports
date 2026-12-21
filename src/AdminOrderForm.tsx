import { useMemo, useState } from "react";
import { calculateServerItemPrice } from "../server/lib/checkout";
import { fixedPrint } from "../server/lib/fixed-print";
import { nbaPlayer } from "../server/lib/nba-jerseys";
import type { AdminOrderLine } from "./lib/adminOrder";
import { MAX_ITENS_PACOTE } from "./lib/status";
import { criarPedidoAdmin, type DbProduto } from "./lib/db";
import { buscaPorPalavras } from "./lib/utils";
import {
  formatarMoeda, gerarId, getCachedImageUrl, tamanhosDisponiveis, TIPOS_SEM_PERSONALIZACAO,
  type LojaConfig, type Order,
} from "./types";

const field = "rounded-md border border-border bg-card-bg px-3 py-2 text-sm text-primary";

function ProdutoResumo({ produto, feminino }: { produto: DbProduto; feminino?: boolean }) {
  const imagemFeminina = feminino && produto.imagem_urls_feminina?.[0];
  const imagem = imagemFeminina || produto.imagem_urls[0];
  return (
    <div className="flex min-w-0 items-center gap-3">
      {imagem && (
        <img className="size-12 shrink-0 rounded-lg object-cover" alt="" loading="lazy"
          src={getCachedImageUrl(imagem, imagemFeminina ? null : produto.cached_image_urls, 0, "small")} />
      )}
      <div className="min-w-0">
        <div className="text-sm font-semibold text-primary">{produto.nome}</div>
        <div className="text-xs text-text-muted">{produto.tipo} · {produto.temporada}</div>
      </div>
    </div>
  );
}

export function BuscaProduto({ produtos, inicial, onSelect, mensagemVazia = "Nenhum produto encontrado." }: {
  produtos: DbProduto[];
  inicial: boolean;
  onSelect: (produto: DbProduto) => void;
  mensagemVazia?: string;
}) {
  const [busca, setBusca] = useState("");
  const [limite, setLimite] = useState(20);
  const resultados = useMemo(() => busca.trim()
    ? produtos.filter((p) => buscaPorPalavras(busca, [p.nome, p.time, p.liga, p.tipo, p.temporada].join(" ")))
    : produtos, [busca, produtos]);

  return (
    <div>
      <label className="block text-sm font-semibold">
        {inicial ? "Buscar produto" : "Adicionar outro produto"}
        <input type="search" className={`${field} mt-2 w-full font-normal`} placeholder="Nome, time, tipo ou temporada"
          value={busca} onChange={(e) => { setBusca(e.target.value); setLimite(20); }} />
      </label>
      {(inicial || busca.trim()) && (
        <div className="mt-2 max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border">
          {resultados.length === 0 && <p className="p-4 text-sm text-text-muted">{mensagemVazia}</p>}
          {resultados.slice(0, limite).map((produto) => (
            <button key={produto.id} type="button" className="flex w-full cursor-pointer items-center justify-between gap-2 p-2 text-left hover:bg-bg-base"
              onClick={() => { onSelect(produto); setBusca(""); setLimite(20); }}>
              <ProdutoResumo produto={produto} />
              <span className="px-2 text-xl text-purple-700" aria-hidden="true">+</span>
            </button>
          ))}
          {resultados.length > limite && (
            <button type="button" className="w-full cursor-pointer p-2 text-sm font-semibold text-purple-700"
              onClick={() => setLimite(limite + 20)}>Mostrar mais</button>
          )}
        </div>
      )}
    </div>
  );
}

export default function AdminOrderForm({ produtos, config, onCancel, onCreated }: {
  produtos: DbProduto[];
  config: LojaConfig;
  onCancel: () => void;
  onCreated: (order: Order) => void;
}) {
  // Uma nova tentativa após falha de conexão reutiliza o mesmo ID.
  const [id] = useState(gerarId);
  const [lines, setLines] = useState<AdminOrderLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const count = lines.reduce((sum, line) => sum + line.quantidade, 0);
  const total = lines.reduce((sum, line) =>
    sum + calculateServerItemPrice(line.produto, line, config).preco * line.quantidade, 0);
  const complete = count > 0 && lines.every((line) => line.tamanho &&
    (!line.personalizado || (line.nomePersonalizado.trim() && line.numeroPersonalizado)));

  async function save() {
    if (!complete || saving) return;
    setSaving(true);
    setError("");
    try {
      onCreated(await criarPedidoAdmin(id, lines, config));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao criar o pedido Admin.");
      setSaving(false);
    }
  }

  return (
    <fieldset disabled={saving} aria-busy={saving} className="min-w-0 space-y-5 rounded-md bg-card-bg p-4 shadow-card sm:p-6">
      <div>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xl font-bold text-primary">Novo pedido Admin</h2>
          <button type="button" onClick={onCancel} className="cursor-pointer py-2 text-sm font-semibold text-text-muted hover:text-primary">
            Cancelar
          </button>
        </div>
        <p className="mt-1 text-sm text-text-muted">Liberado para Pacotes sem cobrança. Não entra na receita nem no lucro.</p>
      </div>

      {lines.map((line, index) => {
        const { produto, genero, quantidade, personalizado } = line;
        const feminino = genero === "Feminino";
        const tamanhos = tamanhosDisponiveis(produto.tipo, feminino);
        const estampa = fixedPrint(produto.id) ?? nbaPlayer(produto);
        function update(patch: Partial<AdminOrderLine>) {
          setLines(lines.map((item, i) => i === index ? { ...item, ...patch } : item));
        }
        return (
          <div key={index} className="space-y-3 rounded-md border border-border p-3">
            <div className="flex items-start justify-between gap-2">
              <ProdutoResumo produto={produto} feminino={feminino} />
              <button type="button" className="cursor-pointer py-1.5 text-xs font-semibold text-red-700"
                onClick={() => setLines(lines.filter((_, i) => i !== index))}>Remover</button>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label>Modelo
                <select className={`${field} ml-2`} value={genero} disabled={!produto.feminino}
                  onChange={(e) => update({ genero: e.target.value === "Feminino" ? "Feminino" : "Masculino", tamanho: "" })}>
                  <option>Masculino</option>
                  {produto.feminino && <option>Feminino</option>}
                </select>
              </label>
              <label>Qtd.
                <select className={`${field} ml-2`} value={quantidade} onChange={(e) => update({ quantidade: Number(e.target.value) })}>
                  {Array.from({ length: MAX_ITENS_PACOTE - count + quantidade }, (_, i) => <option key={i}>{i + 1}</option>)}
                </select>
              </label>
            </div>
            <fieldset className="flex flex-wrap gap-1.5">
              <legend className="mb-1.5 text-sm">Tamanho</legend>
              {tamanhos.map((tamanho) => (
                <button type="button" key={tamanho} aria-pressed={line.tamanho === tamanho}
                  onClick={() => update({ tamanho })}
                  className="min-h-10 min-w-10 cursor-pointer rounded-lg border border-border px-2 text-sm font-semibold aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-white">
                  {tamanho}
                </button>
              ))}
            </fieldset>
            {estampa ? <p className="text-sm text-text-muted">Estampa fixa · {estampa.label}</p>
              : !TIPOS_SEM_PERSONALIZACAO.includes(produto.tipo) && (
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input type="checkbox" checked={personalizado} className="size-4 accent-primary"
                    onChange={(e) => update({ personalizado: e.target.checked })} />
                  Personalizar com nome e número
                </label>
              )}
            {personalizado && (
              <div className="grid grid-cols-[1fr_6rem] gap-2">
                <input aria-label="Nome da estampa" className={`${field} min-w-0`} placeholder="Nome" maxLength={40}
                  value={line.nomePersonalizado} onChange={(e) => update({ nomePersonalizado: e.target.value.toUpperCase() })} />
                <input aria-label="Número da estampa" className={`${field} min-w-0`} placeholder="Número" inputMode="numeric" maxLength={4}
                  value={line.numeroPersonalizado} onChange={(e) => update({ numeroPersonalizado: e.target.value.replace(/\D/g, "") })} />
              </div>
            )}
          </div>
        );
      })}

      {count < MAX_ITENS_PACOTE && (
        <BuscaProduto produtos={produtos} inicial={!count} onSelect={(produto) => setLines([...lines, {
          produto, quantidade: 1, tamanho: "", genero: "Masculino", personalizado: false,
          nomePersonalizado: "", numeroPersonalizado: "",
        }])} />
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div aria-live="polite">
          <div className="text-sm font-semibold">{count}/{MAX_ITENS_PACOTE} peças</div>
          <div className="text-sm text-text-muted">Valor de referência · {formatarMoeda(total)}</div>
        </div>
        <button type="button" disabled={!complete || saving} onClick={save}
          className="min-h-11 cursor-pointer rounded-md bg-purple-700 px-5 text-sm font-bold text-white hover:bg-purple-800 disabled:cursor-not-allowed disabled:opacity-50">
          {saving ? "Criando…" : "Criar pedido Admin"}
        </button>
      </div>
    </fieldset>
  );
}
