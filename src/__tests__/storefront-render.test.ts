import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "../types";
import type { DbProduto } from "../lib/db";
import Loja from "../Loja";
import ProductPage from "../ProductPage";

vi.mock("../lib/supabase", () => ({ supabase: {} }));
vi.mock("../CartContext", () => ({ useCart: () => ({ addToCart: vi.fn() }) }));

const produtos: DbProduto[] = ["Casa", "Fora"].map(model => ({
  id: model, time: "Sport Recife", liga: "Brasileirão", tipo: "Torcedor", temporada: "2026/2027",
  nome: "Camisa Sport Recife 2026/2027 Versão Torcedor (" + model + ")", feminino: true,
  imagem_urls: ["https://photo.yupoo.com/a/large.jpg"], yupoo_url: "", destaque: false,
  ordem_destaque: null, preco_customizado: null, promocao: false, promocao_tipo: null,
  promocao_valor: null, peca: "camisa", created_at: "",
}));
const props = { produtos, config: DEFAULT_CONFIG };

describe("rendered storefront", () => {
  it("places the mobile search first and distinguishes team variants in the grid", () => {
    const page = renderToStaticMarkup(h(MemoryRouter, {}, h(Loja, props)));
    expect(page).toContain('type="search"');
    expect(page.indexOf('type="search"')).toBeLessThan(page.indexOf('id="catalogo"'));
    expect(page).toContain("Sport Recife · Casa");
    expect(page).toContain("Sport Recife · Fora");
  });

  it("opens the women's product with its matching size guide and size CTA", () => {
    const entry = { pathname: "/produto/Casa", state: { genero: "feminino" } };
    const page = renderToStaticMarkup(h(MemoryRouter, { initialEntries: [entry] },
      h(Routes, {}, h(Route, { path: "/produto/:id", element: h(ProductPage, props) }))));
    expect(page).toMatch(/aria-pressed="true"[^>]*>Feminino/);
    expect(page).toContain('<dialog aria-label="Guia de tamanhos"');
    expect(page).toContain("41-44");
    expect(page).toContain("Escolher tamanho");
  });
});
