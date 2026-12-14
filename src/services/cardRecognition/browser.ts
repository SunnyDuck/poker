import type { CardRank, CardSuit, Glyph, GlyphTemplate } from "./matching";
import {
  extractGlyph,
  GLYPH_HEIGHT,
  GLYPH_WIDTH,
  RANKS,
  SUIT_SYMBOLS,
} from "./matching";

const STORAGE_KEY = "galaxy-poker-camera-templates-v1";
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const getCardRegions = (width: number, height: number, scale = 1) => {
  const size = Math.min(width * 0.16, height * 0.24) * scale;
  const x = (width - size) / 2;
  const y = (height - size * 2.1) / 2;
  return {
    rank: { x, y, width: size, height: size * 1.15 },
    suit: { x, y: y + size * 1.25, width: size, height: size * 0.85 },
  };
};

export const readGlyph = (
  video: HTMLVideoElement,
  region: Region,
  canvas: HTMLCanvasElement,
): Glyph | null => {
  // Cap image processing cost independently of the camera's resolution.
  canvas.width = 128;
  canvas.height = Math.round((128 * region.height) / region.width);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context)
    throw new Error("Браузер не поддерживает обработку изображения Canvas.");
  context.drawImage(
    video,
    region.x,
    region.y,
    region.width,
    region.height,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return extractGlyph(context.getImageData(0, 0, canvas.width, canvas.height));
};

export const drawGlyph = (canvas: HTMLCanvasElement, glyph: Glyph | null) => {
  canvas.width = GLYPH_WIDTH;
  canvas.height = GLYPH_HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.fillStyle = "white";
  context.fillRect(0, 0, GLYPH_WIDTH, GLYPH_HEIGHT);
  if (!glyph) return;
  context.fillStyle = "black";
  glyph.pixels.forEach((value, index) => {
    if (value)
      context.fillRect(
        index % GLYPH_WIDTH,
        Math.floor(index / GLYPH_WIDTH),
        1,
        1,
      );
  });
};

// Initial templates work without downloads. Capture samples from the actual deck
// for fonts/symbols that differ; the matcher itself has no dependency on Canvas.
export const createDefaultTemplates = (): GlyphTemplate[] => {
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 160;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context)
    throw new Error("Браузер не поддерживает обработку изображения Canvas.");
  const templates: GlyphTemplate[] = [];
  const symbols = [
    ...RANKS.map((rank) => [rank, rank] as const),
    ...Object.entries(SUIT_SYMBOLS),
  ];
  for (const [label, symbol] of symbols) {
    for (const family of ["Arial", "Times New Roman", "Georgia", "Verdana"]) {
      for (const weight of ["normal", "bold"]) {
        context.fillStyle = "white";
        context.fillRect(0, 0, 160, 160);
        context.fillStyle = "black";
        context.font = `${weight} 88px '${family}'`;
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.fillText(symbol!, 80, 80);
        const glyph = extractGlyph(context.getImageData(0, 0, 160, 160));
        if (glyph)
          templates.push({ label: label as CardRank | CardSuit, glyph });
      }
    }
  }
  return templates;
};

export const loadCustomTemplates = (): GlyphTemplate[] => {
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "[]",
    );
    if (!Array.isArray(stored) || stored.length > 17) return [];
    return stored.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const { label, aspect, color, pixels } = item;
      if (
        ![...RANKS, ...Object.keys(SUIT_SYMBOLS)].includes(label) ||
        !Number.isFinite(aspect) ||
        aspect < 0.1 ||
        aspect > 4 ||
        !["red", "black", "unknown"].includes(color) ||
        !Array.isArray(pixels) ||
        pixels.length !== GLYPH_WIDTH * GLYPH_HEIGHT ||
        !pixels.every((value) => value === 0 || value === 1) ||
        !pixels.some((value) => value === 1)
      )
        return [];
      return [
        {
          label,
          custom: true,
          glyph: { aspect, color, pixels: Uint8Array.from(pixels) },
        },
      ];
    });
  } catch {
    return [];
  }
};

export const saveCustomTemplates = (templates: GlyphTemplate[]) => {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify(
      templates.map(({ label, glyph }) => ({
        label,
        aspect: glyph.aspect,
        color: glyph.color,
        pixels: Array.from(glyph.pixels),
      })),
    ),
  );
};

export const clearCustomTemplates = () => localStorage.removeItem(STORAGE_KEY);
