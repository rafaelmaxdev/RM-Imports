import type { DbProduto } from "./db";
import { nbaPlayer } from "../../server/lib/nba-jerseys";

type DisplayProduct = Pick<DbProduto, "nome" | "time" | "tipo" | "temporada">;

// Keep hand-written names intact. The regular season and version already
// have their own tags, so lead with the details that distinguish two kits.
export function catalogTitle(product: DisplayProduct): string {
  const { nome, time, tipo, temporada } = product;
  const player = nbaPlayer(product);
  if (player) {
    const edition = player.model.replace(/^(Regata|Camisa) /, "").replace(`${time} ${temporada} `, "");
    return `${player.label} · ${edition}`;
  }
  const model = tipo === "Retrô" ? tipo : `Versão ${tipo}`;
  const base = `Camisa ${time} ${temporada} ${model}`;
  if (nome === base) return time;
  if (nome.startsWith(`${base} (`) && nome.endsWith(")")) {
    return `${time} · ${nome.slice(base.length + 2, -1)}`;
  }
  return nome;
}

export function relatedProductsFor(produto: DbProduto, products: DbProduto[]): DbProduto[] {
  const current = products.findIndex(({ id }) => id === produto.id);
  return products
    .map((item, index) => ({
      item,
      score: Number(item.time === produto.time) * 4
        + Number(item.liga === produto.liga)
        + Number(item.tipo === produto.tipo)
        + Number(item.temporada === produto.temporada),
      distance: (index - current + products.length) % products.length,
    }))
    .filter(({ item }) => item.id !== produto.id)
    .sort((a, b) => b.score - a.score || a.distance - b.distance)
    .slice(0, 4)
    .map(({ item }) => item);
}
