export const chipDenominations = [500, 100, 50, 25] as const;

export type ChipDenomination = (typeof chipDenominations)[number];
export interface ChipTower {
  denomination: ChipDenomination;
  count: number;
  visibleCount: number;
}

const chipsPerTower = 8;
const maxTowersPerDenomination = 4;
const smallChipLimit = 4;

/** Prefer a few small chips, then split larger amounts into compact columns. */
export function chipStacks(amount: number): {
  towers: ChipTower[];
  remainder: number;
} {
  let remaining = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
  const counts = new Map<ChipDenomination, number>();
  const ascending = [...chipDenominations].reverse();
  for (let index = 0; index < ascending.length; index += 1) {
    const denomination = ascending[index]!;
    const available = Math.floor(remaining / denomination);
    const next = ascending[index + 1];
    let count = available;
    if (next) {
      const ratio = next / denomination;
      const required = available % ratio;
      const limit = Math.min(available, smallChipLimit);
      count = required + Math.floor((limit - required) / ratio) * ratio;
    }
    counts.set(denomination, count);
    remaining -= count * denomination;
  }

  const towers: ChipTower[] = [];
  for (const denomination of chipDenominations) {
    const count = counts.get(denomination) ?? 0;
    if (!count) continue;
    const columns = Math.min(
      maxTowersPerDenomination,
      Math.ceil(count / chipsPerTower),
    );
    for (let index = 0; index < columns; index += 1) {
      const towerCount =
        Math.floor(count / columns) + (index < count % columns ? 1 : 0);
      towers.push({
        denomination,
        count: towerCount,
        visibleCount: Math.min(towerCount, chipsPerTower),
      });
    }
  }
  return { towers, remainder: remaining };
}
