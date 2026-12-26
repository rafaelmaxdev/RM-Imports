interface SizeRow {
  tam: string;
  [key: string]: string;
}

interface SizeTable {
  tipos: string[];
  feminino?: boolean;
  title: string;
  subtitle?: string;
  headers: string[];
  rows: SizeRow[];
}

export const tables: SizeTable[] = [
  {
    tipos: ["Torcedor"],
    title: "Versão Torcedor",
    headers: ["Tam.", "Comprimento", "Largura", "Altura"],
    rows: [
      { tam: "P", comprimento: "69-71", largura: "53-55", altura: "162-170" },
      { tam: "M", comprimento: "71-73", largura: "55-57", altura: "170-176" },
      { tam: "G", comprimento: "73-75", largura: "57-58", altura: "176-182" },
      { tam: "GG", comprimento: "75-78", largura: "58-60", altura: "182-190" },
      { tam: "G1", comprimento: "78-81", largura: "60-62", altura: "190-195" },
      { tam: "G2", comprimento: "81-83", largura: "62-64", altura: "192-197" },
      { tam: "G3", comprimento: "84-85", largura: "64-66", altura: "194-199" },
    ],
  },
  {
    tipos: ["Torcedor"],
    feminino: true,
    title: "Versão Torcedor (Feminina)",
    headers: ["Tamanho", "Comprimento", "Largura", "Altura"],
    rows: [
      { tam: "P", comprimento: "61-63", largura: "40-41", altura: "150-160" },
      { tam: "M", comprimento: "63-66", largura: "41-44", altura: "160-165" },
      { tam: "G", comprimento: "66-69", largura: "44-47", altura: "165-170" },
      { tam: "GG", comprimento: "69-71", largura: "47-50", altura: "170-175" },
    ],
  },
  {
    tipos: ["Jogador"],
    title: "Versão Jogador",
    headers: ["Tam.", "Comprimento", "Largura", "Altura"],
    rows: [
      { tam: "P", comprimento: "67-69", largura: "49-51", altura: "162-170" },
      { tam: "M", comprimento: "69-71", largura: "51-53", altura: "170-175" },
      { tam: "G", comprimento: "71-73", largura: "53-55", altura: "175-180" },
      { tam: "GG", comprimento: "73-76", largura: "55-57", altura: "180-185" },
      { tam: "G1", comprimento: "76-78", largura: "57-60", altura: "185-190" },
      { tam: "G2", comprimento: "78-79", largura: "60-63", altura: "190-195" },
      { tam: "G3", comprimento: "80", largura: "63-66", altura: "195-200" },
    ],
  },
  {
    tipos: ["Jogador"],
    feminino: true,
    title: "Versão Jogador (Feminina)",
    headers: ["Tamanho", "Comprimento", "Largura", "Altura"],
    rows: [
      { tam: "P", comprimento: "59-61", largura: "36-37", altura: "150-158" },
      { tam: "M", comprimento: "61-64", largura: "37-40", altura: "158-163" },
      { tam: "G", comprimento: "64-67", largura: "40-44", altura: "163-168" },
      { tam: "GG", comprimento: "67-69", largura: "44-47", altura: "167-172" },
    ],
  },
  {
    tipos: ["Manga Longa Torcedor", "Manga Longa Jogador", "Manga Longa Retrô", "Retrô", "Treinamento", "Goleiro"],
    title: "Manga Longa / Retrô / Treinamento / Goleiro",
    headers: ["Tam.", "Comprimento", "Largura", "Altura"],
    rows: [
      { tam: "P", comprimento: "69-71", largura: "53-55", altura: "162-170" },
      { tam: "M", comprimento: "71-73", largura: "55-57", altura: "170-176" },
      { tam: "G", comprimento: "73-75", largura: "57-58", altura: "176-182" },
      { tam: "GG", comprimento: "75-78", largura: "58-60", altura: "182-190" },
      { tam: "G1", comprimento: "78-81", largura: "60-62", altura: "190-195" },
    ],
  },
  {
    tipos: ["Polo"],
    title: "Polo",
    headers: ["Tam.", "Comprimento", "Largura", "Altura"],
    rows: [
      { tam: "P", comprimento: "69-71", largura: "53-55", altura: "162-170" },
      { tam: "M", comprimento: "71-73", largura: "55-57", altura: "170-176" },
      { tam: "G", comprimento: "73-75", largura: "57-58", altura: "176-182" },
      { tam: "GG", comprimento: "75-78", largura: "58-60", altura: "182-190" },
    ],
  },
  {
    tipos: ["NBA"],
    title: "NBA — Swingman",
    subtitle: "Medidas da Xingkong. Peito é a circunferência completa. Variação de 1 a 3 cm.",
    headers: ["Tamanho", "Comprimento (cm)", "Peito (cm)"],
    rows: [
      { tam: "P", comprimento: "72", peito: "98" },
      { tam: "M", comprimento: "74", peito: "106" },
      { tam: "G", comprimento: "77", peito: "112" },
      { tam: "GG", comprimento: "79", peito: "120" },
      { tam: "G1", comprimento: "82", peito: "130" },
    ],
  },
  {
    tipos: ["NBA"],
    title: "NBA — Mitchell & Ness Retrô",
    subtitle: "Medidas da Xingkong. Peito é a circunferência completa. Variação de 1 a 3 cm.",
    headers: ["Tamanho", "Comprimento (cm)", "Peito (cm)"],
    rows: [
      { tam: "P", comprimento: "76,5", peito: "97" },
      { tam: "M", comprimento: "78,5", peito: "107" },
      { tam: "G", comprimento: "82,5", peito: "117" },
      { tam: "GG", comprimento: "83,5", peito: "127" },
      { tam: "G1", comprimento: "86,5", peito: "137" },
    ],
  },
];

export function sizeTablesFor(tipo: string, feminino: boolean, nome: string): SizeTable[] {
  const matching = tables.filter((table) => table.tipos.includes(tipo) && Boolean(table.feminino) === feminino);
  // A player's surname (e.g. Mitchell) is not a manufacturer or a cut.
  if (tipo !== "NBA") return matching;
  if (/mitchell\s*(?:&|and|e)\s*ness/i.test(nome)) return matching.filter((table) => table.title.includes("Mitchell"));
  if (/swingman/i.test(nome)) return matching.filter((table) => table.title.includes("Swingman"));
  // The edition alone doesn't establish sizing. Keep both references available.
  return /classic edition|retrô/i.test(nome) ? matching.reverse() : matching;
}

export const headerKeyMap: Record<string, string> = {
  "Tam.": "tam",
  "Tamanho": "tam",
  "Tamanho BR": "tam",
  "Comprimento": "comprimento",
  "Comprimento (cm)": "comprimento",
  "Largura": "largura",
  "Largura (cm)": "largura",
  "Altura": "altura",
  "Manga": "manga",
  "Numeração": "numeracao",
  "Peito (cm)": "peito",
};
