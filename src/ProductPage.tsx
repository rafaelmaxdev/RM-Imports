import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import type { DbProduto } from "./lib/db";
import { parseImageUrls } from "./lib/db";
import { useCart } from "./CartContext";
import ImageCarousel from "./ImageCarousel";
import ImageLightbox from "./ImageLightbox";
import { ProductSizeGuide } from "./SizeChart";
import { catalogTitle, relatedProductsFor } from "./lib/catalogDisplay";
import pixLogo from "./assets/pix.svg";
import { slugify } from "./lib/utils";
import { blackFridayPrintLabel } from "./lib/promotionLabels";
import type { CartItem, LojaConfig, PromocaoTipo } from "./types";
import { track } from "@vercel/analytics";
import {
  ADICIONAL_TAMANHO,
  formatarMoeda,
  getCachedImageUrl,
  getPrecoProduto,
  precoPersonalizacao,
  tamanhosDisponiveis,
  TIPOS_SEM_PERSONALIZACAO,
} from "./types";
import usePromotionClock from "./hooks/usePromotionClock";
import PromotionCountdown from "./PromotionCountdown";
import { nbaPlayer, nbaPlayerOptions } from "../server/lib/nba-jerseys";
import { fixedPrint } from "../server/lib/fixed-print";
import { isBlackFridayActive } from "../server/lib/promotions";

const PRODUCT_META = [
  "og:title", "og:description", "og:image", "og:image:alt", "og:url", "og:type",
  "twitter:title", "twitter:description", "twitter:image", "twitter:image:alt",
] as const;

type MetaSnapshot = {
  element: HTMLMetaElement | null;
  previousContent: string | null;
  created: boolean;
};

function absoluteUrl(value: string): string {
  return new URL(value, window.location.origin).href;
}

function productUrl(produto: DbProduto): string {
  return `/produto/${produto.id}/${slugify(produto.nome)}`;
}

export default function ProductPage({ produtos, config }: { produtos: DbProduto[]; config: LojaConfig }) {
  const { id } = useParams<{ id: string; slug?: string }>();
  const now = usePromotionClock(config);
  const location = useLocation();
  const navigate = useNavigate();
  const produto = produtos.find((item) => item.id === id);
  const { addToCart } = useCart();
  const initialGender = produto?.feminino && location.state?.genero === "feminino" ? "Feminino" : "Masculino";
  const [genero, setGenero] = useState(initialGender);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [tamanho, setTamanho] = useState("");
  const [personalizado, setPersonalizado] = useState(false);
  const [nomePersonalizado, setNomePersonalizado] = useState("");
  const [numeroPersonalizado, setNumeroPersonalizado] = useState("");
  const [feedback, setFeedback] = useState("");
  const relatedProducts = useMemo(() => produto ? relatedProductsFor(produto, produtos) : [], [produto, produtos]);
  const opcoesJogador = useMemo(() => produto ? nbaPlayerOptions(produto, produtos) : [], [produto, produtos]);

  useEffect(() => {
    if (!produto) return;

    const previousTitle = document.title;
    const descriptionElement = document.head.querySelector<HTMLMetaElement>('meta[name="description"]');
    const descriptionCreated = !descriptionElement;
    const descriptionMeta = descriptionElement ?? document.createElement("meta");
    const previousDescription = descriptionMeta.getAttribute("content");
    if (descriptionCreated) {
      descriptionMeta.setAttribute("name", "description");
      document.head.appendChild(descriptionMeta);
    }

    const metaSnapshots = PRODUCT_META.map((property): MetaSnapshot & { property: typeof property } => {
      const attr = property.startsWith("og:") ? "property" : "name";
      const element = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${property}"]`);
      const created = !element;
      const meta = element ?? document.createElement("meta");
      const previousContent = meta.getAttribute("content");
      if (created) {
        meta.setAttribute(attr, property);
        document.head.appendChild(meta);
      }
      return { property, element: meta, previousContent, created };
    });

    const canonicalElement = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const canonicalCreated = !canonicalElement;
    const canonical = canonicalElement ?? document.createElement("link");
    const previousHref = canonical.getAttribute("href");
    if (canonicalCreated) {
      canonical.setAttribute("rel", "canonical");
      document.head.appendChild(canonical);
    }

    const images = parseImageUrls(produto.imagem_urls);
    const imageUrl = images[0]
      ? absoluteUrl(getCachedImageUrl(images[0], produto.cached_image_urls, 0, "large"))
      : absoluteUrl("/rm-imports-icon.png");
    const structuredPriceInfo = getPrecoProduto(
      produto.tipo,
      config,
      produto.preco_customizado,
      (produto.promocao_tipo as PromocaoTipo) ?? undefined,
      produto.promocao_valor,
      produto.time,
      produto.temporada,
      produto.id,
    );
    const structuredData = (document.getElementById("product-structured-data") as HTMLScriptElement | null)
      ?? document.createElement("script");
    structuredData.id = "product-structured-data";
    structuredData.type = "application/ld+json";
    structuredData.textContent = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Product",
      name: produto.nome,
      image: imageUrl,
      sku: produto.id,
      brand: { "@type": "Brand", name: "RM Imports" },
      url: absoluteUrl(productUrl(produto)),
      offers: {
        "@type": "Offer",
        price: structuredPriceInfo.promo ?? structuredPriceInfo.base,
        priceCurrency: "BRL",
        availability: "https://schema.org/PreOrder",
      },
    });
    if (!structuredData.isConnected) document.head.appendChild(structuredData);
    const title = `${produto.nome} | RM Imports`;
    const description = `${produto.nome} — ${produto.time}, ${produto.tipo} ${produto.temporada}. Compre na RM Imports com frete grátis em Bezerros-PE.`;

    const viewEventKey = `product_viewed_${produto.id}`;
    try {
      if (!sessionStorage.getItem(viewEventKey)) {
        track("product_viewed", { product_id: produto.id, tipo: produto.tipo });
        sessionStorage.setItem(viewEventKey, "1");
      }
    } catch {
      // Storage or analytics may be unavailable in private browsing.
    }

    document.title = title;
    descriptionMeta.setAttribute("content", description);
    const og = {
      "og:title": title, "og:description": description, "og:image": imageUrl, "og:image:alt": produto.nome,
      "og:url": absoluteUrl(productUrl(produto)), "og:type": "product",
      "twitter:title": title, "twitter:description": description, "twitter:image": imageUrl, "twitter:image:alt": produto.nome,
    };
    metaSnapshots.forEach(({ element, property }) => element?.setAttribute("content", og[property]));
    canonical.setAttribute("href", absoluteUrl(productUrl(produto)));

    return () => {
      document.title = previousTitle;
      if (descriptionCreated) {
        descriptionMeta.remove();
      } else if (previousDescription === null) {
        descriptionMeta.removeAttribute("content");
      } else {
        descriptionMeta.setAttribute("content", previousDescription);
      }

      metaSnapshots.forEach(({ element, previousContent, created }) => {
        if (created) {
          element?.remove();
        } else if (previousContent === null) {
          element?.removeAttribute("content");
        } else {
          element?.setAttribute("content", previousContent);
        }
      });

      if (canonicalCreated) {
        canonical.remove();
      } else if (previousHref === null) {
        canonical.removeAttribute("href");
      } else {
        canonical.setAttribute("href", previousHref);
      }

      structuredData.remove();
    };
  }, [config, produto, now]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(""), 2500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  useEffect(() => {
    setGenero(initialGender);
    setTamanho("");
    setPersonalizado(false);
    setNomePersonalizado("");
    setNumeroPersonalizado("");
    setFeedback("");
  }, [produto?.id, initialGender]);

  useEffect(() => {
    setLightboxIndex(null);
  }, [genero, produto?.id]);

  if (!produto) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center">
        <h1 className="text-2xl font-bold text-primary mb-3">Produto não encontrado</h1>
        <p className="text-text-muted mb-6">Esse produto não está mais disponível.</p>
        <Link to="/" className="inline-block px-5 py-3 bg-accent text-white rounded-md font-semibold hover:opacity-90">
          Voltar à loja
        </Link>
      </div>
    );
  }

  const produtoAtual = produto;

  async function handleShare() {
    const url = window.location.href;
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: produtoAtual.nome, text: `Confira ${produtoAtual.nome}`, url });
        setFeedback("Link compartilhado");
        return;
      }

      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setFeedback("Link copiado");
      } else {
        setFeedback("Não foi possível compartilhar");
      }
    } catch {
      setFeedback("Não foi possível compartilhar");
    }
  }

  const priceInfo = getPrecoProduto(
    produto.tipo,
    config,
    produto.preco_customizado,
    (produto.promocao_tipo as PromocaoTipo) ?? undefined,
    produto.promocao_valor,
    produto.time,
    produto.temporada,
  );
  const images = parseImageUrls(produto.imagem_urls);
  const tamanhosTipo = tamanhosDisponiveis(produto.tipo, genero === "Feminino");
  const jogadorPronto = nbaPlayer(produto);
  const estampaFixa = fixedPrint(produto.id);
  const blackFriday = isBlackFridayActive(config.black_friday, now);
  const printLabel = blackFriday ? blackFridayPrintLabel(produto) : null;
  const precoNormalEstampaFixa = estampaFixa?.price ?? 0;
  const adicionalEstampaFixa = blackFriday ? 0 : precoNormalEstampaFixa;
  const estampaGratisNaBlackFriday = blackFriday && precoNormalEstampaFixa > 0;
  const semPersonalizacao = TIPOS_SEM_PERSONALIZACAO.includes(produto.tipo) || Boolean(jogadorPronto || estampaFixa);
  const imagensFemininas = parseImageUrls(produto.imagem_urls_feminina);
  const modeloFemininoComImagens = genero === "Feminino" && imagensFemininas.length > 0;
  const imagensDoModelo = modeloFemininoComImagens ? imagensFemininas : images;
  const cacheDoModelo = modeloFemininoComImagens
    ? produto.cached_image_urls?.slice(images.length) ?? null
    : produto.cached_image_urls;
  const personalizacaoAtiva = personalizado && !semPersonalizacao;
  const adicionalTam = ADICIONAL_TAMANHO[tamanho] || 0;
  const adicionalPers = personalizacaoAtiva && !blackFriday ? precoPersonalizacao(produto.tipo) : adicionalEstampaFixa;
  const precoFinal = (priceInfo.promo ?? priceInfo.base) + adicionalTam + adicionalPers;
  const hasRealDiscount = priceInfo.promo != null && priceInfo.promo < priceInfo.base;
  const hasTimedPromotion = Boolean(priceInfo.endsAt && hasRealDiscount);
  const nomeValido = nomePersonalizado.trim().length > 0 && nomePersonalizado.length <= 40;
  const estampaValida = nomeValido && /^\d{1,4}$/.test(numeroPersonalizado);
  const formularioCompleto = Boolean(tamanho && (!personalizacaoAtiva || estampaValida));
  const ctaLabel = !tamanho
    ? "Escolher tamanho"
    : personalizacaoAtiva && !estampaValida
      ? "Completar estampa"
      : "Adicionar ao carrinho";
  const from = location.state?.from;
  const returnPath = typeof from === "string" && from.startsWith("/") && !from.startsWith("//") ? from : "/";

  function handleAddToCart() {
    if (!formularioCompleto) {
      const field = !tamanho
        ? document.getElementById("product-sizes")?.querySelector("button")
        : document.getElementById(nomeValido ? "product-personalized-number" : "product-personalized-name");
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: "center" });
      return;
    }

    const item: CartItem = {
      productId: produtoAtual.id,
      nome: produtoAtual.nome,
      imagemUrl: imagensDoModelo[0] || "",
      yupooUrl: produtoAtual.yupoo_url,
      tipo: produtoAtual.tipo,
      temporada: produtoAtual.temporada,
      tamanho,
      genero,
      feminino: genero === "Feminino",
      personalizado: personalizacaoAtiva,
      nomePersonalizado: personalizacaoAtiva ? nomePersonalizado.trim() : undefined,
      numeroPersonalizado: personalizacaoAtiva ? numeroPersonalizado.trim() : undefined,
      preco: precoFinal,
      precoBase: priceInfo.base + adicionalTam + (estampaGratisNaBlackFriday ? precoNormalEstampaFixa : adicionalPers),
      cachedImageUrls: cacheDoModelo,
      ...(estampaFixa && { precoIncluiEstampaFixa: true }),
      ...(blackFriday && { blackFriday: true }),
    };

    addToCart(item);
    track("add_to_cart", {
      product_id: produtoAtual.id,
      tipo: produtoAtual.tipo,
      tamanho,
      preco: precoFinal,
    });
  }

  return (
    <div className="mx-auto max-w-7xl px-4 pb-12 pt-5 sm:px-6 lg:px-8">
      <button
        type="button"
        onClick={() => navigate(returnPath, { state: { catalogKey: location.state?.catalogKey } })}
        className="group mb-3 inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card-bg px-4 text-sm font-semibold text-primary transition-colors hover:border-primary hover:bg-primary hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="transition-transform group-hover:-translate-x-0.5 motion-reduce:transform-none"
        >
          <path d="M19 12H5M12 19l-7-7 7-7" />
        </svg>
        Voltar
      </button>
      <nav className="hidden flex-wrap items-center gap-2 text-sm text-text-muted mb-5 sm:flex" aria-label="Breadcrumb">
        <Link to="/" className="text-accent hover:underline">Loja</Link>
        <span aria-hidden="true">/</span>
        {produto.liga ? (
          <Link
            to={`/?liga=${encodeURIComponent(produto.liga)}#catalogo`}
            className="text-text-muted hover:text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
          >
            {produto.liga}
          </Link>
        ) : (
          <span>{produto.liga}</span>
        )}
        <span aria-hidden="true">/</span>
        <span className="text-text-main" aria-current="page">{produto.nome}</span>
      </nav>

      <div className="grid items-start gap-6 lg:grid-cols-[1.08fr_.92fr] lg:grid-rows-[min-content_1fr] lg:gap-x-12 lg:gap-y-6">
        <div className="overflow-hidden rounded-2xl border border-border bg-[#eeeeeb] shadow-card sm:rounded-3xl lg:col-start-1 lg:row-start-1">
          <ImageCarousel
            key={`${produto.id}-${genero}`}
            images={imagensDoModelo}
            alt={produto.nome}
            hoverZoom
            onImageClick={setLightboxIndex}
            cachedImageUrls={cacheDoModelo}
          />
        </div>

        <section className="lg:sticky lg:top-24 lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:rounded-3xl lg:border lg:border-border lg:bg-card-bg lg:p-7 lg:shadow-card">
          <div className="flex items-start justify-between gap-3 mb-3">
            <div className="min-w-0 flex-1 flex flex-wrap gap-2 text-xs">
              <span className="rounded-md bg-primary/7 px-2 py-1 font-bold text-primary">{produto.time}</span>
              <span className="rounded-md bg-primary/7 px-2 py-1 font-bold text-primary">{produto.liga}</span>
              <span className="rounded-md bg-primary/7 px-2 py-1 font-bold text-primary">{produto.tipo}</span>
              <span className="rounded-md bg-primary/7 px-2 py-1 font-bold text-primary">{produto.temporada}</span>
            </div>
            <button
              type="button"
              className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-card-bg text-text-muted transition-colors hover:border-accent hover:text-accent"
              onClick={handleShare}
              aria-label="Compartilhar produto"
              title="Compartilhar produto"
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="18" cy="5" r="3" />
                <circle cx="6" cy="12" r="3" />
                <circle cx="18" cy="19" r="3" />
                <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
                <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
              </svg>
            </button>
          </div>

          <h1 className="mb-4 text-3xl font-black leading-tight tracking-[-0.03em] text-primary sm:text-4xl">{produto.nome}</h1>

          <div className="mb-5">
            <div className="min-w-0">
              {hasRealDiscount && (
                <div className="mb-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <s className="text-sm leading-none text-text-muted">{formatarMoeda(priceInfo.base + precoNormalEstampaFixa)}</s>
                  {priceInfo.discountLabel && (
                    <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-bold text-accent">
                      {priceInfo.discountLabel}
                    </span>
                  )}
                  {printLabel && <span className="text-[11px] font-medium text-text-muted">{printLabel}</span>}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-3xl leading-none font-black tracking-tight text-accent">
                  {formatarMoeda((priceInfo.promo ?? priceInfo.base) + adicionalEstampaFixa)}
                </span>
                <span className="inline-flex items-center gap-1.5 text-sm leading-none font-semibold text-text-muted">
                  no Pix
                  <img src={pixLogo} alt="" aria-hidden="true" className="h-5 w-5 shrink-0" />
                </span>
                {priceInfo.emPromocao && !hasRealDiscount && priceInfo.discountLabel && (
                  <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-bold text-accent">
                    {priceInfo.discountLabel}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-text-muted">Até 12x via Mercado Pago, sujeito a juros.</p>
              <p className="mt-3 text-sm text-primary"><strong>Sob encomenda</strong> · Produção em até 7 dias úteis</p>
              {hasTimedPromotion && (
                <div className="mt-2">
                  <PromotionCountdown endsAt={priceInfo.endsAt} />
                </div>
              )}
            </div>
          </div>

          <div className="space-y-5">
            {estampaFixa && (
              <div>
                <p className="mb-2 text-sm font-semibold text-text-muted">Estampa</p>
                <span className="inline-block rounded-md bg-primary px-4 py-2 text-sm text-white">{estampaFixa.label}</span>
              </div>
            )}
            {jogadorPronto && (
              <fieldset>
                <legend className="mb-2 block text-sm font-semibold text-text-muted">Jogador</legend>
                <div className="flex flex-wrap gap-2">
                  {opcoesJogador.map((opcao) => (
                    <Link
                      key={opcao.id}
                      to={productUrl(opcao)}
                      state={{ from: returnPath, catalogKey: location.state?.catalogKey }}
                      aria-current={opcao.id === produto.id ? "page" : undefined}
                      className={`rounded-md border px-4 py-2 text-sm ${opcao.id === produto.id ? "border-primary bg-primary text-white" : "border-border bg-card-bg"}`}
                    >
                      {nbaPlayer(opcao)!.label}
                    </Link>
                  ))}
                </div>
                <p className="mt-2 text-xs text-text-muted">Nome e número das fotos já incluídos. Cada opção mostra as fotos da sua versão.</p>
              </fieldset>
            )}
            <fieldset>
              <legend className="mb-2 block text-sm font-semibold text-text-muted">Modelo</legend>
              <div className="flex flex-wrap gap-2">
                {["Masculino", ...(produto.feminino ? ["Feminino"] : [])].map((modelo) => (
                  <button
                    key={modelo}
                    type="button"
                    aria-pressed={genero === modelo}
                    className={`min-h-11 rounded-md border px-4 py-2 text-sm transition-colors cursor-pointer ${
                      genero === modelo ? "border-primary bg-primary text-white" : "border-border bg-card-bg"
                    }`}
                    onClick={() => {
                      if (genero === modelo) return;
                      setGenero(modelo);
                      setTamanho("");
                    }}
                  >
                    {modelo}
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset aria-labelledby="size-heading">
              <div className="mb-1 flex items-center justify-between gap-3">
                <span id="size-heading" className="text-sm font-semibold text-text-muted">Tamanho</span>
                <ProductSizeGuide tipo={produto.tipo} feminino={genero === "Feminino"} nome={produto.nome} tamanho={tamanho} />
              </div>
              <div id="product-sizes" className="flex flex-wrap gap-2">
                {tamanhosTipo.map((t) => {
                  const adicional = ADICIONAL_TAMANHO[t] || 0;
                  return (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={tamanho === t}
                      className={`flex h-16 w-[60px] shrink-0 cursor-pointer flex-col items-center justify-center rounded-md border px-1 py-2 text-sm leading-tight transition-colors ${
                        tamanho === t ? "border-primary bg-primary text-white" : "border-border bg-card-bg"
                      }`}
                       onClick={() => {
                         setTamanho(t);
                         track("size_selected", { product_id: produtoAtual.id, tipo: produtoAtual.tipo, tamanho: t });
                       }}
                    >
                      <span>{t}</span>
                      {adicional > 0 && (
                         <span className={`whitespace-nowrap ${tamanho === t ? "text-[10px] font-semibold text-white" : "text-[10px] font-semibold text-accent"}`}>
                          +{formatarMoeda(adicional)}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {!semPersonalizacao && (
              <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={personalizado}
                  onChange={(event) => setPersonalizado(event.target.checked)}
                  className="m-0 h-4 w-4 cursor-pointer accent-primary"
                />
                {blackFriday ? "Personalizar grátis" : `Personalizar (+${formatarMoeda(precoPersonalizacao(produto.tipo))})`}
              </label>
            )}

            {personalizacaoAtiva && (
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm font-semibold text-text-muted" htmlFor="product-personalized-name">
                  Nome <span className="text-xs font-normal">até 40 caracteres</span>
                  <input
                    id="product-personalized-name"
                    type="text"
                    value={nomePersonalizado}
                    maxLength={40}
                    onChange={(event) => setNomePersonalizado(event.target.value.toUpperCase().slice(0, 40))}
                    placeholder="ex: SILVA"
                    className="mt-2 w-full rounded-md border border-border bg-card-bg px-3 py-2 text-sm text-text-main"
                  />
                </label>
                <label className="block text-sm font-semibold text-text-muted" htmlFor="product-personalized-number">
                  Número <span className="text-xs font-normal">até 4 dígitos</span>
                  <input
                    id="product-personalized-number"
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={numeroPersonalizado}
                    onChange={(event) => setNumeroPersonalizado(event.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
                    placeholder="ex: 10"
                    className="mt-2 w-full rounded-md border border-border bg-card-bg px-3 py-2 text-sm text-text-main"
                  />
                </label>
              </div>
            )}

            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1 rounded-md bg-bg-base p-3 text-sm tabular-nums" aria-label="Resumo do total">
              {priceInfo.promo != null ? (
                <>
                  <span className="text-text-muted line-through">Preço base:</span>
                  <span className="text-right text-text-muted line-through">{formatarMoeda(priceInfo.base)}</span>
                  <span className="font-semibold text-accent">Preço promocional:</span>
                  <span className="text-right font-semibold text-accent">{formatarMoeda(priceInfo.promo)}</span>
                </>
              ) : (
                <>
                  <span>Preço base:</span>
                  <span className="text-right">{formatarMoeda(priceInfo.base)}</span>
                </>
              )}
              {adicionalTam > 0 && (
                <>
                  <span>Tamanho {tamanho}:</span>
                  <span className="text-right">+{formatarMoeda(adicionalTam)}</span>
                </>
              )}
              {(adicionalPers > 0 || (blackFriday && (personalizacaoAtiva || estampaFixa))) && (
                <>
                  <span>{estampaFixa ? `Estampa ${estampaFixa.label}` : "Personalização"}:</span>
                  {estampaGratisNaBlackFriday ? (
                    <div className="text-right">
                      <s className="text-text-muted">+{formatarMoeda(precoNormalEstampaFixa)}</s>
                      <span className="block text-[11px] font-medium text-text-muted">Grátis na Black Friday</span>
                    </div>
                  ) : (
                    <span className="text-right">{blackFriday ? "Grátis" : `+${formatarMoeda(adicionalPers)}`}</span>
                  )}
                </>
              )}
              <div className="col-span-2 mt-1 flex justify-between border-t border-border pt-2 text-base font-bold">
                <span>Total:</span>
                <span>{formatarMoeda(precoFinal)}</span>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs text-text-muted">Entrega grátis em Bezerros ou retirada em Caruaru em até 30 dias úteis após a produção.</p>
              <div className="purchase-bar fixed inset-x-0 bottom-0 z-40 flex items-center gap-3 border-t border-border bg-card-bg px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_20px_#11142912] sm:static sm:block sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none">
                <div className="shrink-0 sm:hidden">
                  <span className="block text-xs text-text-muted">{tamanho ? `Tam. ${tamanho}` : "Total"}</span>
                  <strong className="text-base text-primary" aria-live="polite">{formatarMoeda(precoFinal)}</strong>
                </div>
                <button
                  type="button"
                  className="min-h-12 flex-1 rounded-xl bg-accent px-3 text-sm font-bold text-white transition-colors hover:bg-[#b62639] sm:w-full sm:px-5"
                  onClick={handleAddToCart}
                >
                  {ctaLabel}
                </button>
              </div>
            </div>
          </div>

          <p className="mt-2 text-xs text-text-muted">Confira as medidas antes de comprar.</p>
          <p className={feedback ? "mt-2 text-sm text-primary" : "text-sm text-primary"} aria-live="polite">{feedback}</p>
          <ul className="mt-3 grid grid-cols-2 gap-2 text-xs font-semibold text-text-muted" aria-label="Benefícios">
             <li className="rounded-xl bg-bg-base p-2.5"><strong className="mb-1 block text-primary">Pagamento seguro</strong>Via Mercado Pago</li>
            <li className="rounded-xl bg-bg-base p-2.5"><strong className="mb-1 block text-primary">Entrega grátis</strong>Em Bezerros-PE</li>
          </ul>
        </section>

        <div className="grid items-stretch gap-4 md:grid-cols-2 lg:col-start-1 lg:row-start-2">
          <section className="h-full rounded-2xl border border-border bg-card-bg p-5 shadow-card" aria-labelledby="product-details-title">
            <h2 id="product-details-title" className="text-lg font-bold text-primary mb-3">Detalhes do produto</h2>
            <dl className="grid gap-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-text-muted">Time</dt>
                <dd className="text-right font-medium text-text-main">{produto.time}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-text-muted">Liga</dt>
                <dd className="text-right font-medium text-text-main">{produto.liga}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-text-muted">Temporada</dt>
                <dd className="text-right font-medium text-text-main">{produto.temporada}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-text-muted">Modelo/tipo</dt>
                <dd className="text-right font-medium text-text-main">{produto.tipo}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-text-muted">Acabamento do escudo</dt>
                <dd className="min-w-0 break-words text-right font-medium text-text-main">
                  {produto.tipo === "NBA" ? "Conforme as fotos do modelo" : produto.tipo.includes("Jogador") ? "Aplicado por termotransferência" : "Bordado"}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-text-muted">Versões</dt>
                <dd className="text-right font-medium text-text-main">{produto.feminino ? "Masculina e feminina" : "Masculina"}</dd>
              </div>
            </dl>
          </section>

          <section className="h-full rounded-2xl border border-border bg-card-bg p-5 shadow-card" aria-labelledby="delivery-details-title">
            <h2 id="delivery-details-title" className="text-lg font-bold text-primary mb-3">Entrega e pagamento</h2>
            <ul className="grid gap-2 text-sm text-text-main">
              <li>Produção em até 7 dias úteis.</li>
              <li>Entrega gratuita em Bezerros-PE em até 30 dias úteis após a produção.</li>
              <li>Retirada em Caruaru-PE.</li>
              <li>Pagamento seguro e parcelamento via Mercado Pago.</li>
            </ul>
          </section>
        </div>
      </div>

      {relatedProducts.length > 0 && (
        <section className="mt-10" aria-labelledby="related-products-title">
          <div className="mb-5">
            <p className="mb-1 text-xs font-bold uppercase tracking-[0.16em] text-accent">Você também pode gostar</p>
            <h2 id="related-products-title" className="text-xl font-bold text-primary">Produtos relacionados</h2>
            <p className="mt-2 max-w-2xl text-sm text-text-muted">Encontre outros modelos para completar sua coleção.</p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
            {relatedProducts.map((related) => {
              const relatedImages = parseImageUrls(related.imagem_urls);
              const relatedImage = relatedImages[0]
                ? getCachedImageUrl(relatedImages[0], related.cached_image_urls, 0, "small")
                : "/rm-imports-icon.png";
              const relatedPriceInfo = getPrecoProduto(
                related.tipo,
                config,
                related.preco_customizado,
                (related.promocao_tipo as PromocaoTipo) ?? undefined,
                related.promocao_valor,
                related.time,
                related.temporada,
                related.id,
              );
              return (
                <Link
                  key={related.id}
                  to={productUrl(related)}
                  state={{ from: location.pathname, genero: genero.toLowerCase() }}
                  className="group flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card-bg shadow-card transition-all hover:-translate-y-1 hover:border-accent/30 hover:shadow-card-hover motion-reduce:transform-none motion-reduce:transition-none"
                >
                  <div className="aspect-square overflow-hidden bg-gray-100">
                    <img
                      src={relatedImage}
                      alt={related.nome}
                      className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-105 group-focus-visible:scale-105 motion-reduce:transform-none motion-reduce:transition-none"
                      loading="lazy"
                    />
                  </div>
                   <div className="flex flex-1 flex-col p-3 transition-colors duration-200 group-hover:bg-accent/5 group-focus-visible:bg-accent/5">
                     <h3 className="min-h-10 line-clamp-2 font-semibold text-sm leading-5 text-text-main transition-colors duration-200 group-hover:text-accent group-focus-visible:text-accent">{catalogTitle(related)}</h3>
                    <p className="mt-2 text-sm font-bold text-accent">
                      {formatarMoeda(relatedPriceInfo.promo ?? relatedPriceInfo.base)}
                    </p>
                    <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-2">
                        <span className={`inline-flex w-fit items-center rounded-full px-2 py-1 text-xs font-medium transition-colors duration-200 ${related.time === produto.time ? "bg-accent text-white" : "bg-bg-base text-text-muted"}`}>
                          {related.time}
                        </span>
                        <span className={`inline-flex w-fit items-center rounded-full px-2 py-1 text-xs font-medium transition-colors duration-200 ${related.tipo === produto.tipo ? "bg-accent text-white" : "bg-bg-base text-text-muted"}`}>
                          {related.tipo}
                        </span>
                        <span className={`inline-flex w-fit items-center rounded-full px-2 py-1 text-xs font-medium transition-colors duration-200 ${related.temporada === produto.temporada ? "bg-accent text-white" : "bg-bg-base text-text-muted"}`}>
                          {related.temporada}
                        </span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {lightboxIndex !== null && (
        <ImageLightbox
          images={imagensDoModelo}
          alt={produto.nome}
          initialIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          cachedImageUrls={cacheDoModelo}
        />
      )}

    </div>
  );
}
