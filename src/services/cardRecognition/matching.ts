// Pure image matching; camera access and template generation live outside this module.
export const RANKS = [
  "A",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "J",
  "Q",
  "K",
] as const;
export const SUITS = ["hearts", "diamonds", "clubs", "spades"] as const;
export type CardRank = (typeof RANKS)[number];
export type CardSuit = (typeof SUITS)[number];
export type InkColor = "red" | "black" | "unknown";
export const SUIT_LABELS: Record<CardSuit, string> = {
  hearts: "Червы",
  diamonds: "Бубны",
  clubs: "Трефы",
  spades: "Пики",
};
export const SUIT_SYMBOLS: Record<CardSuit, string> = {
  hearts: "♥",
  diamonds: "♦",
  clubs: "♣",
  spades: "♠",
};
export const GLYPH_WIDTH = 32;
export const GLYPH_HEIGHT = 40;

export interface PixelImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
export interface Glyph {
  pixels: Uint8Array;
  aspect: number;
  color: InkColor;
}
export interface GlyphTemplate {
  label: CardRank | CardSuit;
  glyph: Glyph;
  custom?: boolean;
}
export interface CardRecognition {
  rank: CardRank;
  suit: CardSuit;
  // Similarity to the templates, not a calibrated probability.
  similarity: number;
}

const otsuThreshold = (histogram: Uint32Array, count: number): number => {
  let total = 0;
  for (let i = 0; i < 256; i++) total += i * histogram[i]!;
  let weight = 0;
  let sum = 0;
  let bestVariance = 0;
  let threshold = 128;
  for (let i = 0; i < 256; i++) {
    weight += histogram[i]!;
    if (!weight) continue;
    if (weight === count) break;
    sum += i * histogram[i]!;
    const difference = sum / weight - (total - sum) / (count - weight);
    const variance = weight * (count - weight) * difference ** 2;
    if (variance > bestVariance) {
      bestVariance = variance;
      threshold = i;
    }
  }
  return Math.max(50, Math.min(210, threshold + 12));
};

// Extract dark or red ink on a light card. Keep disconnected pieces, including "10".
export const extractGlyph = (image: PixelImage): Glyph | null => {
  const { width, height, data } = image;
  if (width < 8 || height < 8 || data.length !== width * height * 4)
    return null;
  const gray = new Uint8Array(width * height);
  const histogram = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) {
    const value = Math.round(
      data[i * 4]! * 0.299 +
        data[i * 4 + 1]! * 0.587 +
        data[i * 4 + 2]! * 0.114,
    );
    gray[i] = value;
    histogram[value] = histogram[value]! + 1;
  }
  const threshold = otsuThreshold(histogram, gray.length);
  const ink = Uint8Array.from(gray, (value) => (value <= threshold ? 1 : 0));
  const visited = new Uint8Array(ink.length);
  const kept: number[] = [];
  const minimumArea = Math.max(3, Math.round(width * height * 0.0015));
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || visited[start]) continue;
    const component = [start];
    visited[start] = 1;
    for (let cursor = 0; cursor < component.length; cursor++) {
      const index = component[cursor]!;
      const x = index % width;
      const y = Math.floor(index / width);
      for (const [dx, dy] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ]) {
        const nx = x + dx!;
        const ny = y + dy!;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const next = ny * width + nx;
        if (ink[next] && !visited[next]) {
          visited[next] = 1;
          component.push(next);
        }
      }
    }
    if (component.length >= minimumArea) kept.push(...component);
  }
  if (
    kept.length < width * height * 0.015 ||
    kept.length > width * height * 0.6
  )
    return null;
  let left = width,
    right = 0,
    top = height,
    bottom = 0,
    red = 0;
  const clean = new Uint8Array(ink.length);
  for (const index of kept) {
    const x = index % width,
      y = Math.floor(index / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
    clean[index] = 1;
    const r = data[index * 4]!,
      g = data[index * 4 + 1]!,
      b = data[index * 4 + 2]!;
    if (r > g * 1.3 && r > b * 1.3 && r - Math.min(g, b) > 30) red++;
  }
  // A symbol clipped by the guide cannot be matched reliably.
  if (left < 1 || top < 1 || right >= width - 1 || bottom >= height - 1)
    return null;
  const glyphWidth = right - left + 1,
    glyphHeight = bottom - top + 1;
  if (glyphWidth < 3 || glyphHeight < 6) return null;
  const scale = Math.min(
    (GLYPH_WIDTH - 4) / glyphWidth,
    (GLYPH_HEIGHT - 4) / glyphHeight,
  );
  const targetWidth = Math.max(1, Math.round(glyphWidth * scale));
  const targetHeight = Math.max(1, Math.round(glyphHeight * scale));
  const offsetX = Math.floor((GLYPH_WIDTH - targetWidth) / 2);
  const offsetY = Math.floor((GLYPH_HEIGHT - targetHeight) / 2);
  const pixels = new Uint8Array(GLYPH_WIDTH * GLYPH_HEIGHT);
  for (let y = 0; y < targetHeight; y++) {
    for (let x = 0; x < targetWidth; x++) {
      const sourceX =
        left +
        Math.min(
          glyphWidth - 1,
          Math.floor(((x + 0.5) * glyphWidth) / targetWidth),
        );
      const sourceY =
        top +
        Math.min(
          glyphHeight - 1,
          Math.floor(((y + 0.5) * glyphHeight) / targetHeight),
        );
      pixels[(y + offsetY) * GLYPH_WIDTH + x + offsetX] =
        clean[sourceY * width + sourceX]!;
    }
  }
  return {
    pixels,
    aspect: glyphWidth / glyphHeight,
    color:
      red / kept.length > 0.6
        ? "red"
        : red / kept.length < 0.15
          ? "black"
          : "unknown",
  };
};

export const glyphSimilarity = (a: Glyph, b: Glyph): number => {
  let best = 0;
  const countA = a.pixels.reduce((sum, value) => sum + value, 0);
  const countB = b.pixels.reduce((sum, value) => sum + value, 0);
  if (!countA || !countB) return 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      let intersection = 0;
      for (let y = 1; y < GLYPH_HEIGHT - 1; y++) {
        for (let x = 1; x < GLYPH_WIDTH - 1; x++) {
          intersection +=
            a.pixels[y * GLYPH_WIDTH + x]! *
            b.pixels[(y + dy) * GLYPH_WIDTH + x + dx]!;
        }
      }
      best = Math.max(best, (2 * intersection) / (countA + countB));
    }
  }
  return best * Math.min(a.aspect / b.aspect, b.aspect / a.aspect) ** 0.15;
};

const matchGlyph = (glyph: Glyph, templates: GlyphTemplate[]) => {
  const scores = new Map<string, number>();
  for (const template of templates) {
    const score = glyphSimilarity(glyph, template.glyph);
    scores.set(
      template.label,
      Math.max(scores.get(template.label) ?? 0, score),
    );
  }
  const sorted = [...scores].sort((a, b) => b[1] - a[1]);
  const best = sorted[0];
  if (!best || best[1] < 0.72 || best[1] - (sorted[1]?.[1] ?? 0) < 0.035)
    return null;
  return { label: best[0], score: best[1] };
};

export const recognizeCard = (
  rankGlyph: Glyph | null,
  suitGlyph: Glyph | null,
  templates: GlyphTemplate[],
): CardRecognition | null => {
  if (
    !rankGlyph ||
    !suitGlyph ||
    suitGlyph.color === "unknown" ||
    rankGlyph.color !== suitGlyph.color
  )
    return null;
  const rank = matchGlyph(
    rankGlyph,
    templates.filter((template) => RANKS.includes(template.label as CardRank)),
  );
  const suit = matchGlyph(
    suitGlyph,
    templates.filter((template) => {
      if (!SUITS.includes(template.label as CardSuit)) return false;
      return suitGlyph.color === "red"
        ? template.label === "hearts" || template.label === "diamonds"
        : template.label === "clubs" || template.label === "spades";
    }),
  );
  if (!rank || !suit) return null;
  return {
    rank: rank.label as CardRank,
    suit: suit.label as CardSuit,
    similarity: Math.min(rank.score, suit.score),
  };
};

// Require three consistent frames; clear immediately on an unknown/new card.
export class StableCardRecognition {
  private key = "";
  private count = 0;
  update(result: CardRecognition | null): CardRecognition | null {
    const key = result ? `${result.rank}:${result.suit}` : "";
    this.count = key && key === this.key ? this.count + 1 : key ? 1 : 0;
    this.key = key;
    return this.count >= 3 ? result : null;
  }
}
