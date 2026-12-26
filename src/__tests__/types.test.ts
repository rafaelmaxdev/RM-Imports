import { describe, it, expect } from "vitest";
import {
  getPrecoProduto,
  calcularPreco,
  formatarMoeda,
  gerarId,
  montarMensagemPacote,
  montarMensagemItem,
  DEFAULT_CONFIG,
  ADICIONAL_TAMANHO,
  precoPersonalizacao,
  TAMANHO_FORNECEDOR,
  type LojaConfig,
  type Order,
  type OrderItem,
} from "../types";
import { montarNome, isRetro, formatarValor } from "../ProdutoForm";
import { formatarTelefoneBrasileiro, normalizarTelefonesWhitelist, parseAnoTemporada } from "../lib/utils";

// ---------------------------------------------------------------------------
// Helper to create a config with specific category-level promo active
// ---------------------------------------------------------------------------
function categoriaEmPromocao(tipo: string, ativa = true): LojaConfig {
  return {
    ...DEFAULT_CONFIG,
    promocao_ativa: { ...DEFAULT_CONFIG.promocao_ativa, [tipo]: ativa },
  };
}

describe("DEFAULT_CONFIG", () => {
  it("uses R$149.90 for the current support kit base prices", () => {
    expect([
      DEFAULT_CONFIG.precos_base.Torcedor,
      DEFAULT_CONFIG.precos_base.Goleiro,
      DEFAULT_CONFIG.precos_base.Treinamento,
    ]).toEqual([149.90, 149.90, 149.90]);
  });
});

// ---------------------------------------------------------------------------
// getPrecoProduto
// ---------------------------------------------------------------------------
describe("getPrecoProduto", () => {
  const configComPrecosDeLancamento: LojaConfig = {
    ...DEFAULT_CONFIG,
    precos_base: {
      ...DEFAULT_CONFIG.precos_base,
      Torcedor: 149.90,
      Jogador: 189.90,
    },
  };

  it("keeps launch prices for current, future and invalid seasons", () => {
    for (const temporada of [undefined, "2026/2027", "2027/2028", "25/26", "sem temporada"]) {
      const r = getPrecoProduto("Torcedor", configComPrecosDeLancamento, null, undefined, null, undefined, temporada);
      expect(r.base).toBe(149.90);
    }
  });

  it("applies default previous-season discounts to Torcedor and Jogador", () => {
    const torcedor = getPrecoProduto("Torcedor", configComPrecosDeLancamento, null, undefined, null, undefined, "2025/2026");
    const jogador = getPrecoProduto("Jogador", configComPrecosDeLancamento, null, undefined, null, undefined, "2025/2026");

    expect(torcedor.base).toBeCloseTo(139.90, 2);
    expect(jogador.base).toBeCloseTo(179.90, 2);
  });

  it("does not discount Retrô products", () => {
    const config = {
      ...configComPrecosDeLancamento,
      desconto_temporada_anterior: { ...DEFAULT_CONFIG.desconto_temporada_anterior, Retrô: 50 },
    };
    const r = getPrecoProduto("Manga Longa Retrô", config, null, undefined, null, undefined, "2025/2026");

    expect(r.base).toBe(DEFAULT_CONFIG.precos_base["Manga Longa Retrô"]);
  });

  it.each([0, -1, 100, 101, Number.NaN])("ignores invalid seasonal discount %p", (desconto) => {
    const config = {
      ...configComPrecosDeLancamento,
      desconto_temporada_anterior: { ...DEFAULT_CONFIG.desconto_temporada_anterior, Torcedor: desconto },
    };
    const r = getPrecoProduto("Torcedor", config, null, undefined, null, undefined, "2025/2026");

    expect(r.base).toBe(149.90);
  });

  // ── Individual product promos ──

  it("returns base when no promo info given and category promo is off", () => {
    const r = getPrecoProduto("Jogador", DEFAULT_CONFIG);
    expect(r.base).toBe(169.90);
    expect(r.promo).toBeNull();
    expect(r.emPromocao).toBe(false);
    expect(r.promocaoTipo).toBeNull();
    expect(r.badge).toBeNull();
  });

  it("applies porcentagem promo", () => {
    const r = getPrecoProduto("Jogador", DEFAULT_CONFIG, null, "porcentagem", 10);
    const expected = Math.round((169.90 - 169.90 * 0.1) * 100) / 100;
    expect(r.base).toBe(169.90);
    expect(r.promo).toBe(expected);
    expect(r.emPromocao).toBe(true);
    expect(r.promocaoTipo).toBe("porcentagem");
    expect(r.promocaoValor).toBe(10);
    expect(r.badge).toBe("PROMO");
    expect(r.discountLabel).toBe("10% OFF");
  });

  it("applies porcentagem promo with custom base", () => {
    const r = getPrecoProduto("Jogador", DEFAULT_CONFIG, 199.90, "porcentagem", 15);
    // Discount is always based on the base price (169.90), not the custom price
    const expected = Math.round((169.90 - 169.90 * 0.15) * 100) / 100;
    expect(r.base).toBe(169.90);
    expect(r.promo).toBe(expected);
    expect(r.badge).toBe("PROMO");
    expect(r.discountLabel).toBe("15% OFF");
  });

  it("applies novo_preco promo", () => {
    const r = getPrecoProduto("Jogador", DEFAULT_CONFIG, 139.90, "novo_preco");
    expect(r.base).toBe(169.90);
    expect(r.promo).toBe(139.90);
    expect(r.emPromocao).toBe(true);
    expect(r.promocaoTipo).toBe("novo_preco");
    expect(r.promocaoValor).toBeNull();
    expect(r.badge).toBe("PROMO");
    expect(r.discountLabel).toBe("18% OFF"); // (169.90-139.90)/169.90 ≈ 17.66% → rounded 18%
  });

  it("applies novo_preco with 0 discount (same price)", () => {
    const r = getPrecoProduto("Torcedor", DEFAULT_CONFIG, 149.90, "novo_preco");
    expect(r.base).toBe(149.90);
    expect(r.promo).toBe(149.90);
    expect(r.emPromocao).toBe(true);
    expect(r.badge).toBe("PROMO");
    expect(r.discountLabel).toBe("0% OFF");
  });

  it("applies leve_pague promo", () => {
    const r = getPrecoProduto("Torcedor", DEFAULT_CONFIG, null, "leve_pague");
    expect(r.base).toBe(149.90);
    expect(r.promo).toBeNull();
    expect(r.emPromocao).toBe(true);
    expect(r.promocaoTipo).toBe("leve_pague");
    expect(r.badge).toBe("PROMO");
    expect(r.discountLabel).toBe("Leve 2, pague 1");
  });

  it("applies leve_3_pague_2 promo", () => {
    const r = getPrecoProduto("Torcedor", DEFAULT_CONFIG, null, "leve_3_pague_2");
    expect(r.base).toBe(149.90);
    expect(r.promo).toBeNull();
    expect(r.emPromocao).toBe(true);
    expect(r.promocaoTipo).toBe("leve_3_pague_2");
    expect(r.badge).toBe("PROMO");
    expect(r.discountLabel).toBe("Leve 3, pague 2");
  });

  // Individual product promos take priority over category promos
  it("gives priority to individual promo over category promo", () => {
    const cfg = categoriaEmPromocao("Torcedor", true);
    const r = getPrecoProduto("Torcedor", cfg, null, "porcentagem", 25);
    expect(r.badge).toBe("PROMO");
    expect(r.discountLabel).toBe("25% OFF");
    expect(r.promocaoTipo).toBe("porcentagem");
    expect(r.promo).toBeLessThan(r.base);
  });

  // ── Category-level promo ──

  it("applies category-level promo when promocao_ativa is true", () => {
    const r = getPrecoProduto("Torcedor", categoriaEmPromocao("Torcedor", true));
    expect(r.base).toBe(149.90);
    expect(r.promo).toBe(109.90);
    expect(r.emPromocao).toBe(true);
    expect(r.promocaoTipo).toBeNull();
    expect(r.promocaoValor).toBeNull();
    expect(r.badge).toBe("PROMO");
    expect(r.discountLabel).toBe("27% OFF");
  });

  it("does not apply category-level promo when promocao_ativa is false", () => {
    const r = getPrecoProduto("Torcedor", categoriaEmPromocao("Torcedor", false));
    expect(r.base).toBe(149.90);
    expect(r.promo).toBeNull();
    expect(r.emPromocao).toBe(false);
    expect(r.badge).toBeNull();
  });

  // ── Custom price overrides category promo ──

  it("custom price overrides category promo", () => {
    const cfg = categoriaEmPromocao("Torcedor", true);
    const r = getPrecoProduto("Torcedor", cfg, 119.90);
    // Custom price (119.90) should override category promo price (109.90)
    // Discount should be based on base price (149.90)
    expect(r.base).toBe(149.90);
    expect(r.promo).toBe(119.90);
    expect(r.emPromocao).toBe(true);
    expect(r.badge).toBe("PROMO");
    expect(r.discountLabel).toBe("20% OFF");
  });

  // ── Unknown / fallback ──

  it("uses fallback base price for unknown tipo", () => {
    const r = getPrecoProduto("TipoDesconhecido", DEFAULT_CONFIG);
    expect(r.base).toBe(89.90);
    expect(r.promo).toBeNull();
  });

  it("uses custom precoCustomizado as promo when lower than base price", () => {
    const r = getPrecoProduto("NBA", DEFAULT_CONFIG, 159.90);
    expect(r.base).toBe(189.90);
    expect(r.promo).toBe(159.90);
    expect(r.emPromocao).toBe(true);
    expect(r.badge).toBe("PROMO");
    expect(r.discountLabel).toBe("16% OFF");
  });

  it("uses custom precoCustomizado as base when equal or higher than base price", () => {
    const r = getPrecoProduto("NBA", DEFAULT_CONFIG, 250.00);
    expect(r.base).toBe(250.00);
    expect(r.promo).toBeNull();
    expect(r.emPromocao).toBe(false);
  });

  // ── Edge: porcentagem with null valor does NOT apply ──

  it("does not apply porcentagem when valor is null/undefined", () => {
    const r = getPrecoProduto("Jogador", DEFAULT_CONFIG, null, "porcentagem", null);
    expect(r.promo).toBeNull();
    expect(r.emPromocao).toBe(false);
  });

  it("does not apply porcentagem when valor is 0", () => {
    const r = getPrecoProduto("Jogador", DEFAULT_CONFIG, null, "porcentagem", 0);
    expect(r.promo).toBeNull();
    expect(r.emPromocao).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// calcularPreco
// ---------------------------------------------------------------------------
describe("calcularPreco", () => {
  it("returns base price for standard size without personalization", () => {
    expect(calcularPreco("Torcedor", "M", false)).toBe(149.90);
  });

  it("adds surcharge for G2", () => {
    expect(calcularPreco("Torcedor", "G2", false)).toBe(149.90 + ADICIONAL_TAMANHO["G2"]);
  });

  it("adds surcharge for G3", () => {
    expect(calcularPreco("Torcedor", "G3", false)).toBe(149.90 + ADICIONAL_TAMANHO["G3"]);
  });

  it("no surcharge for standard sizes (P, M, G, GG, G1)", () => {
    for (const size of ["P", "M", "G", "GG", "G1"]) {
      expect(calcularPreco("Torcedor", size, false)).toBe(149.90);
    }
  });

  it("adds personalization cost", () => {
    expect(calcularPreco("Jogador", "M", true)).toBe(169.90 + precoPersonalizacao("Jogador"));
  });

  it("adds personalization cost for Torcedor (R$20)", () => {
    expect(calcularPreco("Torcedor", "M", true)).toBe(149.90 + precoPersonalizacao("Torcedor"));
    expect(precoPersonalizacao("Torcedor")).toBe(20.00);
  });

  it("uses the checkout's R$25 personalization for Manga Longa Torcedor", () => {
    expect(precoPersonalizacao("Manga Longa Torcedor")).toBe(25.00);
  });

  it("adds both size surcharge and personalization", () => {
    expect(calcularPreco("Jogador", "G3", true)).toBe(169.90 + ADICIONAL_TAMANHO["G3"] + precoPersonalizacao("Jogador"));
  });

  it("applies porcentagem promo before size/personalization surcharges", () => {
    const precoPromo = Math.round((169.90 - 169.90 * 0.2) * 100) / 100;
    const expected = precoPromo + ADICIONAL_TAMANHO["G2"] + precoPersonalizacao("Jogador");
    expect(calcularPreco("Jogador", "G2", true, undefined, null, "porcentagem", 20)).toBe(expected);
  });

  it("applies category promo with size surcharge", () => {
    const cfg = categoriaEmPromocao("Jogador", true);
    const expected = 139.90 + ADICIONAL_TAMANHO["G3"];
    expect(calcularPreco("Jogador", "G3", false, cfg)).toBe(expected);
  });

  it("uses custom precoCustomizado when provided (novo_preco)", () => {
    expect(calcularPreco("NBA", "M", false, undefined, 159.90, "novo_preco")).toBe(159.90);
  });

  it("returns base price for unknown type with size surcharge", () => {
    expect(calcularPreco("Desconhecido", "G2", false)).toBe(89.90 + ADICIONAL_TAMANHO["G2"]);
  });

  it("leve_pague promo returns base price (promo is null, so base used) plus surcharges", () => {
    expect(calcularPreco("Torcedor", "M", false, undefined, null, "leve_pague")).toBe(149.90);
  });
});

// ---------------------------------------------------------------------------
// formatarMoeda
// ---------------------------------------------------------------------------
describe("formatarMoeda", () => {
  it("formats whole number in BRL", () => {
    expect(formatarMoeda(129.90)).toBe("R$ 129,90");
  });

  it("formats zero", () => {
    expect(formatarMoeda(0)).toBe("R$ 0,00");
  });

  it("formats large values", () => {
    expect(formatarMoeda(1234.56)).toBe("R$ 1.234,56");
  });

  it("formats values with no cents", () => {
    expect(formatarMoeda(100)).toBe("R$ 100,00");
  });

  it("formats very small decimal", () => {
    expect(formatarMoeda(0.5)).toBe("R$ 0,50");
  });

  it("formats thousands with grouping", () => {
    expect(formatarMoeda(10000)).toBe("R$ 10.000,00");
  });
});

// ---------------------------------------------------------------------------
// gerarId
// ---------------------------------------------------------------------------
describe("gerarId", () => {
  it("starts with UL-", () => {
    expect(gerarId()).toMatch(/^UL-/);
  });

  it("has total length of 11 characters (UL- + 8)", () => {
    const id = gerarId();
    expect(id.length).toBe(11);
  });

  it("contains only valid characters after UL-", () => {
    const id = gerarId();
    const suffix = id.slice(3);
    expect(suffix).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
  });

  it("excludes easily confused chars (0, O, I, 1)", () => {
    const id = gerarId();
    const suffix = id.slice(3);
    expect(suffix).not.toContain("0");
    expect(suffix).not.toContain("O");
    expect(suffix).not.toContain("I");
    expect(suffix).not.toContain("1");
  });

  it("generates unique IDs over multiple calls", () => {
    const ids = new Set<string>();
    for (let i = 0; i < 100; i++) {
      ids.add(gerarId());
    }
    expect(ids.size).toBe(100);
  });
});

// ---------------------------------------------------------------------------
// montarMensagemPacote
// ---------------------------------------------------------------------------
describe("montarMensagemPacote", () => {
  const baseItem: OrderItem = {
    nome: "Camisa Flamengo 2025 Versão Torcedor",
    tipo: "Torcedor",
    temporada: "2025/2026",
    tamanho: "M",
    genero: "Masculino",
    personalizado: false,
    preco: 129.90,
    yupooUrl: "https://yupoo.com/item123",
    feminino: false,
  };

  function makeOrder(overrides: Partial<Order> = {}): Order {
    return {
      id: "UL-TEST1234",
      data: "24/05/2026",
      hora: "14:30",
      itens: [baseItem],
      total: 129.90,
      status: "pendente",
      ...overrides,
    };
  }

  it("includes order header and item details for single order", () => {
    const msg = montarMensagemPacote([makeOrder()]);
    expect(msg).toContain("Tamanho: M");
    expect(msg).toContain("Modelo: Torcedor");
    expect(msg).toContain("Masculino");
  });

  it("maps tamanho via TAMANHO_FORNECEDOR", () => {
    const item = { ...baseItem, tamanho: "G2" };
    const order = makeOrder({ itens: [item] });
    const msg = montarMensagemPacote([order]);
    expect(msg).toContain(`Tamanho: ${TAMANHO_FORNECEDOR["G2"]}`);
  });

  it("falls back to original tamanho when not in TAMANHO_FORNECEDOR", () => {
    const item = { ...baseItem, tamanho: "XXL" };
    const order = makeOrder({ itens: [item] });
    const msg = montarMensagemPacote([order]);
    expect(msg).toContain("Tamanho: XXL");
  });

  it("includes feminine gender in the last line", () => {
    const item = { ...baseItem, feminino: true, genero: "Feminino" };
    const order = makeOrder({ itens: [item] });
    const msg = montarMensagemPacote([order]);
    expect(msg).toContain("Modelo: Torcedor\nTamanho: M\nFeminino");
  });

  it("includes the exact personalized format", () => {
    const item = {
      ...baseItem,
      personalizado: true,
      nomePersonalizado: "Raul",
      numeroPersonalizado: "9",
    };
    const order = makeOrder({ itens: [item] });
    const msg = montarMensagemPacote([order]);
    expect(msg).toContain("Nome: Raul\nNúmero: 9\nModelo: Torcedor\nTamanho: M\nMasculino");
  });

  it("ommits personalization when not applicable", () => {
    const msg = montarMensagemPacote([makeOrder()]);
    expect(msg).not.toContain("Nome:");
    expect(msg).not.toContain("Número:");
  });

  it("handles multiple orders", () => {
    const order1 = makeOrder({ id: "UL-AAAA1111", itens: [baseItem] });
    const order2 = makeOrder({ id: "UL-BBBB2222", itens: [baseItem, baseItem] });
    const msg = montarMensagemPacote([order1, order2]);
    expect(msg).toContain("-------");
  });

  it("uses N/A when yupooUrl is empty", () => {
    const item = { ...baseItem, yupooUrl: "" };
    const order = makeOrder({ itens: [item] });
    const msg = montarMensagemPacote([order]);
    expect(msg).not.toContain("Link:");
  });

  it("preserves the accent in Retrô", () => {
    const item = { ...baseItem, tipo: "Retrô" };
    const order = makeOrder({ itens: [item] });
    const msg = montarMensagemPacote([order]);
    expect(msg).toContain("Modelo: Retrô");
  });

  it("does not include resumo section", () => {
    const msg = montarMensagemPacote([makeOrder()]);
    expect(msg).not.toContain("Resumo do Pacote:");
  });
});

// ---------------------------------------------------------------------------
// montarMensagemItem
// ---------------------------------------------------------------------------
describe("montarMensagemItem", () => {
  const baseItem: OrderItem = {
    nome: "Camisa Flamengo 2025 Versão Torcedor",
    tipo: "Torcedor",
    temporada: "2025/2026",
    tamanho: "M",
    genero: "Masculino",
    personalizado: false,
    preco: 129.90,
    yupooUrl: "https://yupoo.com/item123",
    feminino: false,
  };

  it("formats a non-personalized item in Portuguese", () => {
    const msg = montarMensagemItem(baseItem);
    expect(msg).toBe("Modelo: Torcedor\nTamanho: M\nMasculino");
  });

  it("maps tamanho via TAMANHO_FORNECEDOR", () => {
    const item = { ...baseItem, tamanho: "GG" };
    expect(montarMensagemItem(item)).toContain(`Tamanho: ${TAMANHO_FORNECEDOR["GG"]}`);
  });

  it.each([
    ["P", "P"],
    ["G", "G"],
    ["GG", "XL"],
    ["G1", "2XL"],
    ["G2", "3XL"],
    ["G3", "4XL"],
    ["S", "P"],
    ["L", "G"],
    ["XL", "XL"],
    ["2XL", "2XL"],
    ["3XL", "3XL"],
    ["4XL", "4XL"],
  ])("maps tamanho %s to %s", (tamanho, esperado) => {
    const item = { ...baseItem, tamanho };
    expect(montarMensagemItem(item)).toContain(`Tamanho: ${esperado}`);
  });

  it("includes feminine gender in the last line", () => {
    const item = { ...baseItem, feminino: true, genero: "Feminino" };
    expect(montarMensagemItem(item)).toBe("Modelo: Torcedor\nTamanho: M\nFeminino");
  });

  it("preserves an unknown uppercase tamanho", () => {
    const item = { ...baseItem, tamanho: "XXL" };
    expect(montarMensagemItem(item)).toContain("Tamanho: XXL");
  });

  it("does not include personalization when not applicable", () => {
    const item = { ...baseItem, feminino: true, genero: "Masculino" };
    const msg = montarMensagemItem(item);
    expect(msg).not.toContain("Nome:");
    expect(msg).not.toContain("Número:");
  });

  it("includes personalization when item is personalized", () => {
    const item = {
      ...baseItem,
      personalizado: true,
      nomePersonalizado: "Raul",
      numeroPersonalizado: "9",
    };
    const msg = montarMensagemItem(item);
    expect(msg).toBe("Nome: Raul\nNúmero: 9\nModelo: Torcedor\nTamanho: M\nMasculino");
  });

  it("preserves the accent in Retrô", () => {
    const item = { ...baseItem, tipo: "Retrô" };
    expect(montarMensagemItem(item)).toContain("Modelo: Retrô");
  });
});

// ---------------------------------------------------------------------------
// montarNome (from ProdutoForm)
// ---------------------------------------------------------------------------
describe("montarNome", () => {
  it("returns empty string when essential fields are missing", () => {
    expect(montarNome("", "Torcedor", "2025/2026", "", "", "camisa")).toBe("");
    expect(montarNome("Flamengo", "", "2025/2026", "", "", "camisa")).toBe("");
    expect(montarNome("Flamengo", "Torcedor", "", "", "", "camisa")).toBe("");
  });

  it("returns custom name when nomeCustom is provided", () => {
    expect(montarNome("Flamengo", "Torcedor", "2025/2026", "CAMISA ESPECIAL", "", "camisa")).toBe("CAMISA ESPECIAL");
  });

  it('builds name with "Camisa" for non-retro camisa', () => {
    expect(montarNome("Flamengo", "Torcedor", "2025/2026", "", "", "camisa")).toBe(
      "Camisa Flamengo 2025/2026 Versão Torcedor"
    );
  });

  it('builds name with "Regata" for regata peca', () => {
    expect(montarNome("Flamengo", "Torcedor", "2025/2026", "", "", "regata")).toBe(
      "Regata Flamengo 2025/2026 Versão Torcedor"
    );
  });

  it('builds name with "Retrô" for retro tipo', () => {
    expect(montarNome("Flamengo", "Retrô", "2008", "", "", "camisa")).toBe(
      "Camisa Flamengo 2008 Retrô"
    );
  });

  it('builds name with "Regata Retrô" for regata retro', () => {
    expect(montarNome("Flamengo", "Retrô", "2008", "", "", "regata")).toBe(
      "Regata Flamengo 2008 Retrô"
    );
  });

  it("includes localizacao in parentheses when provided", () => {
    expect(montarNome("Flamengo", "Torcedor", "2025/2026", "", "Casa", "camisa")).toBe(
      "Camisa Flamengo 2025/2026 Versão Torcedor (Casa)"
    );
  });

  it("includes localizacao for retro as well", () => {
    expect(montarNome("Flamengo", "Retrô", "2008", "", "Fora", "camisa")).toBe(
      "Camisa Flamengo 2008 Retrô (Fora)"
    );
  });

  it("includes Terceira localizacao", () => {
    expect(montarNome("Flamengo", "Torcedor", "2025/2026", "", "Terceira", "camisa")).toBe(
      "Camisa Flamengo 2025/2026 Versão Torcedor (Terceira)"
    );
  });

  it("does not add empty parentheses when localizacao is empty", () => {
    const result = montarNome("Flamengo", "Torcedor", "2025/2026", "", "", "camisa");
    expect(result).not.toContain("()");
  });

  it("handles Jogador tipo with regata", () => {
    expect(montarNome("Brasil", "Jogador", "2026", "", "", "regata")).toBe(
      "Regata Brasil 2026 Versão Jogador"
    );
  });

  it("handles Seleções gap format (1992/1994)", () => {
    expect(montarNome("Brasil", "Retrô", "1992/1994", "", "", "camisa")).toBe(
      "Camisa Brasil 1992/1994 Retrô"
    );
  });

  it("handles Seleções gap format with localizacao", () => {
    expect(montarNome("Brasil", "Retrô", "1992/1994", "", "Casa", "camisa")).toBe(
      "Camisa Brasil 1992/1994 Retrô (Casa)"
    );
  });
});

// ---------------------------------------------------------------------------
// isRetro (from ProdutoForm)
// ---------------------------------------------------------------------------
describe("isRetro", () => {
  // Clubes (isAno=false): limite 2021
  it("returns false for current club season (2025/2026)", () => {
    expect(isRetro("2025/2026", false)).toBe(false);
  });

  it("returns true for old club season (2020/2021)", () => {
    expect(isRetro("2020/2021", false)).toBe(true);
  });

  it("returns true for club season exactly at cutoff (2021/2022)", () => {
    expect(isRetro("2021/2022", false)).toBe(true);
  });

  it("returns false for club season just above cutoff (2022/2023)", () => {
    expect(isRetro("2022/2023", false)).toBe(false);
  });

  it("handles short format for clubs (21/22 → retro)", () => {
    expect(isRetro("21/22", false)).toBe(true);
  });

  it("handles short format for clubs (25/26 → not retro)", () => {
    expect(isRetro("25/26", false)).toBe(false);
  });

  it("handles short format for clubs (98/99 → retro)", () => {
    expect(isRetro("98/99", false)).toBe(true);
  });

  // Seleções (isAno=true): limite 2022
  it("returns false for current Seleção year (2026)", () => {
    expect(isRetro("2026", true)).toBe(false);
  });

  it("returns true for old Seleção year (2020)", () => {
    expect(isRetro("2020", true)).toBe(true);
  });

  it("returns true for Seleção year exactly at cutoff (2022)", () => {
    expect(isRetro("2022", true)).toBe(true);
  });

  it("returns false for Seleção year just above cutoff (2023)", () => {
    expect(isRetro("2023", true)).toBe(false);
  });

  // Seleções com gap (1992/1994): usa o primeiro ano
  it("returns true for Seleção gap format (1992/1994)", () => {
    expect(isRetro("1992/1994", true)).toBe(true);
  });

  it("returns false for Seleção gap format (2024/2026)", () => {
    expect(isRetro("2024/2026", true)).toBe(false);
  });

  it("uses first year for retro check in Seleção gap (2022/2024 → retro)", () => {
    expect(isRetro("2022/2024", true)).toBe(true);
  });

  it("uses first year for retro check in Seleção gap (2023/2025 → not retro)", () => {
    expect(isRetro("2023/2025", true)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// parseAnoTemporada (from Loja)
// ---------------------------------------------------------------------------
describe("parseAnoTemporada", () => {
  it("parses full year format (2025/2026)", () => {
    expect(parseAnoTemporada("2025/2026")).toBe(2025);
  });

  it("parses gap format (1992/1994)", () => {
    expect(parseAnoTemporada("1992/1994")).toBe(1992);
  });

  it("parses short format (25/26)", () => {
    expect(parseAnoTemporada("25/26")).toBe(2025);
  });

  it("parses short format for 90s (98/99)", () => {
    expect(parseAnoTemporada("98/99")).toBe(1998);
  });

  it("parses single year (2026)", () => {
    expect(parseAnoTemporada("2026")).toBe(2026);
  });

  it("returns 0 for invalid input", () => {
    expect(parseAnoTemporada("abc")).toBe(0);
  });
});

describe("normalizarTelefonesWhitelist", () => {
  it("normalizes, deduplicates, splits and rejects whitelist phones", () => {
    expect(normalizarTelefonesWhitelist("(11) 99999-8888\n+55 (11) 98765-4321, 5511999998888; 5511987654321")).toEqual({
      telefones: ["5511999998888", "5511987654321"],
      invalido: null,
    });
    expect(normalizarTelefonesWhitelist("abc")).toEqual({ telefones: [], invalido: "abc" });
  });
});

describe("formatarTelefoneBrasileiro", () => {
  it("formats mobile phones", () => {
    expect(formatarTelefoneBrasileiro("11999998888")).toBe("(11) 99999-8888");
  });

  it("formats landline phones", () => {
    expect(formatarTelefoneBrasileiro("1133334444")).toBe("(11) 3333-4444");
  });

  it("removes the Brazilian country prefix from stored values", () => {
    expect(formatarTelefoneBrasileiro("5511999998888")).toBe("(11) 99999-8888");
  });

  it("keeps a reasonable progressive format while typing", () => {
    expect(formatarTelefoneBrasileiro("119")).toBe("(11) 9");
  });
});

// ---------------------------------------------------------------------------
// formatarValor (from ProdutoForm)
// ---------------------------------------------------------------------------
describe("formatarValor", () => {
  it("allows digits and slash for temporada format", () => {
    expect(formatarValor("2025/2026")).toBe("2025/2026");
  });

  it("allows digits and slash for Seleção gap format", () => {
    expect(formatarValor("1992/1994")).toBe("1992/1994");
  });

  it("allows single year for Seleções", () => {
    expect(formatarValor("2026")).toBe("2026");
  });

  it("strips non-numeric characters except slash", () => {
    expect(formatarValor("20a2b5/2c0d2e6")).toBe("2025/2026");
  });

  it("handles short format", () => {
    expect(formatarValor("25/26")).toBe("25/26");
  });
});
