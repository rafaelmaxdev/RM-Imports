import { calculateServerItemPrice, validateProductVariant } from "../../server/lib/checkout";
import type { LojaConfig, OrderItem } from "../types";
import type { DbProduto } from "./db";
import { MAX_ITENS_PACOTE } from "./status";

export interface AdminOrderLine {
  produto: DbProduto;
  quantidade: number;
  tamanho: string;
  genero: "Masculino" | "Feminino";
  personalizado: boolean;
  nomePersonalizado: string;
  numeroPersonalizado: string;
}

export function buildAdminOrderItems(lines: AdminOrderLine[], config: LojaConfig) {
  const count = lines.reduce((sum, line) => sum + line.quantidade, 0);
  if (!count || count > MAX_ITENS_PACOTE || lines.some(({ quantidade }) => !Number.isInteger(quantidade) || quantidade < 1)) {
    throw new Error(`O pedido deve ter entre 1 e ${MAX_ITENS_PACOTE} peças.`);
  }

  return lines.flatMap((line) => {
    const { produto, tamanho, genero, personalizado, quantidade } = line;
    validateProductVariant(produto, line);
    const nome = line.nomePersonalizado.trim().toUpperCase();
    const numero = line.numeroPersonalizado.trim();
    if (personalizado && (!nome || nome.length > 40 || !/^\d{1,4}$/.test(numero))) {
      throw new Error("Preencha o nome e o número da personalização.");
    }

    const item: OrderItem & { productId: string } = {
      productId: produto.id,
      nome: produto.nome,
      tipo: produto.tipo,
      temporada: produto.temporada,
      yupooUrl: produto.yupoo_url ?? "",
      tamanho,
      genero,
      feminino: genero === "Feminino",
      personalizado,
      ...(personalizado && { nomePersonalizado: nome, numeroPersonalizado: numero }),
      prontaEntrega: false,
      ...calculateServerItemPrice(produto, { tamanho, personalizado }, config),
    };
    // Pacotes e custos identificam cada peça pelo seu índice dentro do pedido.
    return Array.from({ length: quantidade }, () => item);
  });
}
