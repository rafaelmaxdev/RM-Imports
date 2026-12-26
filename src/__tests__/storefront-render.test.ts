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
    for (const product of produtos) expect(page).toContain(">" + product.nome + "</h3>");
  });

  it("keeps gender in the version tag without reserving extra rows", () => {
    const cards = [produtos[0], { ...produtos[1], feminino: false }];
    const page = renderToStaticMarkup(h(MemoryRouter, {}, h(Loja, { ...props, produtos: cards })));
    const grid = page.slice(page.indexOf('id="catalogo"'));
    expect(grid).toContain(">Torcedor (F e M)</span>");
    expect(grid).toContain(">Torcedor</span>");
    expect(grid).toContain(">2026/2027</span>");
    expect(grid).not.toContain("Masculino e feminino");
    expect(grid).not.toContain("Sob encomenda");
    expect(grid).not.toMatch(/<h3[^>]*(line-clamp|h-\[2\.6em\])/);
  });

  it("keeps the discount above the price when the row mixes regular and sale items", () => {
    const sale = { ...produtos[1], promocao: true, promocao_tipo: "porcentagem" as const, promocao_valor: 15 };
    const page = renderToStaticMarkup(h(MemoryRouter, {}, h(Loja, { ...props, produtos: [produtos[0], sale] })));
    const card = page.slice(page.indexOf(">" + sale.nome + "</h3>"));
    expect(card).toMatch(/>15% OFF<.*>R\$.*line-through/);
  });

  it("shows the team, year, edition and player in the visible NBA title", () => {
    const nome = "Regata Miami Heat 2026/2027 Icon Preta — Herro #14";
    const nba = { ...produtos[0], nome, time: "Miami Heat", liga: "NBA", tipo: "NBA", feminino: false };
    const page = renderToStaticMarkup(h(MemoryRouter, {}, h(Loja, { ...props, produtos: [nba] })));
    expect(page).toContain(">" + nome + "</h3>");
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
