import { createServer } from "vite";

const checkOnly = process.argv.includes("--check");
let server;

try {
  // Use the IPv4 loopback directly. Vite picks the next port if this one is busy.
  server = await createServer({
    clearScreen: false,
    server: { host: "127.0.0.1", port: 5180, strictPort: false, open: false },
  });
  await server.listen();
  const address = server.resolvedUrls?.local[0];
  if (!address) throw new Error("O Vite não informou um endereço local.");

  console.log(`\nRM Imports em ${address}`);
  if (checkOnly) {
    // A cold optimizer can take longer than 20 s. Diagnostics must never close a live preview.
    const signal = AbortSignal.timeout(120_000);
    const paths = ["/", "/src/main.tsx", "/src/Loja.tsx", "/src/index.css"];
    await Promise.all(paths.map(async path => {
      const response = await fetch(new URL(path, address), { signal, redirect: "error" });
      if (!response.ok) throw new Error(`${path} respondeu com HTTP ${response.status}.`);
      const body = await response.text();
      if (path === "/" ? !body.includes("<title>RM Imports") : !response.headers.get("content-type")?.includes("javascript")) {
        throw new Error(`Resposta inesperada em ${path}.`);
      }
    }));
    console.log("Verificação local concluída.");
    await server.close();
  } else {
    console.log("Deixe esta janela aberta. Se o navegador não abrir, use o endereço acima.");
    console.log("Na primeira vez, aguarde o preparo dos arquivos da loja. Para encerrar, pressione Ctrl+C.");
    server.openBrowser();
  }
} catch (error) {
  console.error("Erro ao iniciar a loja:", error.message);
  if (error.cause?.code) console.error("Detalhe:", error.cause.code);
  await server?.close();
  process.exitCode = 1;
}
