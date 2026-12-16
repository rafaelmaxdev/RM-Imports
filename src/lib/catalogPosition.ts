type CatalogPosition = { scrollY: number; visibleCount: number };

// Keep separate visits to the same filtered URL independent.
const positions = new Map<string, CatalogPosition>();

export function saveCatalogPosition(key: string, position: CatalogPosition) {
  positions.delete(key);
  positions.set(key, position);
  if (positions.size > 50) positions.delete(positions.keys().next().value!);
}

export function getCatalogPosition(key: string, fromKey?: string) {
  return positions.get(key) ?? (fromKey ? positions.get(fromKey) : undefined);
}
