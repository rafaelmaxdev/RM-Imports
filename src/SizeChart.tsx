import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import useBodyScrollLock from "./hooks/useBodyScrollLock";
import { tables, headerKeyMap, sizeTablesFor } from "./sizeChartData";
import { tamanhosDisponiveis } from "./types";

type GuideProps = { tipo: string; feminino: boolean; nome: string; tamanho: string };

export function ProductSizeGuide({ tipo, feminino, nome, tamanho }: GuideProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useBodyScrollLock(open);
  const matching = sizeTablesFor(tipo, feminino, nome);
  const missing = tamanhosDisponiveis(tipo, feminino).filter((size) =>
    !matching.some((table) => table.rows.some((row) => row.tam === size)),
  );

  return (
    <>
      <button
        type="button"
        className="min-h-11 text-sm font-semibold text-accent underline underline-offset-4"
        aria-haspopup="dialog"
        onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
        }}
      >
        Guia de tamanhos
      </button>
      <dialog
        ref={dialog}
        aria-label="Guia de tamanhos"
        className="m-auto max-h-[88dvh] w-[min(92vw,34rem)] overflow-y-auto overscroll-contain rounded-2xl bg-card-bg text-text-main shadow-xl backdrop:bg-primary/65"
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        <div className="px-4 pb-5 sm:px-6">
          <div className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-card-bg py-3">
            <h2 className="text-lg font-black tracking-tight text-primary">Guia de tamanhos</h2>
            <button type="button" className="h-11 w-11 rounded-full bg-bg-base text-2xl" aria-label="Fechar guia" onClick={() => dialog.current?.close()}>×</button>
          </div>
          <p className="mb-4 text-sm text-text-muted">
            Compare as medidas em centímetros com uma peça que veste bem em você.
            {matching.length > 1 && " Confira qual das duas versões é a sua antes de escolher."}
          </p>
          <SizeTables items={matching} tamanho={tamanho} />
          {missing.length > 0 && (
            <p className="mt-4 text-sm text-text-muted">
              {matching.length ? `Sem medidas para ${missing.join(" e ")}.` : "Ainda não temos medidas para este modelo."} Confirme com a loja antes de comprar.
            </p>
          )}
          <button type="button" className="mt-5 min-h-11 w-full rounded-xl bg-primary text-sm font-bold text-white" onClick={() => dialog.current?.close()}>
            Voltar ao produto
          </button>
        </div>
      </dialog>
    </>
  );
}

export default function SizeChart() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-14">
      <div className="mb-8 flex flex-wrap items-center gap-3">
        <Link
          to="/"
          className="text-text-muted hover:text-accent transition-colors text-sm no-underline flex items-center gap-1"
        >
          ← Loja
        </Link>
        <span className="text-text-muted/40">|</span>
        <h1 className="text-3xl font-black tracking-tight text-primary sm:text-4xl">Guia de tamanhos</h1>
      </div>

      <p className="text-text-muted text-sm mb-4 leading-relaxed">
        Confira abaixo as medidas de cada versão para encontrar o tamanho ideal. 
        As medidas estão em centímetros (cm).
      </p>

      <div className="mb-8 rounded-2xl border border-primary/10 bg-primary/5 p-5">
        <p className="text-sm font-bold text-primary">Como escolher</p>
        <p className="mt-1 text-sm text-text-muted">
          A versão Jogador costuma vestir mais justa. Recomendamos pegar{" "}
          <strong>1 ou 2 tamanhos acima</strong> do que você usaria na versão Torcedor.
        </p>
      </div>

      <SizeTables items={tables} />

      <div className="mt-6 text-center">
        <Link
          to="/"
          className="inline-flex min-h-12 items-center rounded-full bg-accent px-6 font-bold text-white no-underline transition-colors hover:bg-[#b62639]"
        >
          Voltar à Loja
        </Link>
      </div>
    </div>
  );
}

function SizeTables({ items, tamanho }: { items: typeof tables; tamanho?: string }) {
  return (
      <div className="space-y-8">
        {items.map((table) => (
          <section key={table.title}>
            <h2 className="text-lg font-bold text-primary mb-1 pb-2 border-b-2 border-accent/30">
              {table.title}
            </h2>
            {table.subtitle && (
              <p className="text-xs text-text-muted mb-3 mt-1">{table.subtitle}</p>
            )}
            <div className="overflow-x-auto rounded-2xl border border-border bg-card-bg shadow-card">
              <table className="w-full text-xs sm:text-sm" aria-label={table.title}>
                <thead>
                  <tr className="bg-primary text-white">
                    {table.headers.map((h) => (
                      <th key={h} scope="col" className="px-1 py-2.5 text-center font-semibold sm:px-4">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.rows.map((row, i) => (
                    <tr
                      key={row.tam}
                      aria-current={row.tam === tamanho ? "true" : undefined}
                      className={`border-b border-border transition-colors hover:bg-accent/5 ${
                        row.tam === tamanho ? "bg-accent/10 font-bold" : i % 2 === 0 ? "bg-card-bg" : "bg-bg-base"
                      }`}
                    >
                      {table.headers.map((h) => {
                        const key = headerKeyMap[h];
                        return (
                          <td
                            key={h}
                            className={`px-1 py-2.5 whitespace-nowrap text-center sm:px-4 ${
                              h === "Tam." || h === "Tamanho" || h === "Tamanho BR"
                                ? "font-bold text-primary"
                                : "text-text-main"
                            }`}
                          >
                            {row[key] || "—"}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      </div>

  );
}
