type Env = Record<string, string | undefined>;

export function devApiEnvironment(env: Env, production: Env) {
  // The public storefront works with the existing configuration. Server-side writes
  // need explicit development credentials for a different database.
  const origin = (url?: string) => {
    try { return new URL(url ?? "").origin; } catch { return null; }
  };
  const database = origin(env.VITE_SUPABASE_URL);
  const serviceKey = env.DEV_SUPABASE_SERVICE_ROLE_KEY;
  if (!database || !serviceKey || database === origin(production.VITE_SUPABASE_URL)
      || database === origin(production.SUPABASE_URL) || serviceKey === production.SUPABASE_SERVICE_ROLE_KEY) return null;
  const app = origin(env.DEV_APP_URL) ?? "http://localhost:5173";
  if (app === origin(production.VITE_APP_URL) || app === "https://rm-imports.vercel.app") return null;
  const token = env.DEV_MP_ACCESS_TOKEN;
  return {
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    SUPABASE_URL: database,
    VITE_SUPABASE_URL: database,
    VITE_APP_URL: app,
    MP_ACCESS_TOKEN: token?.startsWith("TEST-") ? token : "",
    MP_WEBHOOK_SECRET: env.DEV_MP_WEBHOOK_SECRET ?? "",
    CRON_SECRET: env.DEV_CRON_SECRET ?? "",
    R2_ACCOUNT_ID: "",
    R2_ACCESS_KEY_ID: "",
    R2_SECRET_ACCESS_KEY: "",
    R2_PUBLIC_URL: "",
  };
}

const routes = new Set(["checkout", "coupon", "check-admin", "create-preference", "image",
  "mp-webhook", "owner-finance", "precache", "refund"]);

export function devHandlerPath(pathname: string) {
  const [root, api, name, ...rest] = pathname.split("/");
  if (root || api !== "api") return null;
  if (name === "order" || name === "yupoo") {
    return { file: `/api/${name}/[[...path]].ts`, segments: rest };
  }
  return routes.has(name) && !rest.length ? { file: `/api/${name}.ts`, segments: [] } : null;
}
