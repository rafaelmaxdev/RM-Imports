import { useEffect, useState } from "react";
import type { LojaConfig } from "../types";

export function nextPromotionDeadline(config: LojaConfig, now: number): number | null {
  const dates = [
    config.black_friday,
    config.desconto_global_ends_at,
    ...Object.values(config.promocoes_time ?? {}).map((offer) => offer?.ends_at),
  ];
  let next: number | null = null;
  for (const value of dates) {
    if (!value || value === "manual") continue;
    const deadline = Date.parse(value);
    if (deadline > now && (next === null || deadline < next)) next = deadline;
  }
  return next;
}

// Only invalidate catalog prices at a campaign boundary. Each visible countdown
// owns its one-second clock independently of the product list.
export function usePromotionClock(config: LojaConfig): number {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    let timer: number | undefined;
    function refresh() {
      const current = Date.now();
      setNow(current);
      const next = nextPromotionDeadline(config, current);
      if (next !== null) {
        timer = window.setTimeout(refresh, Math.min(next - current, 2_147_483_647));
      }
    }
    refresh();
    return () => window.clearTimeout(timer);
  }, [config]);

  return now;
}

export default usePromotionClock;
