/// <reference types="vitest/config" />
import { defineConfig, type Plugin, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import type { VercelRequest, VercelResponse } from "@vercel/node";

import { devApiEnvironment, devHandlerPath } from "./server/lib/dev-environment.ts";
import { bearerToken, checkAdminToken } from "./server/lib/security.ts";
import { imageReferer } from "./server/lib/image-variants.ts";
import { fetchImage } from "./server/lib/image-fetch.ts";

type JsonBodyResult =
  | { ok: true; body: unknown }
  | { ok: false; status: 400 | 413; message: string };

async function readJsonBody(req: NodeJS.ReadableStream & { headers: Record<string, string | string[] | undefined> }, limit: number): Promise<JsonBodyResult> {
  const header = req.headers["content-length"];
  const contentLength = Array.isArray(header) ? header[0] : header;
  if (contentLength !== undefined) {
    const length = Number(contentLength);
    if (!Number.isFinite(length) || length < 0 || !Number.isInteger(length)) {
      return { ok: false, status: 400, message: "Invalid request body" };
    }
    if (length > limit) {
      return { ok: false, status: 413, message: "Request body too large" };
    }
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  try {
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as unknown as Uint8Array);
      totalBytes += buffer.length;
      if (totalBytes > limit) {
        return { ok: false, status: 413, message: "Request body too large" };
      }
      chunks.push(buffer);
    }
  } catch {
    return { ok: false, status: 400, message: "Invalid request body" };
  }

  try {
    return { ok: true, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) };
  } catch {
    return { ok: false, status: 400, message: "Invalid request body" };
  }
}

function requestQuery(url: URL): Record<string, string | string[] | undefined> {
  const query: Record<string, string | string[] | undefined> = {};
  for (const [key, value] of url.searchParams) {
    const current = query[key];
    query[key] = current === undefined
      ? value
      : Array.isArray(current)
        ? [...current, value]
        : [current, value];
  }
  return query;
}

function devApiPlugin(): Plugin {
  return {
    name: "rm-local-api",
    configureServer(server) {
      const development = loadEnv(server.config.mode, process.cwd(), "");
      const env = devApiEnvironment(development, loadEnv("production", process.cwd(), ""));
      if (env) Object.assign(process.env, env);

      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url || "/", "http://localhost");
        if (!url.pathname.startsWith("/api/")) return next();
        const route = devHandlerPath(url.pathname);
        const response = Object.assign(res, {
          status(code: number) { res.statusCode = code; return response; },
          json(body: unknown) {
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify(body));
            return response;
          },
          send(body: string | Buffer) { res.end(body); return response; },
          redirect(code: number, destination: string) {
            res.statusCode = code;
            res.setHeader("Location", destination);
            res.end();
            return response;
          },
        }) as unknown as VercelResponse;
        if (!route) return response.status(404).json({ error: "Rota local desconhecida." });
        try {
          if (!env) {
            // Check the signed-in user without enabling service-role routes or the cancellation job.
            if (url.pathname === "/api/check-admin" && !url.search && req.method === "GET"
                && development.VITE_SUPABASE_URL && development.VITE_SUPABASE_ANON_KEY) {
              const { createClient } = await import("@supabase/supabase-js");
              const client = createClient(development.VITE_SUPABASE_URL, development.VITE_SUPABASE_ANON_KEY);
              const { status, isAdmin } = await checkAdminToken(client, bearerToken(req.headers.authorization));
              return response.status(status).json({ isAdmin });
            }
            if (url.pathname === "/api/image" && req.method === "GET") {
              const source = url.searchParams.get("url") || "";
              const photo = await fetchImage(source, ["yupoo.com"], { Referer: imageReferer(source) });
              res.setHeader("Content-Type", photo.contentType);
              res.setHeader("X-Content-Type-Options", "nosniff");
              res.setHeader("Cache-Control", "public, max-age=86400");
              return res.end(photo.buffer);
            }
            return response.status(503).json({ error: "Configure o ambiente de teste separado para usar esta função localmente." });
          }
          const query = requestQuery(url);
          if (route.segments.length) query.path = route.segments.map(decodeURIComponent);
          const limit = url.pathname === "/api/owner-finance" ? 8192 : 65536;
          const result = req.method === "POST" ? await readJsonBody(req, limit) : null;
          if (result && !result.ok) return response.status(result.status).json({ error: result.message });
          const request = Object.assign(req, { query, body: result?.body }) as VercelRequest;
          const { default: handler } = await server.ssrLoadModule(route.file);
          await handler(request, response);
        } catch {
          if (!res.writableEnded) {
            if (!res.headersSent) response.status(500).json({ error: "Erro na API local." });
            else res.end();
          }
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), devApiPlugin()],
  // The store has a single entry point. Skip the local package store and import archives.
  optimizeDeps: { entries: ["index.html"] },
  server: {
    watch: {
      ignored: ["**/.pnpm-store/**", "**/.codex-attachments/**", "**/.nba-qa.local/**"],
    },
  },
  build: {
    rollupOptions: {
      external: ['mercadopago'],
    },
  },
  test: {
    globals: true,
    environment: "node",
    include: ["src/**/__tests__/**/*.test.ts"],
  },
});
