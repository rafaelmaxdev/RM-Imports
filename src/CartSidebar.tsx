import { useState, useCallback, useRef, useEffect, useLayoutEffect } from "react";
import { CheckoutReviewError, useCart } from "./CartContext";
import useBodyScrollLock from "./hooks/useBodyScrollLock";
import type { CartItem, OrderAddress, PaymentMethod, Cupom } from "./types";
import {
  ADICIONAL_TAMANHO, TIPOS_SEM_PERSONALIZACAO, formatarMoeda, yupooThumbnailUrl, getCachedImageUrl,
  precoPersonalizacao, tamanhosDisponiveis,
} from "./types";
import { validarCupom, aplicarCupom } from "./lib/db";
import { hasPromotionalDiscount, isValidDeliveryCep, normalizeBrazilPhone, PROMOTION_COUPON_ERROR } from "../server/lib/checkout";
import { nbaPlayer } from "../server/lib/nba-jerseys";
import { fixedPrint } from "../server/lib/fixed-print";
import { normalizeBuyerIdentity } from "../server/lib/buyer-identity";
import { ensureMPDeviceScript } from "./lib/mpDevice";
import { Link } from "react-router-dom";

interface CartSidebarProps {
  onClose: () => void;
  onCheckout: (endereco: OrderAddress, paymentMethod: PaymentMethod, cupom?: { codigo: string; desconto: number }) => Promise<void>;
}

interface ViaCepResponse {
  cep: string;
  logradouro: string;
  bairro: string;
  localidade: string;
  uf: string;
  erro?: boolean;
}

interface RuaSugestao {
  cep: string;
  logradouro: string;
  bairro: string;
  localidade: string;
  uf: string;
}

function formatarCep(valor: string): string {
  const digits = valor.replace(/\D/g, "").slice(0, 8);
  if (digits.length > 5) return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  return digits;
}

function formatarTelefone(valor: string): string {
  const raw = valor.replace(/\D/g, "");
  const digits = (raw.length >= 12 && raw.startsWith("55") ? raw.slice(2) : raw).slice(0, 11);
  if (digits.length === 0) return "";
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 7) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

type Step = "cart" | "address" | "payment";
const CEP_NOT_FOUND = "CEP não encontrado.";

function EditCartItem({ item, index, onClose }: { item: CartItem; index: number; onClose: (saved: boolean) => void }) {
  const { updateCartItem } = useCart();
  const [size, setSize] = useState(item.tamanho);
  const [name, setName] = useState(item.nomePersonalizado ?? "");
  const [number, setNumber] = useState(item.numeroPersonalizado ?? "");
  const canPrint = !TIPOS_SEM_PERSONALIZACAO.includes(item.tipo) && !fixedPrint(item.productId) && !nbaPlayer(item);
  const [print, setPrint] = useState(canPrint && item.personalizado);
  const valid = !print || (name.trim() && name.trim().length <= 40 && /^\d{1,4}$/.test(number));
  const field = "mt-1 w-full rounded-lg border border-border bg-card-bg p-2 text-sm";

  return (
    <div className="mt-3 grid gap-3 rounded-xl bg-bg-base p-3 text-xs text-text-main">
      <label>
        Tamanho
        <select value={size} onChange={(e) => setSize(e.target.value)} className={field}>
          {tamanhosDisponiveis(item.tipo, item.genero === "Feminino").map((value) => (
            <option key={value} value={value}>
              {value}{ADICIONAL_TAMANHO[value] ? " +" + formatarMoeda(ADICIONAL_TAMANHO[value]) : ""}
            </option>
          ))}
        </select>
      </label>
      {canPrint && (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={print} onChange={(e) => setPrint(e.target.checked)} />
          {item.blackFriday ? "Personalização grátis" : "Personalizar +" + formatarMoeda(precoPersonalizacao(item.tipo))}
        </label>
      )}
      {print && (
        <>
          <label>Nome na camisa
            <input className={field} maxLength={40} value={name} onChange={(e) => setName(e.target.value.toUpperCase())} />
          </label>
          <label>Número na camisa
            <input className={field} inputMode="numeric" maxLength={4} value={number} onChange={(e) => setNumber(e.target.value.replace(/\D/g, ""))} />
          </label>
          {!valid && <p role="alert">Informe um nome de até 40 caracteres e um número de até 4 dígitos.</p>}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="min-h-10 flex-1 cursor-pointer rounded-lg border border-border px-2" onClick={() => onClose(false)}>Cancelar</button>
        <button type="button" className="min-h-10 flex-1 cursor-pointer rounded-lg bg-primary px-2 font-bold text-white disabled:opacity-50"
          disabled={!valid}
          onClick={() => {
            updateCartItem(index, {
              tamanho: size, personalizado: print, nomePersonalizado: print ? name.trim() : undefined,
              numeroPersonalizado: print ? number : undefined,
            });
            onClose(true);
          }}
        >Salvar</button>
      </div>
    </div>
  );
}

export default function CartSidebar({ onClose, onCheckout }: CartSidebarProps) {
  const { cart, removeFromCart, total } = useCart();
  const dialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [reviewedTotal, setReviewedTotal] = useState<number | null>(null);
  const [step, setStep] = useState<Step>("cart");
  const [cepLoading, setCepLoading] = useState(false);
  const cepRequest = useRef(0);
  const [cepError, setCepError] = useState("");
  const [ruaSugestoes, setRuaSugestoes] = useState<RuaSugestao[]>([]);
  const [ruaLoading, setRuaLoading] = useState(false);
  const [showSugestoes, setShowSugestoes] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ruaRef = useRef<HTMLDivElement>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("pix");

  const [endereco, setEndereco] = useState<OrderAddress>({
    nome: "",
    rua: "",
    numero: "",
    complemento: "",
    bairro: "",
    cidade: "Bezerros",
    estado: "PE",
    cep: "",
    telefone: "",
    email: "",
    deliveryMethod: "entrega" as const,
  });

  const [erro, setErro] = useState("");
  const [finalizando, setFinalizando] = useState(false);
  const [finalizacaoErro, setFinalizacaoErro] = useState("");
  const [cupomCodigo, setCupomCodigo] = useState("");
  const [cupomAplicado, setCupomAplicado] = useState<Cupom | null>(null);
  const [cupomErro, setCupomErro] = useState("");
  const [cupomLoading, setCupomLoading] = useState(false);
  const subtotalBase = cart.reduce((sum, item) => sum + (item.precoBase ?? item.preco), 0);
  const hasPromotion = hasPromotionalDiscount(cart) || cart.some((item) => item.quantityGroup || item.blackFriday);
  const totalComDesconto = !hasPromotion && cupomAplicado ? aplicarCupom(total, cupomAplicado, subtotalBase) : total;
  const totalChanged = reviewedTotal !== null && reviewedTotal !== totalComDesconto;

  // Fechar dropdown ao clicar fora + limpar debounce ao desmontar
  useEffect(() => {
    ensureMPDeviceScript();

    function handleClickOutside(e: MouseEvent) {
      if (ruaRef.current && !ruaRef.current.contains(e.target as Node)) {
        setShowSugestoes(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const buscarCep = useCallback(async (cepDigits: string) => {
    const request = ++cepRequest.current;
    setCepLoading(true);
    setCepError("");
    try {
      const res = await fetch(`https://viacep.com.br/ws/${cepDigits}/json/`);
      const data: ViaCepResponse = await res.json();
      if (request !== cepRequest.current) return;
      if (data.erro) {
        setCepError(CEP_NOT_FOUND);
        return;
      }
      setEndereco((prev) => {
        const cidade = data.localidade || prev.cidade;
        const estado = data.uf || prev.estado;
        const next = {
          ...prev,
          rua: data.logradouro || prev.rua,
          bairro: data.bairro || prev.bairro,
          cidade,
          estado,
        };
        // Validate for entrega mode
        if (prev.deliveryMethod === "entrega") {
          if (cidade.toLowerCase() !== "bezerros" || estado !== "PE") {
            setErro("Entrega disponível apenas para Bezerros-PE.");
          } else {
            setErro("");
          }
        }
        return next;
      });
    } catch (err) {
      if (request !== cepRequest.current) return;
      console.error("Erro ao buscar CEP:", err);
      setCepError("Consulta de CEP indisponível. Confira o endereço manualmente.");
    } finally {
      if (request === cepRequest.current) setCepLoading(false);
    }
  }, []);

  const buscarRuas = useCallback(async (query: string, uf: string, cidade: string) => {
    if (query.length < 3 || !uf || !cidade) {
      setRuaSugestoes([]);
      setShowSugestoes(false);
      return;
    }
    setRuaLoading(true);
    try {
      const res = await fetch(
        `https://viacep.com.br/ws/${uf}/${encodeURIComponent(cidade)}/${encodeURIComponent(query)}/json/`
      );
      const data: RuaSugestao[] = await res.json();
      setRuaSugestoes(Array.isArray(data) ? data.slice(0, 8) : []);
      setShowSugestoes(true);
    } catch {
      setRuaSugestoes([]);
    } finally {
      setRuaLoading(false);
    }
  }, []);

  function handleRuaChange(value: string) {
    updateField("rua", value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      buscarRuas(value, endereco.estado, endereco.cidade);
    }, 350);
  }

  function selecionarRua(sug: RuaSugestao) {
    cancelCepLookup();
    setEndereco((prev) => ({
      ...prev,
      rua: sug.logradouro,
      bairro: sug.bairro || prev.bairro,
      cidade: sug.localidade || prev.cidade,
      estado: sug.uf || prev.estado,
      cep: sug.cep ? formatarCep(sug.cep) : prev.cep,
    }));
    setRuaSugestoes([]);
    setShowSugestoes(false);
    setErro("");
  }

  function validateAddress(): boolean {
    function reject(field: string, message: string) {
      setErro(message);
      setStep("address");
      requestAnimationFrame(() => document.getElementById("cart-" + field)?.focus());
      return false;
    }

    if (!endereco.nome.trim()) return reject("nome", "Informe seu nome.");
    try {
      normalizeBrazilPhone(endereco.telefone);
    } catch {
      return reject("telefone", "Informe o telefone completo com DDD.");
    }
    try {
      normalizeBuyerIdentity({ email: endereco.email });
    } catch (err) {
      return reject("email", err instanceof Error ? err.message : "Informe um e-mail válido.");
    }
    if (endereco.deliveryMethod === "entrega") {
      if (!endereco.rua.trim()) return reject("rua", "Informe a rua.");
      if (!endereco.numero.trim()) return reject("numero", "Informe o número do imóvel.");
      if (!isValidDeliveryCep(endereco.cep)) return reject("cep", "Informe um CEP válido com 8 dígitos.");
      if (cepLoading) return reject("cep", "Aguarde a consulta do CEP.");
      if (cepError === CEP_NOT_FOUND) return reject("cep", "Confira o CEP informado.");
      if (endereco.cidade.toLowerCase() !== "bezerros" || endereco.estado !== "PE") {
        return reject("cep", "Entrega disponível apenas para Bezerros-PE.");
      }
      if (!endereco.bairro.trim()) return reject("bairro", "Informe o bairro.");
    }
    setErro("");
    return true;
  }

  function handleNext() {
    if (step === "cart") {
      setFinalizacaoErro("");
      setStep("address");
    } else if (step === "address" && validateAddress()) {
      if (hasPromotion && cupomAplicado) {
        setCupomErro(PROMOTION_COUPON_ERROR);
        return;
      }
      setReviewedTotal(totalComDesconto);
      setFinalizacaoErro("");
      setStep("payment");
    }
  }

  async function handleConfirm() {
    if (finalizando || totalChanged || !validateAddress()) return;
    if (hasPromotion && cupomAplicado) {
      setCupomErro(PROMOTION_COUPON_ERROR);
      setStep("address");
      return;
    }
    setFinalizacaoErro("");
    const desconto = cupomAplicado && !hasPromotion ? total - totalComDesconto : 0;
    setFinalizando(true);
    try {
      await onCheckout(endereco, paymentMethod, cupomAplicado && !hasPromotion ? { codigo: cupomAplicado.codigo, desconto } : undefined);
    } catch (err) {
      if (err instanceof CheckoutReviewError && err.couponChanged) {
        setCupomAplicado(null);
        setCupomErro(err.message);
        setStep("address");
      } else {
        if (err instanceof CheckoutReviewError) {
          setCupomAplicado(null);
          setStep("cart");
        }
        setFinalizacaoErro(err instanceof Error ? err.message : "Não foi possível finalizar o pedido.");
      }
    } finally {
      setFinalizando(false);
    }
  }

  function cancelCepLookup() {
    cepRequest.current++;
    setCepLoading(false);
    setCepError("");
  }

  function updateField(field: keyof OrderAddress, value: string) {
    setEndereco((prev) => ({ ...prev, [field]: value }));
    if (field === "telefone" && cupomAplicado) {
      setCupomAplicado(null);
      setCupomErro("");
    }
    setErro("");
  }

  function handleCepChange(rawValue: string) {
    const formatted = formatarCep(rawValue);
    const digits = rawValue.replace(/\D/g, "").slice(0, 8);
    updateField("cep", formatted);
    cancelCepLookup();
    if (isValidDeliveryCep(digits)) {
      buscarCep(digits);
    }
  }

  function handleDeliveryMethodChange(method: "entrega" | "retirada") {
    if (method === endereco.deliveryMethod) return;
    cancelCepLookup();
    setErro("");
    if (method === "retirada") {
      // Auto-fill Caruaru data
      setEndereco((prev) => ({
        ...prev,
        deliveryMethod: "retirada",
        cidade: "Caruaru",
        estado: "PE",
        rua: "Retirada em Caruaru",
        numero: "S/N",
        bairro: "Centro",
        cep: "55000-000",
      }));
    } else {
      // Switching to entrega — pre-fill Bezerros/PE so street search works immediately
      setEndereco((prev) => ({
        ...prev,
        deliveryMethod: "entrega",
        rua: "",
        numero: "",
        bairro: "",
        cidade: "Bezerros",
        estado: "PE",
        cep: "",
      }));
    }
  }

  const paymentOptions: { value: PaymentMethod; label: string; icon: string; desc: string }[] = [
    { value: "pix", label: "Pix", icon: "📱", desc: "Pagamento instantâneo" },
    { value: "credit_card", label: "Cartão de Crédito", icon: "💳", desc: "Parcele em até 12x" },
    { value: "debit_card", label: "Cartão de Débito", icon: "🏦", desc: "Débito à vista" },
  ];

  useLayoutEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);

  useBodyScrollLock(true);

  return (
    <dialog
      ref={dialog}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-none bg-primary/65 p-0 text-text-main animate-cart-overlay backdrop:bg-transparent backdrop-blur-sm"
      aria-label="Carrinho de compras"
      onCancel={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="absolute bottom-0 right-0 top-0 flex w-full flex-col animate-cart-panel bg-card-bg shadow-[-20px_0_70px_rgba(0,0,0,0.24)] sm:max-w-[460px]">
        <div className="relative flex items-center justify-between border-b border-border px-5 py-4 pr-20 sm:px-6 sm:pr-20">
          <h3 aria-live="polite" className="m-0 text-lg font-black tracking-tight text-primary">
            {step === "cart" ? `Carrinho (${cart.length})` : step === "address" ? (endereco.deliveryMethod === "retirada" ? "Dados para Retirada" : "Endereço de Entrega") : "Pagamento"}
          </h3>
          <button className="absolute right-4 top-1/2 flex h-11 w-11 shrink-0 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-none bg-bg-base p-0 text-text-muted transition-colors hover:text-accent" onClick={onClose} aria-label="Fechar carrinho">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
              <path d="M3 3L15 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              <path d="M15 3L3 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        {/* Step indicators */}
        {cart.length > 0 && (
          <div className="px-6 py-3 bg-gray-50 border-b border-border">
            <div className="flex items-center justify-center gap-1 text-xs font-semibold">
              <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full transition-colors ${step === 'cart' ? 'bg-accent text-white' : 'text-text-muted'}`}>
                <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${step === 'cart' ? 'bg-white text-accent' : 'bg-gray-300 text-white'}`}>1</span>
                Carrinho
              </span>
              <span className="text-border mx-1">→</span>
                <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full transition-colors ${step === 'address' ? 'bg-accent text-white' : step === 'payment' ? 'text-primary' : 'text-text-muted'}`}>
                  <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${step === 'address' ? 'bg-white text-accent' : step === 'payment' ? 'bg-primary text-white' : 'bg-gray-300 text-white'}`}>2</span>
                  {endereco.deliveryMethod === "retirada" ? "Retirada" : "Entrega"}
                </span>
              <span className="text-border mx-1">→</span>
              <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full transition-colors ${step === 'payment' ? 'bg-accent text-white' : 'text-text-muted'}`}>
                <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${step === 'payment' ? 'bg-white text-accent' : 'bg-gray-300 text-white'}`}>3</span>
                Pagamento
              </span>
            </div>
          </div>
        )}

        {cart.length === 0 ? (
          <div className="flex-1 flex items-center justify-center text-text-muted">
            <p>Seu carrinho está vazio.</p>
          </div>
        ) : step === "cart" ? (
          <>
            <div className="flex-1 overflow-y-auto px-4 py-4">
              {cart.map((item, i) => (
                <div key={i} className="flex gap-3 py-3 border-b border-border">
                  <img
                    src={
                      getCachedImageUrl(item.imagemUrl, item.cachedImageUrls, 0, "small") ||
                      yupooThumbnailUrl(item.imagemUrl, "small") ||
                      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='50' height='50'%3E%3Crect width='50' height='50' fill='%23eee'/%3E%3C/svg%3E"
                    }
                    alt={item.nome}
                    width={50}
                    height={50}
                    className="w-12.5 h-12.5 object-cover rounded-md"
                    loading="lazy"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-sm">
                      {item.nome}
                    </div>
                    <div className="mt-1 text-xs font-semibold text-primary">
                      {item.prontaEntrega ? "Pronta entrega" : "Sob encomenda"}
                    </div>
                    <div className="break-words text-xs text-text-muted">
                      {item.tamanho} • {item.genero}
                      {item.personalizado && ` • ${item.nomePersonalizado} #${item.numeroPersonalizado}`}
                    </div>
                    <div className="mt-1 flex flex-wrap items-baseline gap-1.5 font-bold text-accent text-sm">
                      {item.precoBase > item.preco && <s className="text-text-muted text-xs">{formatarMoeda(item.precoBase)}</s>}
                      <span>{formatarMoeda(item.preco)}</span>
                    </div>
                    {item.quantityGroup && (
                      <p className="mt-1 text-xs text-green-800">
                        Leve {item.quantityGroup}, pague {item.quantityGroup - 1} do mesmo produto. Adicionais à parte.
                      </p>
                    )}
                    {editing === i ? (
                      <EditCartItem item={item} index={i} onClose={(saved) => {
                        setEditing(null);
                        if (saved) setCupomAplicado(null);
                      }} />
                    ) : !item.prontaEntrega && editing === null && (
                      <button type="button" className="min-h-10 cursor-pointer text-xs font-semibold text-primary underline" onClick={() => setEditing(i)}>
                        Editar item
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label={`Remover ${item.nome} do carrinho`}
                    className="h-10 w-10 shrink-0 rounded-full text-text-muted cursor-pointer text-lg hover:text-accent disabled:opacity-40"
                    disabled={editing !== null}
                    onClick={() => { removeFromCart(i); setCupomAplicado(null); }}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>

            <div className="px-6 py-4 border-t border-border">
              <div className="flex flex-col gap-0.5 mb-4">
                {(() => {
                  const promoSavings = subtotalBase - total;
                  return (
                    <>
                      {promoSavings > 0.01 && (
                        <div className="flex justify-between text-xs text-text-muted">
                          <span>Subtotal (sem promo)</span>
                          <span>{formatarMoeda(subtotalBase)}</span>
                        </div>
                      )}
                      {promoSavings > 0.01 && (
                        <div className="flex justify-between text-xs text-green-600">
                          <span>Desconto de promoções</span>
                          <span>-{formatarMoeda(promoSavings)}</span>
                        </div>
                      )}
                    </>
                  );
                })()}
                {cupomAplicado && !hasPromotion && (
                  <div className="flex justify-between text-xs text-green-600">
                    <span>Desconto do cupom {cupomAplicado.codigo}</span>
                    <span>-{formatarMoeda(total - totalComDesconto)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-lg mt-1">
                  <span>Total:</span>
                  <span>{formatarMoeda(totalComDesconto)}</span>
                </div>
              </div>
              {finalizacaoErro && <div className="mb-2 text-sm text-accent" role="alert">{finalizacaoErro}</div>}
              <button
                className="w-full py-3 text-sm font-semibold bg-accent text-white rounded-md cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50"
                onClick={handleNext}
                disabled={editing !== null}
              >
                Continuar
              </button>
            </div>
          </>
        ) : step === "address" ? (
          <>
            <div className="flex-1 overflow-y-auto px-4 py-4 flex flex-col gap-3">
              {/* Delivery method selector */}
              <div className="flex gap-2">
                <button
                  className={`flex-1 flex flex-col items-center gap-0.5 p-3 rounded-lg border cursor-pointer transition-colors text-center ${
                    endereco.deliveryMethod === "entrega"
                      ? "border-accent bg-accent/5"
                      : "border-border hover:border-accent/50"
                  }`}
                  onClick={() => handleDeliveryMethodChange("entrega")}
                  aria-pressed={endereco.deliveryMethod === "entrega"}
                >
                  <span className="text-lg">🚚</span>
                  <span className="text-sm font-semibold text-text-main">Entrega em Bezerros</span>
                  <span className="text-[11px] text-text-muted">Receba em casa</span>
                </button>
                <button
                  className={`flex-1 flex flex-col items-center gap-0.5 p-3 rounded-lg border cursor-pointer transition-colors text-center ${
                    endereco.deliveryMethod === "retirada"
                      ? "border-accent bg-accent/5"
                      : "border-border hover:border-accent/50"
                  }`}
                  onClick={() => handleDeliveryMethodChange("retirada")}
                  aria-pressed={endereco.deliveryMethod === "retirada"}
                >
                  <span className="text-lg">🏪</span>
                  <span className="text-sm font-semibold text-text-main">Retirada em Caruaru</span>
                  <span className="text-[11px] text-text-muted">Busque pessoalmente</span>
                </button>
              </div>

              {/* Warning box */}
              <div className="p-3 bg-yellow-50 rounded-md border border-yellow-200">
                <p className="text-xs text-yellow-800 font-semibold">⚠️ Dados importantes</p>
                <p className="text-xs text-yellow-700 mt-1">
                  Certifique-se de preencher nome e telefone corretos. Usaremos essas informações para contato sobre seu pedido e atualizações de entrega.
                </p>
              </div>

              {/* Nome — always visible */}
              <div>
                <label htmlFor="cart-nome" className="block text-sm font-semibold text-text-muted mb-1">Nome completo *</label>
                <input
                  id="cart-nome"
                  type="text"
                  autoComplete="name"
                  maxLength={100}
                  value={endereco.nome}
                  onChange={(e) => updateField("nome", e.target.value)}
                  placeholder="Seu nome"
                  className="w-full px-3 py-2 text-sm border border-border rounded-md bg-card-bg"
                />
              </div>

              {/* Telefone — always visible */}
              <div>
                <label htmlFor="cart-telefone" className="block text-sm font-semibold text-text-muted mb-1">Telefone *</label>
                <input
                  id="cart-telefone"
                  type="tel"
                  autoComplete="tel"
                  readOnly={cupomLoading}
                  value={endereco.telefone}
                  onChange={(e) => updateField("telefone", formatarTelefone(e.target.value))}
                  placeholder="(81) 99999-9999"
                  className="w-full px-3 py-2 text-sm border border-border rounded-md bg-card-bg"
                />
              </div>

              <div>
                <label htmlFor="cart-email" className="block text-sm font-semibold text-text-muted mb-1">E-mail *</label>
                <input
                  id="cart-email"
                  type="email"
                  value={endereco.email}
                  onChange={(e) => updateField("email", e.target.value)}
                  autoComplete="email"
                  maxLength={254}
                  required
                  placeholder="voce@exemplo.com"
                  className="w-full px-3 py-2 text-sm border border-border rounded-md bg-card-bg"
                />
              </div>

              <p className="text-xs leading-5 text-text-muted">
                Seu e-mail é enviado ao Mercado Pago para processar o pagamento. Dados adicionais podem ser solicitados no ambiente de pagamento. {" "}
                <Link to="/politica-de-privacidade" target="_blank" rel="noopener" className="font-semibold text-primary underline hover:text-accent">Política de privacidade (nova aba)</Link>
              </p>

              {/* Coupon */}
              <div className="mb-4">
                {cupomAplicado ? (
                  <div className="flex items-center justify-between p-2.5 bg-green-50 border border-green-200 rounded-md">
                    <div>
                      <span className="text-xs font-semibold text-green-700">Cupom aplicado: {cupomAplicado.codigo}</span>
                      <span className="text-xs text-green-600 ml-2">
                        ({formatarMoeda(total - totalComDesconto)} de desconto)
                      </span>
                    </div>
                    <button
                      className="text-xs font-semibold text-red-500 bg-transparent border-none cursor-pointer hover:text-red-700"
                      onClick={() => { setCupomAplicado(null); setCupomCodigo(""); setCupomErro(""); }}
                    >
                      Remover
                    </button>
                  </div>
                ) : hasPromotion ? (
                  <p className="text-sm text-text-muted">Cupons não se aplicam a produtos em promoção.</p>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      aria-label="Cupom de desconto"
                      maxLength={50}
                      disabled={cupomLoading}
                      value={cupomCodigo}
                      onChange={(e) => setCupomCodigo(e.target.value.toUpperCase())}
                      placeholder="Cupom de desconto"
                      className="min-w-0 flex-1 px-3 py-2 text-sm border border-border rounded-md bg-card-bg"
                    />
                    <button
                      className="px-3 py-2 text-sm font-semibold bg-primary text-white rounded-md cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-50"
                      disabled={cupomLoading || !cupomCodigo.trim() || endereco.telefone.replace(/\D/g, "").length < 10}
                      onClick={async () => {
                        setCupomLoading(true);
                        setCupomErro("");
                        try {
                          const cupom = await validarCupom(cupomCodigo, total, endereco.telefone);
                          if (cupom) {
                            const totalComCupom = aplicarCupom(total, cupom, subtotalBase);
                            if (totalComCupom >= total) {
                              setCupomErro("Este pedido já atingiu o limite de 20% de desconto.");
                            } else {
                              setCupomAplicado(cupom);
                            }
                          } else {
                            setCupomErro("Cupom inválido ou expirado.");
                          }
                        } catch (err) {
                          setCupomErro(err instanceof Error ? err.message : "Erro ao validar cupom.");
                        } finally {
                          setCupomLoading(false);
                        }
                      }}
                    >
                      {cupomLoading ? "..." : "Aplicar"}
                    </button>
                  </div>
                )}
                {((!hasPromotion && cupomErro) || (hasPromotion && cupomAplicado)) && (
                  <p className="text-xs text-accent mt-1" role="alert">
                    {hasPromotion && cupomAplicado ? PROMOTION_COUPON_ERROR : cupomErro}
                  </p>
                )}
                {!hasPromotion && endereco.telefone.replace(/\D/g, "").length < 10 && (
                  <p className="text-xs text-text-muted mt-1">Informe um telefone válido antes de aplicar o cupom.</p>
                )}
              </div>

              {endereco.deliveryMethod === "entrega" ? (
                <>
                  {/* Entrega fields — rua first, with CEP as an alternative lookup */}
                  <div className="p-2.5 bg-green-50 rounded-md border border-green-200">
                    <p className="text-xs text-green-800 font-semibold">Entrega grátis em Bezerros-PE</p>
                    <p className="text-[11px] text-green-700 mt-0.5">Digite sua rua para localizar o endereço. Se preferir, também pode buscar pelo CEP.</p>
                  </div>

                  <div className="flex gap-2">
                    <div className="flex-1 relative" ref={ruaRef}>
                      <label htmlFor="cart-rua" className="block text-sm font-semibold text-text-muted mb-1">Rua *</label>
                      <input
                        id="cart-rua"
                        type="text"
                        maxLength={150}
                        value={endereco.rua}
                        onChange={(e) => handleRuaChange(e.target.value)}
                        onFocus={() => ruaSugestoes.length > 0 && setShowSugestoes(true)}
                        placeholder="Digite o nome da rua..."
                        autoComplete="off"
                        className="w-full px-3 py-2 text-sm border border-border rounded-md bg-card-bg"
                      />
                      {ruaLoading && (
                        <div className="absolute right-2.5 top-[34px] w-4 h-4 border-2 border-accent border-t-transparent rounded-full animate-spin" />
                      )}
                      {showSugestoes && ruaSugestoes.length > 0 && (
                        <ul className="absolute z-50 left-0 right-0 top-full mt-1 max-h-48 overflow-y-auto bg-card-bg border border-border rounded-md shadow-lg list-none m-0 p-0">
                          {ruaSugestoes.map((sug, i) => (
                            <li key={i} className="border-b border-border last:border-b-0">
                              <button type="button" className="w-full px-3 py-2 text-left text-sm cursor-pointer hover:bg-border focus:bg-border"
                                onClick={() => { selecionarRua(sug); document.getElementById("cart-numero")?.focus(); }}>
                                <span className="block font-medium text-text-main">{sug.logradouro}</span>
                                <span className="block text-xs text-text-muted">{sug.bairro} — CEP {sug.cep}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      <p className="text-[11px] text-text-muted mt-0.5">Digite ao menos 3 letras e selecione uma sugestão para preencher bairro e CEP.</p>
                    </div>
                    <div className="w-20">
                      <label htmlFor="cart-numero" className="block text-sm font-semibold text-text-muted mb-1">Número *</label>
                      <input
                        id="cart-numero"
                        type="text"
                        maxLength={20}
                        value={endereco.numero}
                        onChange={(e) => updateField("numero", e.target.value)}
                        placeholder="123"
                        className="w-full px-3 py-2 text-sm border border-border rounded-md bg-card-bg"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="cart-cep" className="block text-sm font-semibold text-text-muted mb-1">CEP *</label>
                    <div className="relative">
                      <input
                        id="cart-cep"
                        type="text"
                        autoComplete="postal-code"
                        inputMode="numeric"
                        value={endereco.cep}
                        onChange={(e) => handleCepChange(e.target.value)}
                        placeholder="00000-000"
                        maxLength={9}
                        className="w-full px-3 py-2 text-sm border border-border rounded-md bg-card-bg pr-9"
                      />
                      {cepLoading && (
                        <div className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 border-2 border-accent border-t-transparent rounded-full animate-spin" />
                      )}
                    </div>
                    {cepError && <p className="text-xs text-accent mt-1">{cepError}</p>}
                    <p className="text-[11px] text-text-muted mt-0.5">Preenchido ao selecionar a rua ou consulte pelo CEP.</p>
                  </div>
                  <div>
                    <label htmlFor="cart-complemento" className="block text-sm font-semibold text-text-muted mb-1">Complemento</label>
                    <input
                      id="cart-complemento"
                      type="text"
                      maxLength={100}
                      value={endereco.complemento}
                      onChange={(e) => updateField("complemento", e.target.value)}
                      placeholder="Apto, bloco, etc."
                      className="w-full px-3 py-2 text-sm border border-border rounded-md bg-card-bg"
                    />
                  </div>
                  <div>
                    <label htmlFor="cart-bairro" className="block text-sm font-semibold text-text-muted mb-1">Bairro *</label>
                    <input
                      id="cart-bairro"
                      type="text"
                      maxLength={100}
                      value={endereco.bairro}
                      onChange={(e) => updateField("bairro", e.target.value)}
                      placeholder="Preenchido automaticamente ao selecionar a rua"
                      className="w-full px-3 py-2 text-sm border border-border rounded-md bg-card-bg"
                    />
                  </div>
                  <div className="flex gap-2">
                    <div className="flex-1">
                      <label htmlFor="cart-cidade" className="block text-sm font-semibold text-text-muted mb-1">Cidade</label>
                      <input
                        id="cart-cidade"
                        type="text"
                        value={endereco.cidade}
                        readOnly
                        className="w-full px-3 py-2 text-sm border border-border rounded-md bg-gray-100 text-text-muted"
                      />
                    </div>
                    <div className="w-20">
                      <label htmlFor="cart-estado" className="block text-sm font-semibold text-text-muted mb-1">UF</label>
                      <input
                        id="cart-estado"
                        type="text"
                        value={endereco.estado}
                        readOnly
                        className="w-full px-3 py-2 text-sm border border-border rounded-md bg-gray-100 text-text-muted"
                      />
                    </div>
                  </div>
                </>
              ) : (
                <>
                  {/* Retirada info box */}
                  <div className="p-3 bg-primary/5 rounded-md border border-border">
                    <p className="text-sm font-semibold text-text-main">📍 Retirada em Caruaru</p>
                    <p className="text-xs text-text-muted mt-1">
                      Retirada na <strong className="text-text-main">Magazine Luiza</strong> — Centro de Caruaru
                    </p>
                    <p className="text-xs text-text-muted mt-1">
                      Após o pagamento, avisaremos quando o pedido estiver disponível para retirada.
                    </p>
                  </div>
                </>
              )}
            </div>

            {erro && <div className="text-accent text-sm text-center px-4" role="alert">{erro}</div>}

            <div className="px-6 py-4 border-t border-border">
              <div className="flex flex-col gap-0.5 mb-3">
                {(() => {
                  const promoSavings = subtotalBase - total;
                  return (
                    <>
                      {promoSavings > 0.01 && (
                        <div className="flex justify-between text-xs text-text-muted">
                          <span>Subtotal (sem promo)</span>
                          <span>{formatarMoeda(subtotalBase)}</span>
                        </div>
                      )}
                      {promoSavings > 0.01 && (
                        <div className="flex justify-between text-xs text-green-600">
                          <span>Desconto de promoções</span>
                          <span>-{formatarMoeda(promoSavings)}</span>
                        </div>
                      )}
                    </>
                  );
                })()}
                {cupomAplicado && !hasPromotion && (
                  <div className="flex justify-between text-xs text-green-600">
                    <span>Desconto do cupom {cupomAplicado.codigo}</span>
                    <span>-{formatarMoeda(total - totalComDesconto)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-lg mt-1">
                  <span>Total:</span>
                  <span>{formatarMoeda(totalComDesconto)}</span>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  className="flex-1 py-3 text-sm font-semibold bg-border text-text-main rounded-md cursor-pointer transition-colors hover:bg-gray-300"
                  onClick={() => setStep("cart")}
                  disabled={cupomLoading}
                >
                  Voltar
                </button>
                <button
                  className="flex-1 py-3 text-sm font-semibold bg-accent text-white rounded-md cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50"
                  onClick={handleNext}
                  disabled={cupomLoading || cepLoading}
                >
                  Continuar
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto px-4 py-4">
              <p className="text-sm text-text-muted mb-4">Escolha a forma de pagamento:</p>
              {hasPromotion && cupomAplicado && (
                <div className="mb-4 p-3 bg-yellow-50 rounded-md border border-yellow-200 text-xs text-yellow-800" role="alert">
                  {PROMOTION_COUPON_ERROR}
                </div>
              )}
              <div className="flex flex-col gap-2">
                {paymentOptions.map((opt) => (
                  <button
                    key={opt.value}
                    aria-pressed={paymentMethod === opt.value}
                    disabled={finalizando}
                    className={`flex items-center gap-3 p-3 rounded-md border cursor-pointer transition-colors text-left ${
                      paymentMethod === opt.value
                        ? "border-accent bg-accent/5"
                        : "border-border hover:border-accent/50"
                    }`}
                    onClick={() => setPaymentMethod(opt.value)}
                  >
                    <span className="text-2xl">{opt.icon}</span>
                    <div className="flex-1">
                      <div className="font-semibold text-sm text-text-main">{opt.label}</div>
                      <div className="text-xs text-text-muted">{opt.desc}</div>
                    </div>
                    {paymentMethod === opt.value && (
                      <span className="text-accent font-bold">✓</span>
                    )}
                  </button>
                ))}
              </div>

              <div className="mt-4 p-3 bg-primary/5 rounded-md border border-border">
                  <p className="text-xs text-text-muted">
                    {paymentMethod === "pix" && "Você será redirecionado ao Mercado Pago para pagar via Pix. O pagamento é instantâneo e a confirmação é automática."}
                    {paymentMethod === "credit_card" && "Você será redirecionado ao Mercado Pago para pagar com cartão de crédito. Parcelamento em até 12x disponível."}
                    {paymentMethod === "debit_card" && "Você será redirecionado ao Mercado Pago para pagar com cartão de débito."}
                  </p>
                </div>

              <div className="mt-4 p-3 bg-yellow-50 rounded-md border border-yellow-200">
                <p className="text-xs text-yellow-800 font-semibold">⚠️ Importante:</p>
                <ul className="text-xs text-yellow-700 mt-1 space-y-1 list-disc list-inside">
                  <li>Confira seus dados antes de finalizar</li>
                  <li>Após o pagamento, guarde o ID da transação para suporte</li>
                  <li>A confirmação é automática via Mercado Pago</li>
                </ul>
              </div>

              {endereco.deliveryMethod === "retirada" && (
                <div className="mt-4 p-3 bg-blue-50 rounded-md border border-blue-200">
                  <p className="text-xs text-blue-800 font-semibold">📍 Retirada na Magazine Luiza — Centro de Caruaru</p>
                  <p className="text-xs text-blue-700 mt-1">
                    Após a confirmação do pagamento, avisaremos quando o pedido estiver disponível para retirada na Magazine Luiza, no Centro de Caruaru.
                  </p>
                </div>
              )}

              {endereco.deliveryMethod === "entrega" && (
                <div className="mt-4 p-3 bg-green-50 rounded-md border border-green-200">
                  <p className="text-xs text-green-800 font-semibold">🎉 Frete grátis — Entrega em Bezerros</p>
                  <p className="text-xs text-green-700 mt-1">
                    Sua entrega em Bezerros-PE é gratuita! Após a confirmação do pagamento, entraremos em contato para agendar a entrega.
                  </p>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-border">
              <div className="flex flex-col gap-0.5 mb-3">
                {(() => {
                  const promoSavings = subtotalBase - total;
                  return (
                    <>
                      {promoSavings > 0.01 && (
                        <div className="flex justify-between text-xs text-text-muted">
                          <span>Subtotal (sem promo)</span>
                          <span>{formatarMoeda(subtotalBase)}</span>
                        </div>
                      )}
                      {promoSavings > 0.01 && (
                        <div className="flex justify-between text-xs text-green-600">
                          <span>Desconto de promoções</span>
                          <span>-{formatarMoeda(promoSavings)}</span>
                        </div>
                      )}
                    </>
                  );
                })()}
                {cupomAplicado && !hasPromotion && (
                  <div className="flex justify-between text-xs text-green-600">
                    <span>Desconto do cupom {cupomAplicado.codigo}</span>
                    <span>-{formatarMoeda(total - totalComDesconto)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-lg mt-1">
                  <span>Total:</span>
                  <span>{formatarMoeda(totalComDesconto)}</span>
                </div>
              </div>
              {finalizacaoErro && <div className="text-accent text-sm text-center mb-2" role="alert">{finalizacaoErro}</div>}
              {totalChanged && <p className="mb-2 text-sm text-accent" role="alert">O preço mudou. Confira o novo total antes de finalizar.</p>}
              <div className="flex gap-2">
                <button
                  className="flex-1 py-3 text-sm font-semibold bg-border text-text-main rounded-md cursor-pointer transition-colors hover:bg-gray-300"
                  onClick={() => setStep("address")}
                  disabled={finalizando}
                >
                  Voltar
                </button>
                <button
                  className="flex-1 py-3 text-sm font-semibold bg-accent text-white rounded-md cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
                  onClick={totalChanged ? () => setStep("cart") : handleConfirm}
                  disabled={finalizando}
                >
                  {finalizando ? "Finalizando..." : totalChanged ? "Revisar carrinho" : "Finalizar Pedido"}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
