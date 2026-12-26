import { describe, expect, it } from "vitest";
import { catalogTitle, relatedProductsFor } from "../lib/catalogDisplay";
import { nextPromotionDeadline } from "../hooks/usePromotionClock";
import { sizeTablesFor } from "../sizeChartData";
import { DEFAULT_CONFIG } from "../types";
import type { DbProduto } from "../lib/db";

const sport: DbProduto = {
  id: "sport", time: "Sport Recife", liga: "Brasileirão", tipo: "Torcedor", temporada: "2026/2027",
  nome: "Camisa Sport Recife 2026/2027 Versão Torcedor (Casa)", feminino: true,
  imagem_urls: [], yupoo_url: "", destaque: false, ordem_destaque: null, preco_customizado: null,
  promocao: false, promocao_tipo: null, promocao_valor: null, peca: "camisa", created_at: "",
};

describe("catalog cards", () => {
  it("distinguishes home, away and retro kits without changing custom names", () => {
    expect(catalogTitle(sport)).toBe("Sport Recife · Casa");
    expect(catalogTitle({ ...sport, nome: sport.nome.replace("Casa", "Fora") })).toBe("Sport Recife · Fora");
    expect(catalogTitle({ ...sport, tipo: "Retrô", nome: "Camisa Sport Recife 2026/2027 Retrô (Terceira)" })).toBe("Sport Recife · Terceira");
    expect(catalogTitle({ ...sport, nome: "Sport 120 anos" })).toBe("Sport 120 anos");
  });

  it("puts the NBA player and number before the edition", () => {
    const regata = { ...sport, time: "Miami Heat", tipo: "NBA", nome: "Regata Miami Heat 2026/2027 Icon Preta — Herro #14" };
    expect(catalogTitle(regata)).toBe("Herro #14 · Icon Preta");
  });

  it("prioritizes other models for the same team and rotates ties after the current product", () => {
    const items = [
      { ...sport, id: "a" }, sport, { ...sport, id: "b" },
      { ...sport, id: "c", time: "Santa Cruz" }, { ...sport, id: "d", tipo: "Retrô", temporada: "1987" },
    ];
    expect(relatedProductsFor(sport, items).map((p) => p.id)).toEqual(["b", "a", "d", "c"]);
  });
});

describe("in-place size guide", () => {
  it("opens the correct women's table and preserves the supplier measurements", () => {
    const [fan] = sizeTablesFor("Torcedor", true, sport.nome);
    expect(fan.rows.find((row) => row.tam === "M")?.largura).toBe("41-44");
    const [player] = sizeTablesFor("Jogador", true, sport.nome);
    expect(player.rows.find((row) => row.tam === "M")?.largura).toBe("37-40");
  });

  it("does not substitute an unrelated table for unavailable measurements", () => {
    expect(sizeTablesFor("Polo", true, "")).toEqual([]);
    expect(sizeTablesFor("Manga Longa Jogador", false, "")[0].rows.some((row) => row.tam === "G2")).toBe(false);
  });

  it("selects known NBA cuts, without confusing a player's name with the brand", () => {
    expect(sizeTablesFor("NBA", false, "Regata Swingman").map((table) => table.title)).toEqual(["NBA — Swingman"]);
    expect(sizeTablesFor("NBA", false, "Regata Mitchell & Ness").map((table) => table.title)).toEqual(["NBA — Mitchell & Ness Retrô"]);
    expect(sizeTablesFor("NBA", false, "Regata Cavaliers — Mitchell #45")).toHaveLength(2);
    expect(sizeTablesFor("NBA", false, "Regata Classic Edition")[0].title).toContain("Retrô");
  });
});

describe("promotion invalidation", () => {
  it("does not schedule a catalog timer for an indefinite or missing campaign", () => {
    expect(nextPromotionDeadline(DEFAULT_CONFIG, 0)).toBeNull();
    expect(nextPromotionDeadline({ ...DEFAULT_CONFIG, black_friday: "manual", desconto_global_ends_at: "invalid" }, 0)).toBeNull();
  });

  it("chooses only the next deadline and ignores deadlines that already passed", () => {
    const config = {
      ...DEFAULT_CONFIG,
      black_friday: "2026-12-03T03:00:00Z",
      desconto_global_ends_at: "2026-12-01T03:00:00Z",
      promocoes_time: { Sport: { tipo: "porcentagem", valor: 10, preco: null, ends_at: "2026-12-02T03:00:00Z" } },
    };
    const deadlines = [config.desconto_global_ends_at, config.promocoes_time.Sport.ends_at, config.black_friday].map(Date.parse);
    expect(nextPromotionDeadline(config, 0)).toBe(deadlines[0]);
    expect(nextPromotionDeadline(config, deadlines[0])).toBe(deadlines[1]);
    expect(nextPromotionDeadline(config, deadlines[1])).toBe(deadlines[2]);
    expect(nextPromotionDeadline(config, deadlines[2])).toBeNull();
  });
});
