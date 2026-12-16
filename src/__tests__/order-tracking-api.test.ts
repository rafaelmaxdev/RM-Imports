import type { VercelRequest, VercelResponse } from "@vercel/node";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createOrderAccessToken } from "../../server/lib/security";

const {
  createClientMock,
  consumeRateLimitMock,
  fromMock,
  isAdminTokenMock,
  rpcMock,
  fetchMock,
} = vi.hoisted(() => {
  const from = vi.fn();
  const rpc = vi.fn();
  const supabase = { from, rpc, auth: { getUser: vi.fn() } };
  return {
    createClientMock: vi.fn(() => supabase),
    consumeRateLimitMock: vi.fn(),
    fromMock: from,
    isAdminTokenMock: vi.fn(),
    rpcMock: rpc,
    fetchMock: vi.fn(),
  };
});

vi.mock("@supabase/supabase-js", () => ({ createClient: createClientMock }));
vi.mock("../../server/lib/cors.js", () => ({ setCorsHeaders: vi.fn() }));
vi.mock("../../server/lib/security.js", async () => {
  const actual = await vi.importActual<typeof import("../../server/lib/security.js")>(
    "../../server/lib/security.js",
  );
  return {
    ...actual,
    consumeRateLimit: consumeRateLimitMock,
    isAdminToken: isAdminTokenMock,
  };
});

vi.stubEnv("VITE_SUPABASE_URL", "https://unit-test.supabase.co");
vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "dummy-service-role-key");
vi.stubEnv("MP_ACCESS_TOKEN", "");
vi.stubGlobal("fetch", fetchMock);

const { default: handler } = await import("../../api/order/[[...path]].ts");

const SERVICE_SECRET = "dummy-service-role-key";
const ORDER_ID = "UL-KZX9AL76";
const OTHER_ORDER_ID = "UL-ABCDEFGH";
const PHONE = "5581999999999";
const PHONE_INPUT = "(81) 99999-9999";
const WRONG_PHONE_INPUT = "(81) 88888-8888";
const PUBLIC_ORDER_FIELDS = "id,data,hora,itens,total,status,endereco,payment_method,mp_preference_id,pronta_entrega,created_at,telefone_normalizado,cupom_codigo,cupom_desconto";
const PUBLIC_ORDER_FIELDS_WITH_HISTORY = `${PUBLIC_ORDER_FIELDS},status_history`;

const orderRow: Record<string, unknown> = {
  id: ORDER_ID,
  data: "07/10/2026",
  hora: "10:00",
  itens: JSON.stringify([{ nome: "Camisa", quantidade: 1, preco: 100 }]),
  total: 100,
  status: "pago",
  endereco: JSON.stringify({ cidade: "Recife", cpf: "52998224725", accessToken: "address-secret" }),
  payment_method: "pix",
  mp_preference_id: "preference-test",
  pronta_entrega: false,
  created_at: "2026-10-07T13:00:00.000Z",
  telefone_normalizado: PHONE,
  cupom_codigo: "PROMO10",
  cupom_desconto: 10,
  status_history: [{
    status: "pago",
    from_status: "pendente",
    changed_at: "2026-10-07T13:01:00.000Z",
    source: "mercado_pago",
    buyer: "private-data",
    cpf: "52998224725",
    accessToken: "history-secret",
  }],
  cpf: "52998224725",
  accessToken: "raw-order-secret",
};

let selectedFields: string[];
let queriedTables: string[];
let filters: [string, unknown][];
let row: Record<string, unknown> | null;
let queryResults: { data: Record<string, unknown> | null; error: unknown }[];

type FakeQuery = {
  select: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
  maybeSingle: ReturnType<typeof vi.fn>;
};

function makeQuery(): FakeQuery {
  const query = {} as FakeQuery;
  query.select = vi.fn().mockImplementation((fields: string) => {
    selectedFields.push(fields);
    return query;
  });
  query.eq = vi.fn().mockImplementation((field: string, value: unknown) => {
    filters.push([field, value]);
    return query;
  });
  query.maybeSingle = vi.fn().mockImplementation(async () => queryResults.shift() ?? { data: row, error: null });
  return query;
}

type RequestOptions = {
  id?: string;
  query?: Record<string, string | string[] | undefined>;
  headers?: Record<string, string | string[] | undefined>;
};

function makeRequest({ id = ORDER_ID, query = {}, headers = {} }: RequestOptions = {}): VercelRequest {
  const path = query.path ?? id;
  return {
    method: "GET",
    query: { ...query, path },
    headers,
    url: `/api/order/${typeof path === "string" ? path : id}`,
    socket: { remoteAddress: "127.0.0.1" },
  } as unknown as VercelRequest;
}

function makeResponse() {
  const result: { statusCode: number; body: unknown; ended: boolean } = {
    statusCode: 200,
    body: undefined,
    ended: false,
  };
  const response = {
    status(code: number) {
      result.statusCode = code;
      return response;
    },
    json(body: unknown) {
      result.body = body;
      return response;
    },
    end() {
      result.ended = true;
      return response;
    },
    setHeader: vi.fn(),
  } as unknown as VercelResponse;
  return { response, result };
}

async function invoke(options: RequestOptions = {}) {
  const { response, result } = makeResponse();
  await handler(makeRequest(options), response);
  return result;
}

function expectPublicRead() {
  expect(queriedTables).toEqual(["pedidos"]);
  expect(selectedFields).toEqual([PUBLIC_ORDER_FIELDS_WITH_HISTORY]);
  expect(selectedFields.every((fields) => !/\*|email|cpf|buyer|secret|nome_cliente/i.test(fields))).toBe(true);
  expect(rpcMock).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
}

beforeEach(() => {
  selectedFields = [];
  queriedTables = [];
  filters = [];
  row = { ...orderRow };
  queryResults = [];
  fromMock.mockReset();
  rpcMock.mockReset();
  consumeRateLimitMock.mockReset().mockResolvedValue(true);
  isAdminTokenMock.mockReset().mockResolvedValue(false);
  fetchMock.mockReset();
  fromMock.mockImplementation((table: string) => {
    queriedTables.push(table);
    if (table !== "pedidos") throw new Error(`unexpected table: ${table}`);
    return makeQuery();
  });
});

describe("POST /api/order editItems", () => {
  const item = { productId: "original", nome: "Camisa", tipo: "Torcedor", temporada: "2026",
    tamanho: "M", genero: "Masculino", feminino: false, personalizado: false, preco: 100, yupooUrl: "" };
  const product = { id: "novo", nome: "Outro modelo", tipo: "Torcedor", temporada: "2026",
    feminino: true, yupoo_url: "nova-url", preco_customizado: 100 };
  const update = vi.fn();

  async function edit(patch: Record<string, unknown>, original = item) {
    const request = makeRequest();
    request.method = "POST";
    request.body = { action: "editItems", original: [original], status: "pago", edits: [{ ...original, ...patch }] };
    const { response, result } = makeResponse();
    await handler(request, response);
    return result;
  }

  beforeEach(() => {
    update.mockReset();
    isAdminTokenMock.mockResolvedValue(true);
    row = { status: "pago", itens: [item] };
    fromMock.mockImplementation((table: string) => {
      if (table === "produtos") return { select: () => ({ in: () => ({ data: [product] }) }) };
      if (table === "loja_config") return { select: () => ({ data: [] }) };
      return { ...makeQuery(), update: update.mockReturnValue(makeQuery()) };
    });
  });

  it("requires admin access before reading the order", async () => {
    isAdminTokenMock.mockResolvedValue(false);
    expect((await edit({ tamanho: "G" })).statusCode).toBe(403);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("updates only items and takes product details from the catalog", async () => {
    expect((await edit({ productId: "novo", preco: 1, genero: "Feminino", tamanho: "G" })).statusCode).toBe(200);
    expect(update).toHaveBeenCalledWith({ itens: [{ ...item, productId: "novo", nome: product.nome,
      genero: "Feminino", feminino: true, tamanho: "G", yupooUrl: "nova-url" }] });
    expect(filters).toContainEqual(["itens", JSON.stringify([item])]);
  });

  it("rejects different prices, paid size upgrades and new personalization", async () => {
    const original = { ...item, preco: 99 };
    row = { status: "pago", itens: [original] };
    for (const change of [{ productId: "novo", preco: 99 }, { tamanho: "G2" }, { nomePersonalizado: "ANA" }]) {
      expect((await edit(change, original)).statusCode).toBe(400);
    }
    expect(update).not.toHaveBeenCalled();
  });

  it("allows corrections to an existing print and size even for a discontinued model", async () => {
    const original = { ...item, personalizado: true, nomePersonalizado: "ANA", numeroPersonalizado: "9" };
    row = { status: "pago", itens: [original] };
    expect((await edit({ numeroPersonalizado: "x" }, original)).statusCode).toBe(400);
    expect((await edit({ tamanho: "G", nomePersonalizado: "bia", numeroPersonalizado: "10" }, original)).statusCode).toBe(200);
    expect(update).toHaveBeenCalledWith({ itens: [{ ...original, nomePersonalizado: "BIA", numeroPersonalizado: "10", tamanho: "G" }] });
  });

  it("rejects stale orders and reserved stock", async () => {
    const reserved = { ...item, prontaEntrega: true };
    row = { status: "pago", itens: [reserved] };
    expect((await edit({ tamanho: "G" })).statusCode).toBe(409);
    expect((await edit({ tamanho: "G" }, reserved)).statusCode).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });
});

describe("GET /api/order", () => {
  it("returns 401 for an ID without phone and does not query orders", async () => {
    const result = await invoke();

    expect(result.statusCode).toBe(401);
    expect(fromMock).not.toHaveBeenCalled();
    expect(result.body).toEqual({ error: "Informe o telefone usado no pedido." });
  });

  it("returns 404 for the wrong phone without exposing an access token", async () => {
    const result = await invoke({ headers: { "x-order-phone": WRONG_PHONE_INPUT } });

    expect(result.statusCode).toBe(404);
    expect(result.body).toEqual({ error: "Pedido não encontrado." });
    expect(result.body).not.toHaveProperty("orderAccessToken");
    expectPublicRead();
  });

  it("authorizes the correct phone header and returns public history fields", async () => {
    const result = await invoke({ headers: { "x-order-phone": PHONE_INPUT } });
    const body = result.body as Record<string, unknown>;

    expect(result.statusCode).toBe(200);
    expect(body.cupom_codigo).toBe("PROMO10");
    expect(body.cupom_desconto).toBe(10);
    expect(body.status_history).toEqual([{
      status: "pago",
      from_status: "pendente",
      changed_at: "2026-10-07T13:01:00.000Z",
      source: "mercado_pago",
    }]);
    expect(body).not.toHaveProperty("telefone_normalizado");
    expect(body).not.toHaveProperty("email");
    expect(body).not.toHaveProperty("cpf");
    expect(JSON.stringify(body)).not.toContain("52998224725");
    expect(JSON.stringify(body)).not.toContain("secret");
    expectPublicRead();
  });

  it("keeps only allowed status sources and no arbitrary history fields", async () => {
    row = {
      ...orderRow,
      status_history: [
        { status: "pago", changed_at: "2026-10-07T13:01:00.000Z", source: "status_transition", cpf: "private" },
        { status: "em_producao", changed_at: "2026-10-08T13:01:00.000Z", source: "store_reported", token: "private" },
        { status: "a_caminho", changed_at: "2026-10-09T13:01:00.000Z", source: "unexpected", secret: "private" },
      ],
    };

    const result = await invoke({ headers: { "x-order-phone": PHONE_INPUT } });

    expect(result.statusCode).toBe(200);
    expect((result.body as Record<string, unknown>).status_history).toEqual([
      { status: "pago", changed_at: "2026-10-07T13:01:00.000Z", source: "status_transition" },
      { status: "em_producao", changed_at: "2026-10-08T13:01:00.000Z", source: "store_reported" },
      { status: "a_caminho", changed_at: "2026-10-09T13:01:00.000Z" },
    ]);
    expect(JSON.stringify(result.body)).not.toMatch(/private|unexpected/);
    expectPublicRead();
  });

  it("keeps the legacy phone query working", async () => {
    const result = await invoke({ query: { phone: PHONE_INPUT } });

    expect(result.statusCode).toBe(200);
    expect((result.body as Record<string, unknown>).cupom_codigo).toBe("PROMO10");
    expectPublicRead();
  });

  it("does not let a spoofed or unknown phone authorize an order", async () => {
    const result = await invoke({
      query: { phone: PHONE_INPUT },
      headers: { "x-order-phone": WRONG_PHONE_INPUT },
    });

    expect(result.statusCode).toBe(404);
    expect(result.body).not.toHaveProperty("orderAccessToken");
    expectPublicRead();
  });

  it("accepts a valid order token from the header without a phone", async () => {
    const token = createOrderAccessToken(ORDER_ID, SERVICE_SECRET);
    const result = await invoke({ headers: { "x-order-token": token } });

    expect(result.statusCode).toBe(200);
    expect((result.body as Record<string, unknown>).orderAccessToken).toBe(token);
    expectPublicRead();
  });

  it("rejects a token signed for another order before querying", async () => {
    const token = createOrderAccessToken(OTHER_ORDER_ID, SERVICE_SECRET);
    const result = await invoke({ headers: { "x-order-token": token } });

    expect(result.statusCode).toBe(401);
    expect(fromMock).not.toHaveBeenCalled();
    expect(result.body).not.toHaveProperty("orderAccessToken");
  });

  it("ignores token and accessToken query parameters", async () => {
    const token = createOrderAccessToken(ORDER_ID, SERVICE_SECRET);
    const result = await invoke({ query: { token, accessToken: token } });

    expect(result.statusCode).toBe(401);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("returns 400 for an invalid order ID", async () => {
    const result = await invoke({ id: "UL-invalid" });

    expect(result.statusCode).toBe(400);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("returns 429 before touching the database when rate limited", async () => {
    consumeRateLimitMock.mockResolvedValueOnce(false);

    const result = await invoke({ headers: { "x-order-phone": PHONE_INPUT } });

    expect(result.statusCode).toBe(429);
    expect(fromMock).not.toHaveBeenCalled();
    expect(isAdminTokenMock).not.toHaveBeenCalled();
  });

  it("requires a phone for payment lookup without an order ID", async () => {
    const result = await invoke({
      id: undefined,
      query: { path: "search", payment: "123456789" },
    });

    expect(result.statusCode).toBe(400);
    expect(result.body).toEqual({ error: "Informe o telefone usado no pedido." });
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("authorizes payment lookup with the phone header and parses the public order", async () => {
    const result = await invoke({
      id: undefined,
      query: { path: "search", payment: "123456789" },
      headers: { "x-order-phone": PHONE_INPUT },
    });
    const body = result.body as Record<string, unknown>;

    expect(result.statusCode).toBe(200);
    expect(body.itens).toEqual([{ nome: "Camisa", quantidade: 1, preco: 100 }]);
    expect(body.endereco).toEqual({ cidade: "Recife" });
    expect(body.cupom_codigo).toBe("PROMO10");
    expect(body).not.toHaveProperty("telefone_normalizado");
    expect(filters).toContainEqual(["mp_payment_id", "123456789"]);
    expectPublicRead();
  });

  it("retries without history when the database does not have the column", async () => {
    const legacyRow = { ...orderRow };
    delete legacyRow.status_history;
    queryResults = [
      { data: null, error: { code: "42703", message: "column pedidos.status_history does not exist" } },
      { data: legacyRow, error: null },
    ];

    const result = await invoke({ headers: { "x-order-phone": PHONE_INPUT } });
    const body = result.body as Record<string, unknown>;

    expect(result.statusCode).toBe(200);
    expect(body).not.toHaveProperty("status_history");
    expect(selectedFields).toEqual([PUBLIC_ORDER_FIELDS_WITH_HISTORY, PUBLIC_ORDER_FIELDS]);
    expect(filters).toEqual([["id", ORDER_ID], ["id", ORDER_ID]]);
  });

  it("does not retry for unrelated database errors", async () => {
    queryResults = [{ data: null, error: { code: "42501", message: "permission denied" } }];

    const result = await invoke({ headers: { "x-order-phone": PHONE_INPUT } });

    expect(result.statusCode).toBe(404);
    expect(selectedFields).toEqual([PUBLIC_ORDER_FIELDS_WITH_HISTORY]);
    expect(filters).toEqual([["id", ORDER_ID]]);
  });
});
