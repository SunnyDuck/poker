import assert from "node:assert/strict";
import test from "node:test";

import {
  extractGlyph,
  glyphSimilarity,
  recognizeCard,
  StableCardRecognition,
} from "../src/services/cardRecognition/matching.ts";
import type { Glyph, PixelImage } from "../src/services/cardRecognition/matching.ts";

const image = (pattern: string[], { scale = 4, padding = 8, red = false, noise = false } = {}): PixelImage => {
  const width = pattern[0]!.length * scale + padding * 2;
  const height = pattern.length * scale + padding * 2;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const bit = pattern[Math.floor((y - padding) / scale)]?.[Math.floor((x - padding) / scale)];
      if (bit === "1" || (noise && x === 2 && y === 2)) {
        const offset = (y * width + x) * 4;
        data[offset] = red ? 190 : 20;
        data[offset + 1] = 20;
        data[offset + 2] = 20;
      }
    }
  }
  return { width, height, data };
};
const ace = ["00100", "01010", "10001", "11111", "10001", "10001", "10001"];
const king = ["10001", "10010", "10100", "11000", "10100", "10010", "10001"];
const heart = ["01010", "11111", "11111", "11111", "01110", "00100", "00100"];
const diamond = ["00100", "01110", "11111", "11111", "11111", "01110", "00100"];
const glyph = (pattern: string[], options = {}): Glyph => {
  const extracted = extractGlyph(image(pattern, options));
  assert.ok(extracted);
  return extracted;
};
const templates = [
  { label: "A" as const, glyph: glyph(ace) },
  { label: "K" as const, glyph: glyph(king) },
  { label: "hearts" as const, glyph: glyph(heart) },
  { label: "diamonds" as const, glyph: glyph(diamond) },
];

test("rejects blank, dark, clipped and malformed frames", () => {
  assert.equal(extractGlyph(image(Array(7).fill("00000"))), null);
  assert.equal(extractGlyph(image(Array(7).fill("11111"), { padding: 0 })), null);
  assert.equal(extractGlyph(image(ace, { padding: 0 })), null);
  assert.equal(extractGlyph({ width: 10, height: 10, data: new Uint8ClampedArray(4) }), null);
});

test("normalizes glyph scale and position, and discards isolated camera noise", () => {
  const sample = glyph(ace, { scale: 7, padding: 15, noise: true });
  assert.ok(glyphSimilarity(sample, templates[0]!.glyph) > 0.96);
  assert.equal(sample.color, "black");
  assert.equal(glyph(ace, { red: true }).color, "red");
});

test("keeps both disconnected digits of 10", () => {
  const ten = glyph(["01001110", "11001010", "01001010", "01001010", "01001010", "01001010", "11101110"]);
  assert.ok(ten.aspect >= 1);
  assert.ok(ten.pixels.some((pixel, index) => pixel && index % 32 < 14));
  assert.ok(ten.pixels.some((pixel, index) => pixel && index % 32 > 18));
});

test("matches rank and suit despite camera scale/noise, and filters by ink color", () => {
  const result = recognizeCard(glyph(ace, { scale: 5, noise: true, red: true }), glyph(heart, { scale: 6, red: true }), templates);
  assert.equal(result?.rank, "A");
  assert.equal(result?.suit, "hearts");
  assert.ok(result!.similarity > 0.95);
  assert.equal(recognizeCard(glyph(ace), glyph(heart), templates), null);
  assert.equal(recognizeCard(glyph(ace), glyph(heart, { red: true }), templates), null);
});

test("does not report missing, dissimilar or ambiguous symbols as a card", () => {
  assert.equal(recognizeCard(null, glyph(heart, { red: true }), templates), null);
  const unknown = glyph(["10000", "01000", "00100", "00010", "00001", "00001", "00001"], { red: true });
  assert.equal(recognizeCard(unknown, glyph(heart, { red: true }), templates), null);
  const ambiguous = [...templates, { label: "Q" as const, glyph: templates[0]!.glyph }];
  assert.equal(recognizeCard(glyph(ace, { red: true }), glyph(heart, { red: true }), ambiguous), null);
});

test("waits for consistent frames and immediately clears removed or changing cards", () => {
  const stable = new StableCardRecognition();
  const first = { rank: "A" as const, suit: "hearts" as const, similarity: 0.9 };
  const second = { ...first, rank: "K" as const };
  assert.equal(stable.update(first), null);
  assert.equal(stable.update(first), null);
  assert.equal(stable.update(first), first);
  assert.equal(stable.update(second), null);
  assert.equal(stable.update(second), null);
  assert.equal(stable.update(second), second);
  assert.equal(stable.update(null), null);
  assert.equal(stable.update(second), null);
});
