import { describe, expect, it } from "vitest";
import { editItem, itemEdit, samePrice, type EditProduct } from "../../server/lib/order-edit";
import type { OrderItem } from "../types";

const config = {
  precos_base: { "Retrô": 189.90, "Manga Longa Retrô": 209.90, Torcedor: 149.90 },
  black_friday: "2020-12-01T00:00:00Z",
};
const original: OrderItem = {
  productId: "fora-do-catalogo", nome: "São Paulo", temporada: "1999/2000", tipo: "Retrô",
  tamanho: "GG", genero: "Masculino", feminino: false, yupooUrl: "",
  personalizado: true, nomePersonalizado: "TESTE", numeroPersonalizado: "8",
  preco: 151.92, precoBase: 189.90,
};
const real: EditProduct = {
  id: "real", nome: "Real Madrid", temporada: "2001/2002", tipo: "Retrô",
  feminino: false, yupoo_url: "album",
};
const edit = { ...itemEdit(original), productId: real.id, numeroPersonalizado: "11" };

describe("troca de modelo no pedido", () => {
  it("preserva o modelo do grupo promocional mesmo na peça paga e permite corrigir seu tamanho", () => {
    const paid = { ...original, preco: 214.90, precoBase: 214.90, quantityGroup: 2 as const };
    const products = new Map([[real.id, real]]);
    expect(() => editItem(paid, edit, products, config)).toThrow("promoção por quantidade");
    expect(editItem(paid, { ...itemEdit(paid), tamanho: "M" }, products, config))
      .toEqual({ ...paid, tamanho: "M" });
    expect(editItem({ ...paid, quantityGroup: undefined }, edit, products, config).productId).toBe(real.id);
  });

  it("permite buscar e trocar após a Black Friday mesmo sem o produto original no catálogo", () => {
    expect(samePrice(original, real, "GG", config)).toBe(true);
    expect(editItem(original, edit, new Map([[real.id, real]]), config)).toEqual({
      ...original, productId: real.id, nome: real.nome, temporada: real.temporada,
      yupooUrl: real.yupoo_url, numeroPersonalizado: "11",
    });
  });

  it("exige que a base e o valor pago coincidam ao reconstruir a promoção", () => {
    for (const precoBase of [undefined, 199.90]) {
      expect(samePrice({ ...original, precoBase }, real, "GG", config)).toBe(false);
    }
    expect(samePrice({ ...original, preco: 150 }, real, "GG", config)).toBe(false);
    const long = { ...real, tipo: "Manga Longa Retrô" };
    expect(() => editItem(original, edit, new Map([[long.id, long]]), config)).toThrow("mesmo preço");
  });

  it("considera o adicional de tamanho fora do desconto", () => {
    const large = { ...original, tamanho: "G2", precoBase: 159.90, preco: 129.92 };
    const fan = { ...real, tipo: "Torcedor" };
    expect(samePrice(large, fan, "G2", config)).toBe(true);
    expect(samePrice(large, fan, "G3", config)).toBe(false);
  });

  it("mantém a troca pelo preço atual e as restrições de variante e estoque", () => {
    expect(samePrice({ ...original, preco: 214.90, precoBase: undefined }, real, "GG", config)).toBe(true);
    const products = new Map([[real.id, real]]);
    expect(() => editItem(original, { ...edit, genero: "Feminino" }, products, config)).toThrow("indisponível");
    expect(() => editItem({ ...original, prontaEntrega: true }, edit, products, config)).toThrow("estoque");
  });
});
