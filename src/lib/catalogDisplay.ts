import type { DbProduto } from "./db";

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
