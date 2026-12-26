import { useEffect, useMemo, useRef, useState } from "react";
import { getCachedCatalog, getCatalog, getLojaConfig, getProduto, getProdutos, invalidateCatalog } from "../lib/db";
import type { DbProduto } from "../lib/db";
import type { LojaConfig } from "../types";
import { DEFAULT_CONFIG } from "../types";

export function useStoreData(path: string, cartOpen: boolean) {
  const route = path.replace(/\/+$/, "") || "/";
  const admin = route === "/admin";
  const productId = path.match(/^\/produto\/([^/]+)/)?.[1];
  const needsCatalog = route === "/" || admin;
  const needsConfig = needsCatalog || Boolean(productId) || route === "/pronta-entrega";
  const [cards, setCards] = useState<DbProduto[] | null>(() => route === "/" ? getCachedCatalog() : null);
  const [adminProducts, setAdminProducts] = useState<DbProduto[] | null>(null);
  const [config, setConfig] = useState<LojaConfig>(DEFAULT_CONFIG);
  const [ready, setReady] = useState(false);
  const [detail, setDetail] = useState<{ id: string; product: DbProduto | null }>();
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);
  const forceReload = useRef(false);

  useEffect(() => {
    let active = true;
    let sequence = 0;
    if (!needsConfig && !cartOpen) return;
    async function load(force: boolean) {
      const current = ++sequence;
      // Related cards should never hold up a direct product link or its gallery.
      if (productId && !cartOpen) {
        void getCatalog(force).then(rows => {
          if (active && current === sequence) setCards(rows);
        }).catch(() => { /* The product and its size guide still work without recommendations. */ });
      }
      try {
        const [prices, catalog, product] = await Promise.all([
          getLojaConfig(true),
          admin ? getProdutos() : needsCatalog || cartOpen ? getCatalog(force) : null,
          productId ? getProduto(productId) : null,
        ]);
        if (!active || current !== sequence) return;
        setConfig(prices);
        if (admin) setAdminProducts(catalog);
        else if (catalog) setCards(catalog);
        if (productId) setDetail({ id: productId, product });
        setReady(true);
        setFailure("");
      } catch {
        if (active && current === sequence) setFailure(path);
      }
    }
    void load(cartOpen || forceReload.current);
    forceReload.current = false;
    function refresh() { void load(false); }
    if (!admin) window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
    };
  }, [path, productId, admin, needsConfig, needsCatalog, cartOpen, attempt]);

  useEffect(() => {
    if (!admin) return;
    return () => {
      // Never reuse private pricing or editable product rows on a public page.
      invalidateCatalog();
      setReady(false);
      setCards(null);
      setAdminProducts(null);
      setDetail(undefined);
      setConfig(DEFAULT_CONFIG);
    };
  }, [admin]);

  const produtos = useMemo(() => {
    if (admin) return adminProducts ?? [];
    if (!productId || detail?.id !== productId) return cards ?? [];
    const related = (cards ?? []).filter(item => item.id !== productId);
    return detail.product ? [detail.product, ...related] : related;
  }, [admin, adminProducts, productId, detail, cards]);

  function setProdutos(update: React.SetStateAction<DbProduto[]>) {
    setAdminProducts(prev => typeof update === "function" ? update(prev ?? []) : update);
  }

  const failed = needsConfig && failure === path;
  const loading = needsConfig && (!ready || (needsCatalog && !(admin ? adminProducts : cards)) ||
    (!!productId && detail?.id !== productId));
  function retry() {
    forceReload.current = true;
    setFailure("");
    setAttempt(n => n + 1);
  }
  return { produtos, setProdutos, config, setConfig, loading, failed, retry, ready: !admin && ready && !loading };
}
