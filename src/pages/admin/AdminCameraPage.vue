<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from "vue";

import { useCamera } from "@/composables/useCamera";
import type { Region } from "@/services/cardRecognition/browser";
import {
  clearCustomTemplates,
  createDefaultTemplates,
  drawGlyph,
  getCardRegions,
  loadCustomTemplates,
  readGlyph,
  saveCustomTemplates,
} from "@/services/cardRecognition/browser";
import type {
  CardRank,
  CardRecognition,
  CardSuit,
  Glyph,
  GlyphTemplate,
} from "@/services/cardRecognition/matching";
import {
  RANKS,
  recognizeCard,
  StableCardRecognition,
  SUIT_LABELS,
  SUIT_SYMBOLS,
  SUITS,
} from "@/services/cardRecognition/matching";

const {
  video,
  devices,
  selectedDevice,
  connecting,
  active,
  error,
  width,
  height,
  start,
  stop,
} = useCamera();

const scale = ref(1);
const rankPreview = ref<HTMLCanvasElement | null>(null);
const suitPreview = ref<HTMLCanvasElement | null>(null);
const result = shallowRef<CardRecognition | null>(null);
const processingError = ref("");
const sampleMessage = ref("");
const sampleRank = ref<CardRank>("A");
const sampleSuit = ref<CardSuit>("spades");
const sampleCount = ref(0);
const canCapture = ref(false);

const regions = computed(() =>
  getCardRegions(width.value, height.value, scale.value),
);
const resultLabel = computed(() =>
  result.value
    ? `${result.value.rank} ${SUIT_SYMBOLS[result.value.suit]} · ${SUIT_LABELS[result.value.suit]}`
    : "Карта не определена",
);

let defaultTemplates: GlyphTemplate[] = [];
let customTemplates: GlyphTemplate[] = [];
let templates: GlyphTemplate[] = [];
let rankGlyph: Glyph | null = null;
let suitGlyph: Glyph | null = null;
let stable = new StableCardRecognition();
let timer: ReturnType<typeof setTimeout> | undefined;
let rankCanvas: HTMLCanvasElement;
let suitCanvas: HTMLCanvasElement;

const rebuildTemplates = () => {
  // Saved deck samples replace the defaults for their label.
  const labels = new Set(customTemplates.map((template) => template.label));
  templates = [
    ...defaultTemplates.filter((template) => !labels.has(template.label)),
    ...customTemplates,
  ];
  sampleCount.value = customTemplates.length;
  stable = new StableCardRecognition();
  result.value = null;
};
const overlayStyle = (region: Region) => ({
  left: `${(region.x / width.value) * 100}%`,
  top: `${(region.y / height.value) * 100}%`,
  width: `${(region.width / width.value) * 100}%`,
  height: `${(region.height / height.value) * 100}%`,
});
const resetFrame = () => {
  result.value = null;
  rankGlyph = null;
  suitGlyph = null;
  canCapture.value = false;
  stable = new StableCardRecognition();
  if (rankPreview.value) drawGlyph(rankPreview.value, null);
  if (suitPreview.value) drawGlyph(suitPreview.value, null);
};
const processFrame = () => {
  if (!active.value) return;
  if (video.value && video.value.readyState >= 2 && !document.hidden) {
    try {
      // Mobile cameras may change their frame orientation while streaming.
      if (
        width.value !== video.value.videoWidth ||
        height.value !== video.value.videoHeight
      ) {
        width.value = video.value.videoWidth;
        height.value = video.value.videoHeight;
        resetFrame();
      }
      rankGlyph = readGlyph(video.value, regions.value.rank, rankCanvas);
      suitGlyph = readGlyph(video.value, regions.value.suit, suitCanvas);
      canCapture.value = Boolean(rankGlyph && suitGlyph);
      if (rankPreview.value) drawGlyph(rankPreview.value, rankGlyph);
      if (suitPreview.value) drawGlyph(suitPreview.value, suitGlyph);
      result.value = stable.update(
        recognizeCard(rankGlyph, suitGlyph, templates),
      );
      processingError.value = "";
    } catch {
      resetFrame();
      processingError.value =
        "Не удалось обработать кадр. Переподключите камеру.";
      return;
    }
  } else {
    resetFrame();
  }
  timer = setTimeout(processFrame, 200);
};
const captureSample = () => {
  if (!active.value || !rankGlyph || !suitGlyph) return;
  const expectedColor = ["hearts", "diamonds"].includes(sampleSuit.value)
    ? "red"
    : "black";
  if (rankGlyph.color !== expectedColor || suitGlyph.color !== expectedColor) {
    sampleMessage.value =
      "Цвет символов не совпадает с выбранной мастью. Проверьте рамки и освещение.";
    return;
  }
  const next = [
    ...customTemplates.filter(
      (template) =>
        template.label !== sampleRank.value &&
        template.label !== sampleSuit.value,
    ),
    { label: sampleRank.value, glyph: rankGlyph, custom: true },
    { label: sampleSuit.value, glyph: suitGlyph, custom: true },
  ];
  try {
    saveCustomTemplates(next);
    customTemplates = next;
    rebuildTemplates();
    sampleMessage.value = `Сохранены образцы ${sampleRank.value} и ${SUIT_LABELS[sampleSuit.value].toLowerCase()}.`;
  } catch {
    sampleMessage.value =
      "Не удалось сохранить образцы. Проверьте, разрешено ли браузеру локальное хранение.";
  }
};
const resetSamples = () => {
  try {
    clearCustomTemplates();
    customTemplates = [];
    rebuildTemplates();
    sampleMessage.value = "Образцы удалены. Используются стандартные шаблоны.";
  } catch {
    sampleMessage.value = "Браузер не разрешил удалить сохранённые образцы.";
  }
};

watch(active, (running) => {
  clearTimeout(timer);
  resetFrame();
  processingError.value = "";
  if (running) processFrame();
});
watch(scale, resetFrame);

onMounted(() => {
  rankCanvas = document.createElement("canvas");
  suitCanvas = document.createElement("canvas");
  try {
    defaultTemplates = createDefaultTemplates();
    customTemplates = loadCustomTemplates();
    rebuildTemplates();
  } catch {
    processingError.value =
      "Браузер не поддерживает обработку изображения Canvas.";
  }
});
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <div class="admin__page-head">
    <div>
      <div class="eyebrow">ТЕСТОВЫЙ РЕЖИМ</div>
      <h1>Тест камеры</h1>
      <p class="muted">
        Видео с камеры и распознавание номинала и масти одной карты.
      </p>
    </div>
  </div>

  <section class="panel camera-test">
    <div class="camera-test__controls">
      <label class="camera-test__device">
        Камера
        <select
          v-model="selectedDevice"
          :disabled="connecting"
          @change="active && start()"
        >
          <option value="">Автоматический выбор</option>
          <option
            v-for="(device, index) in devices"
            :key="device.deviceId || index"
            :value="device.deviceId"
          >
            {{ device.label || `Камера ${index + 1}` }}
          </option>
        </select>
      </label>
      <button
        class="button button--dark"
        :disabled="connecting || active"
        @click="start"
      >
        {{ connecting ? "Подключение…" : "Подключить камеру" }}
      </button>
      <button
        class="button button--outline"
        :disabled="!active && !connecting"
        @click="stop"
      >
        Отключить
      </button>
    </div>
    <p v-if="error" class="camera-test__error" role="alert">{{ error }}</p>
    <p v-if="processingError" class="camera-test__error" role="alert">
      {{ processingError }}
    </p>

    <div
      class="camera-test__video"
      :style="{ aspectRatio: `${width} / ${height}` }"
    >
      <video
        ref="video"
        :style="{ visibility: active ? 'visible' : 'hidden' }"
        autoplay
        muted
        playsinline
        aria-label="Видео с камеры"
      />
      <div v-if="!active" class="camera-test__placeholder">
        {{
          connecting
            ? "Ожидаем доступ к камере…"
            : "Подключите камеру для начала теста"
        }}
      </div>
      <template v-else>
        <div class="camera-test__guide" :style="overlayStyle(regions.rank)">
          <span>Номинал</span>
        </div>
        <div class="camera-test__guide" :style="overlayStyle(regions.suit)">
          <span>Масть</span>
        </div>
      </template>
    </div>
    <p class="camera-test__instructions">
      Наведите камеру на светлую карту. Поместите номинал из её верхнего левого
      уголка в верхнюю рамку, а масть под ним — в нижнюю. Держите карту прямо,
      без бликов: символы должны целиком помещаться в рамки, без соседних
      рисунков.
    </p>
    <label class="camera-test__scale">
      Размер рамок: {{ Math.round(scale * 100) }}%
      <input
        v-model.number="scale"
        type="range"
        min="0.6"
        max="1.5"
        step="0.05"
      />
    </label>

    <div class="camera-test__reading">
      <div class="camera-test__result" aria-live="polite" aria-atomic="true">
        <span class="muted">Результат</span>
        <strong
          :class="{
            'camera-test__red':
              result && ['hearts', 'diamonds'].includes(result.suit),
          }"
          >{{ resultLabel }}</strong
        >
        <span v-if="result"
          >Сходство с шаблоном: {{ Math.round(result.similarity * 100) }}%</span
        >
        <span v-else class="muted">{{
          active
            ? "Нужны три последовательных совпадения. Поправьте карту или сохраните образец колоды."
            : "Камера отключена"
        }}</span>
      </div>
      <div class="camera-test__previews">
        <figure>
          <canvas
            ref="rankPreview"
            width="32"
            height="40"
            aria-label="Выделенный номинал"
          />
          <figcaption>Номинал</figcaption>
        </figure>
        <figure>
          <canvas
            ref="suitPreview"
            width="32"
            height="40"
            aria-label="Выделенная масть"
          />
          <figcaption>Масть</figcaption>
        </figure>
      </div>
    </div>
  </section>

  <details class="panel camera-test__samples">
    <summary>Образцы своей колоды · {{ sampleCount }} / 17 символов</summary>
    <p>
      Если стандартные шаблоны ошибаются, совместите символы с рамками, выберите
      настоящую карту и сохраните образец. Достаточно по одному образцу каждого
      номинала и каждой масти; все 52 карты снимать не нужно. Повторное
      сохранение заменяет образец символа.
    </p>
    <div class="camera-test__controls">
      <label
        >Номинал<select v-model="sampleRank">
          <option v-for="rank in RANKS" :key="rank" :value="rank">
            {{ rank }}
          </option>
        </select></label
      >
      <label
        >Масть<select v-model="sampleSuit">
          <option v-for="suit in SUITS" :key="suit" :value="suit">
            {{ SUIT_SYMBOLS[suit] }} {{ SUIT_LABELS[suit] }}
          </option>
        </select></label
      >
      <button
        class="button button--dark"
        :disabled="!active || !canCapture"
        @click="captureSample"
      >
        Сохранить образец из кадра
      </button>
      <button
        class="button button--outline"
        :disabled="!sampleCount"
        @click="resetSamples"
      >
        Сбросить образцы
      </button>
    </div>
    <p role="status">{{ sampleMessage }}</p>
    <p class="muted">
      Образцы сохраняются только в этом браузере, отдельно от данных турниров.
    </p>
  </details>
  <p class="muted camera-test__footnote">
    Алгоритм: выделение символов и сравнение с шаблонами. Видео обрабатывается
    на устройстве и не отправляется на сервер. Для доступа к камере нужен HTTPS
    или localhost.
  </p>
</template>

<style scoped>
.camera-test {
  display: grid;
  gap: 16px;
}
.camera-test__controls {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 12px;
}
.camera-test__controls label {
  display: grid;
  gap: 6px;
  font-size: 13px;
}
.camera-test__device {
  flex: 1 1 220px;
  min-width: 0;
}
.camera-test__controls select {
  min-height: 40px;
  width: 100%;
  max-width: 100%;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--surface-default);
  color: var(--text-primary);
}
.camera-test__video {
  position: relative;
  overflow: hidden;
  background: #101417;
  border-radius: 8px;
}
.camera-test__video video {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.camera-test__placeholder {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 20px;
  color: #e7e9eb;
  text-align: center;
}
.camera-test__guide {
  position: absolute;
  border: 2px solid #68ffac;
  pointer-events: none;
}
.camera-test__guide span {
  position: absolute;
  left: calc(100% + 8px);
  top: 0;
  padding: 2px 5px;
  background: #101417cc;
  color: white;
  font-size: 12px;
  white-space: nowrap;
}
.camera-test__instructions,
.camera-test__samples p,
.camera-test__footnote {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
}
.camera-test__scale {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  font-size: 13px;
}
.camera-test__scale input {
  flex: 1;
  min-width: 100px;
  max-width: 300px;
}
.camera-test__reading {
  display: flex;
  flex-wrap: wrap;
  gap: 20px;
  justify-content: space-between;
  align-items: center;
  border-top: 1px solid var(--line);
  padding-top: 16px;
}
.camera-test__result {
  display: grid;
  gap: 6px;
  flex: 1 1 220px;
  font-size: 13px;
}
.camera-test__result strong {
  font-size: 24px;
}
.camera-test__result .camera-test__red {
  color: #dc5656;
}
.camera-test__previews {
  display: flex;
  gap: 12px;
}
.camera-test__previews figure {
  margin: 0;
  text-align: center;
  font-size: 11px;
}
.camera-test__previews canvas {
  display: block;
  width: 48px;
  height: 60px;
  background: white;
  border: 1px solid var(--line);
  image-rendering: pixelated;
  margin-bottom: 5px;
}
.camera-test__error {
  color: #dc5656;
  margin: 0;
  font-size: 13px;
}
.camera-test__samples {
  margin-top: 16px;
}
.camera-test__samples summary {
  cursor: pointer;
  font-weight: 600;
}
.camera-test__samples p,
.camera-test__samples .camera-test__controls {
  margin-top: 14px;
}
.camera-test__footnote {
  margin-top: 16px;
}
</style>
