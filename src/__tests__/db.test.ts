import { beforeEach, describe, it, expect, vi } from "vitest";
import { DEFAULT_CONFIG } from "../types";
import { clearCache, getCached, isCacheStale, setCache } from "../lib/cache";
import { supabase } from "../lib/supabase";
import { criarPedidoAdmin, formatPedidoDateTime, getLojaConfig, getPacotes, getPedidos, parseImageUrls, updatePacoteFinanceiro, updatePedidoAdminOrder, updatePedidoStatus } from "../lib/db";
import type { AdminOrderLine } from "../lib/adminOrder";
import { isFinancialSale } from "../lib/status";
import { calculateOwnerProfit } from "../../server/lib/owner-finance";

vi.mock("../lib/cache", () => ({
  clearCache: vi.fn(),
  getCached: vi.fn(),
  isCacheStale: vi.fn(),
  setCache: vi.fn(),
}));

vi.mock("../lib/supabase", () => ({
  supabase: { from: vi.fn(), rpc: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

function mockConfigFetch(data: { key: string; value: unknown }[]) {
  vi.mocked(supabase.from).mockReturnValue({
    select: vi.fn().mockResolvedValue({ data, error: null }),
  } as never);
}

describe("updatePacoteFinanceiro", () => {
  it.each([null, { id: "pacote-1" }])("only reports success when the database confirms a row (%j)", async (data) => {
    const maybeSingle = vi.fn().mockResolvedValue({ data, error: null });
    const select = vi.fn(() => ({ maybeSingle }));
    const eq = vi.fn(() => ({ select }));
    const update = vi.fn(() => ({ eq }));
    vi.mocked(supabase.from).mockReturnValue({ update } as never);

    const values = { custo: 478.4, frete: 0, taxa_importacao: 50.12, dolar_rate: 5.2, custos_itens_usd: { "pedido-1-0": 0, "pedido-1-1": 17 } };
    const saving = updatePacoteFinanceiro("pacote-1", values);
    if (data) await expect(saving).resolves.toBeUndefined();
    else await expect(saving).rejects.toThrow("Não foi possível atualizar este pacote");
    expect(update).toHaveBeenCalledWith(values);
    expect(eq).toHaveBeenCalledWith("id", "pacote-1");
  });

  it("loads saved shirt values and explicit zero freight when the package is reopened", async () => {
    vi.mocked(supabase.from).mockReturnValue({
      select: vi.fn(() => ({ order: vi.fn().mockResolvedValue({ data: [{
        id: "pacote-1", pedido_ids: ["pedido-1"], custo: 88.4, frete: 0, taxa_importacao: 50.12,
        dolar_rate: 5.2, custos_itens_usd: { "pedido-1-0": 0, "pedido-1-1": 17 },
      }], error: null }) })),
    } as never);
    await expect(getPacotes()).resolves.toMatchObject([{
      custo: 88.4, frete: 0, taxa_importacao: 50.12, custos_itens_usd: { "pedido-1-0": 0, "pedido-1-1": 17 },
    }]);
  });
});

describe("formatPedidoDateTime", () => {
  it("formats created_at in the Recife timezone", () => {
    expect(formatPedidoDateTime({
      created_at: "2026-10-03T00:57:42.50889+00:00",
      data: "03/10/2026",
      hora: "00:57",
    })).toEqual({ data: "02/10/2026", hora: "21:57" });
  });

  it("falls back to the original fields when created_at is invalid or absent", () => {
    const fallback = { data: "03/10/2026", hora: "00:57" };
    expect(formatPedidoDateTime({ ...fallback, created_at: "invalid" })).toEqual(fallback);
    expect(formatPedidoDateTime(fallback)).toEqual(fallback);
  });
});

describe("parseImageUrls", () => {
  // ── Array input ──

  it("returns the same array when given an array of strings", () => {
    const input = ["https://example.com/img1.jpg", "https://example.com/img2.jpg"];
    expect(parseImageUrls(input)).toEqual(input);
  });

  it("filters out falsy entries from arrays", () => {
    const input = ["https://example.com/img1.jpg", "", "https://example.com/img2.jpg", null as unknown as string, undefined as unknown as string];
    expect(parseImageUrls(input)).toEqual(["https://example.com/img1.jpg", "https://example.com/img2.jpg"]);
  });

  it("returns an empty array when given an empty array", () => {
    expect(parseImageUrls([])).toEqual([]);
  });

  it("returns an empty array when array contains only empty strings", () => {
    expect(parseImageUrls(["", ""])).toEqual([]);
  });

  // ── String input ──

  it("wraps a single string into an array", () => {
    expect(parseImageUrls("https://example.com/img.jpg")).toEqual(["https://example.com/img.jpg"]);
  });

  it("returns an empty array for an empty string", () => {
    expect(parseImageUrls("")).toEqual([]);
  });

  // ── null / undefined ──

  it("returns an empty array for null", () => {
    expect(parseImageUrls(null)).toEqual([]);
  });

  it("returns an empty array for undefined", () => {
    expect(parseImageUrls(undefined)).toEqual([]);
  });
});

describe("getLojaConfig", () => {
  it("fetches and caches config when the cache is stale", async () => {
    const cachedConfig = { ...DEFAULT_CONFIG, desconto_global: 10 };
    vi.mocked(getCached).mockReturnValue(cachedConfig);
    vi.mocked(isCacheStale).mockReturnValue(true);
    mockConfigFetch([{ key: "desconto_global", value: 20 }]);

    const config = await getLojaConfig();

    expect(config.desconto_global).toBe(20);
    expect(setCache).toHaveBeenCalledWith("loja_config", config);
    expect(supabase.from).toHaveBeenCalledWith("loja_config_publico");
  });

  it("returns fresh cached config without fetching", async () => {
    const cachedConfig = { ...DEFAULT_CONFIG, desconto_global: 10 };
    vi.mocked(getCached).mockReturnValue(cachedConfig);
    vi.mocked(isCacheStale).mockReturnValue(false);

    await expect(getLojaConfig()).resolves.toBe(cachedConfig);

    expect(supabase.from).not.toHaveBeenCalled();
    expect(setCache).not.toHaveBeenCalled();
  });
});

describe("criarPedidoAdmin", () => {
  const id = "UL-AABBCCDD";
  const line: AdminOrderLine = {
    produto: {
      id: "produto-1", nome: "Camisa 1", time: "Time", liga: "Liga", tipo: "Torcedor", temporada: "2026",
      feminino: true, yupoo_url: "https://example.com/camisa", imagem_urls: [], destaque: false,
      ordem_destaque: null, preco_customizado: null, promocao: false, promocao_tipo: null, promocao_valor: null,
      peca: null, created_at: "2026-01-01",
    },
    quantidade: 2, tamanho: "M", genero: "Feminino", personalizado: true,
    nomePersonalizado: "  silva ", numeroPersonalizado: "07",
  };

  function mockInsert(error: { code: string } | null = null) {
    const insert = vi.fn((row: Record<string, unknown>) => ({
      select: () => ({ single: async () => ({ data: error ? null : row, error }) }),
    }));
    vi.mocked(supabase.from).mockReturnValue({ insert } as never);
    return insert;
  }

  it("libera todas as peças de uma vez, sem pagamento, venda, reserva de estoque ou dados de cliente", async () => {
    const insert = mockInsert();
    const order = await criarPedidoAdmin(id, [
      line, { ...line, quantidade: 1, genero: "Masculino", tamanho: "G2", personalizado: false },
    ], DEFAULT_CONFIG);
    expect(supabase.from).toHaveBeenCalledWith("pedidos");
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      id, status: "pago", admin_order: true, admin_payment_exempt: true, total: 499.7,
      payment_method: null, mp_preference_id: null, mp_payment_id: null, endereco: null,
      pronta_entrega: false, reposicao: false,
    }));
    expect(supabase.rpc).not.toHaveBeenCalled();
    expect(clearCache).toHaveBeenCalledWith("pedidos");
    expect(order.itens).toHaveLength(3);
    expect(order.itens[0]).toMatchObject({
      productId: line.produto.id, yupooUrl: line.produto.yupoo_url, tamanho: "M", genero: "Feminino",
      feminino: true, nomePersonalizado: "SILVA", numeroPersonalizado: "07", preco: 169.9, prontaEntrega: false,
    });
    expect(order.itens[1]).toEqual(order.itens[0]);
    expect(order.itens[2]).toMatchObject({ feminino: false, personalizado: false, preco: 159.9 });
    expect(order.itens[2]).not.toHaveProperty("nomePersonalizado");
    expect(order.itens[2]).not.toHaveProperty("numeroPersonalizado");
  });

  it("exclui o pedido dos relatórios e do lucro dos sócios, inclusive após a entrega", async () => {
    mockInsert();
    const order = await criarPedidoAdmin(id, [line], DEFAULT_CONFIG);
    expect(isFinancialSale(order)).toBe(false);
    expect(isFinancialSale({ ...order, status: "entregue", pronta_entrega: true })).toBe(false);
    const sale = { ...order, admin_order: false, admin_payment_exempt: false };
    expect(isFinancialSale(sale)).toBe(true);
    expect(isFinancialSale({ ...sale, pronta_entrega: true })).toBe(false);
    expect(isFinancialSale({ ...sale, pronta_entrega: true, status: "entregue" })).toBe(true);
    expect(isFinancialSale({ ...sale, status: "pendente" })).toBe(false);
    expect(isFinancialSale({ ...sale, status: "cancelado" })).toBe(false);
    for (const status of ["pago", "entregue"]) {
      const profit = calculateOwnerProfit({
        orders: [{ ...order, status }], packages: [{ id: "pacote", pedido_ids: [id], custo: 100, frete: 10, taxa_importacao: 5 }],
        products: [], stock: [], config: [], extras: [],
      }, new Map());
      expect(profit).toMatchObject({ revenueCents: 0, pendingRevenueCents: 0, profitCents: 0, eligibleOrderCount: 0 });
    }
  });

  it("impede pedidos vazios, quantidades inválidas, modelos indisponíveis e estampas incompletas", async () => {
    await expect(criarPedidoAdmin(id, [], DEFAULT_CONFIG)).rejects.toThrow();
    for (const patch of [
      { quantidade: 0 }, { quantidade: 1.5 }, { quantidade: 9 }, { tamanho: "G2" }, { tamanho: "" },
      { nomePersonalizado: "  " }, { numeroPersonalizado: "x" }, { produto: { ...line.produto, tipo: "Polo" } },
    ]) {
      await expect(criarPedidoAdmin(id, [{ ...line, ...patch }], DEFAULT_CONFIG)).rejects.toThrow();
    }
    await expect(criarPedidoAdmin(id, [line, { ...line, quantidade: 7 }], DEFAULT_CONFIG)).rejects.toThrow();
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it("não confirma a criação sem permissão de admin", async () => {
    mockInsert({ code: "42501" });
    await expect(criarPedidoAdmin(id, [line], DEFAULT_CONFIG)).rejects.toThrow("Sem permissão");
    expect(clearCache).not.toHaveBeenCalled();
  });

  it("orienta a conferir o pedido quando uma nova tentativa encontra o mesmo ID", async () => {
    const insert = mockInsert({ code: "23505" });
    await expect(criarPedidoAdmin(id, [line], DEFAULT_CONFIG)).rejects.toThrow(`O pedido ${id} já existe`);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(clearCache).toHaveBeenCalledWith("pedidos");
  });
});

describe("updatePedidoAdminOrder", () => {
  it("returns the RPC result when marking a pending order as Admin", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: { status: "pago", admin_order: true, admin_payment_exempt: true },
      error: null,
    } as never);

    await expect(updatePedidoAdminOrder("pedido-1", true)).resolves.toEqual({
      status: "pago",
      admin_order: true,
      admin_payment_exempt: true,
    });
    expect(supabase.rpc).toHaveBeenCalledWith("set_pedido_admin_order", {
      p_order_id: "pedido-1",
      p_is_admin: true,
    });
  });

  it("returns pending when removing an unpaid Admin release", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: { status: "pendente", admin_order: false, admin_payment_exempt: false },
      error: null,
    } as never);

    await expect(updatePedidoAdminOrder("pedido-1", false)).resolves.toEqual({
      status: "pendente",
      admin_order: false,
      admin_payment_exempt: false,
    });
  });

  it("preserves a real paid response", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: { status: "pago", admin_order: false, admin_payment_exempt: false },
      error: null,
    } as never);

    await expect(updatePedidoAdminOrder("pedido-1", false)).resolves.toEqual({
      status: "pago",
      admin_order: false,
      admin_payment_exempt: false,
    });
  });

  it("rejects RPC errors", async () => {
    const rpcError = new Error("rpc failed");
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: rpcError } as never);

    await expect(updatePedidoAdminOrder("pedido-1", true)).rejects.toBe(rpcError);
  });

  it.each(["PGRST202", "42883"])("reports a missing RPC for %s", async (code) => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: null,
      error: { code, message: "function does not exist" },
    } as never);

    await expect(updatePedidoAdminOrder("pedido-1", true)).rejects.toThrow(
      "A atualização de pedidos Admin requer aplicar auto_release_admin_orders.sql no Supabase.",
    );
  });
});

describe("updatePedidoStatus", () => {
  it("clears the Admin payment exemption when marking an order as paid", async () => {
    const eq = vi.fn().mockResolvedValue({ error: null });
    const update = vi.fn().mockReturnValue({ eq });
    vi.mocked(supabase.from).mockReturnValue({ update } as never);

    await updatePedidoStatus("pedido-1", "pago");

    expect(update).toHaveBeenCalledWith({ status: "pago", admin_payment_exempt: false });
    expect(eq).toHaveBeenCalledWith("id", "pedido-1");
  });
});

describe("getPedidos", () => {
  it("keeps valid status history and normalizes invalid values to an array", async () => {
    vi.mocked(getCached).mockReturnValue(undefined);
    const history = [{ status: "pago", from_status: "pendente", changed_at: "2026-10-07T13:01:00.000Z" }];
    const base = {
      id: "pedido-1",
      data: "07/10/2026",
      hora: "10:00",
      itens: [],
      total: 100,
      status: "pago",
      endereco: null,
      payment_method: null,
      mp_preference_id: null,
      mp_payment_id: null,
      admin_order: null,
      pronta_entrega: null,
      reposicao: null,
      created_at: "2026-10-07T13:00:00.000Z",
    };
    const order = vi.fn().mockResolvedValue({
      data: [
        { ...base, status_history: history },
        { ...base, id: "pedido-2", status_history: null },
        { ...base, id: "pedido-3", status_history: { invalid: true } },
      ],
      error: null,
    });
    vi.mocked(supabase.from).mockReturnValue({
      select: vi.fn().mockReturnValue({ order }),
    } as never);

    await expect(getPedidos()).resolves.toMatchObject([
      { status_history: history },
      { status_history: [] },
      { status_history: [] },
    ]);
  });
});
