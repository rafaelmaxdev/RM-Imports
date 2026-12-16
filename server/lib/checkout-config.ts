import type { ServerCheckoutConfig } from "./checkout.js";

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asNumberRecord(value: unknown): Record<string, number> | null {
  return isObject(value) ? value as Record<string, number> : null;
}

function asBooleanRecord(value: unknown): Record<string, boolean> | null {
  return isObject(value) ? value as Record<string, boolean> : null;
}

export function buildConfig(rows: unknown): ServerCheckoutConfig {
  const config: ServerCheckoutConfig = {
    precos_base: {},
    precos_promocao: {},
    promocao_ativa: {},
    promocoes_time: {},
    desconto_global: null,
    desconto_global_ends_at: null,
    pronta_entrega_markup: 20,
    ano_temporada_lancamento: 2026,
    desconto_temporada_anterior: {
      Torcedor: 6.671,
      Jogador: 5.266,
      Retrô: 0,
      "Manga Longa Torcedor": 0,
      "Manga Longa Jogador": 0,
      "Manga Longa Retrô": 0,
      Goleiro: 0,
      Treinamento: 0,
      Polo: 0,
      NBA: 0,
    },
  };

  if (!Array.isArray(rows)) return config;

  for (const rawRow of rows) {
    if (!isObject(rawRow) || typeof rawRow.key !== "string") continue;
    switch (rawRow.key) {
      case "precos_base":
        config.precos_base = asNumberRecord(rawRow.value) ?? config.precos_base;
        break;
      case "precos_promocao":
        config.precos_promocao = asNumberRecord(rawRow.value) ?? config.precos_promocao;
        break;
      case "promocao_ativa":
        config.promocao_ativa = asBooleanRecord(rawRow.value) ?? config.promocao_ativa;
        break;
      case "promocoes_time":
        if (isObject(rawRow.value)) config.promocoes_time = rawRow.value as ServerCheckoutConfig["promocoes_time"];
        break;
      case "desconto_global":
        if (typeof rawRow.value === "number") config.desconto_global = rawRow.value;
        break;
      case "desconto_global_ends_at":
        if (rawRow.value === null || typeof rawRow.value === "string") config.desconto_global_ends_at = rawRow.value;
        break;
      case "black_friday":
        if (typeof rawRow.value === "string") config.black_friday = rawRow.value;
        break;
      case "pronta_entrega_markup":
        if (typeof rawRow.value === "number") config.pronta_entrega_markup = rawRow.value;
        break;
      case "ano_temporada_lancamento":
        if (typeof rawRow.value === "number") config.ano_temporada_lancamento = rawRow.value;
        break;
      case "desconto_temporada_anterior":
        config.desconto_temporada_anterior = asNumberRecord(rawRow.value) ?? config.desconto_temporada_anterior;
        break;
    }
  }

  return config;
}
