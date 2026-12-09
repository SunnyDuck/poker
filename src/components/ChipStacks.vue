<script setup lang="ts">
import { computed } from "vue";

import chip25 from "@/assets/poker/chip-25.svg";
import chip50 from "@/assets/poker/chip-50.svg";
import chip100 from "@/assets/poker/chip-100.svg";
import chip500 from "@/assets/poker/chip-500.svg";
import { chipStacks } from "@/domain/chipStacks";

const props = defineProps<{ amount: number; label: string }>();

const chips = computed(() => chipStacks(props.amount));

const images = { 25: chip25, 50: chip50, 100: chip100, 500: chip500 };

const formattedAmount = computed(() =>
  new Intl.NumberFormat("ru-RU").format(props.amount),
);
</script>

<template>
  <span
    v-if="amount > 0"
    class="chip-stacks"
    role="img"
    :aria-label="`${label}: ${formattedAmount}. ${chips.towers.map((tower) => `${tower.count} по ${tower.denomination}`).join(', ')}${chips.remainder ? `, остаток ${chips.remainder}` : ''}`"
    :title="`${label}: ${formattedAmount}`"
  >
    <span
      v-for="(tower, index) in chips.towers"
      :key="`${tower.denomination}-${index}`"
      class="chip-stacks__tower"
    >
      <img
        v-for="chip in tower.visibleCount"
        :key="chip"
        class="chip-stacks__chip"
        :src="images[tower.denomination]"
        alt=""
      />
      <span v-if="tower.count > tower.visibleCount" class="chip-stacks__count"
        >×{{ tower.count }}</span
      >
    </span>
    <span v-if="chips.remainder" class="chip-stacks__remainder"
      >+{{ chips.remainder }}</span
    >
  </span>
</template>

<style scoped>
.chip-stacks {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  filter: drop-shadow(0 3px 2px rgba(0, 0, 0, 0.42));
}
.chip-stacks__tower {
  position: relative;
  display: flex;
  flex: 0 0 21px;
  width: 21px;
  flex-direction: column-reverse;
  align-items: center;
}
.chip-stacks__chip {
  display: block;
  flex: none;
  width: 29px;
  height: auto;
}
.chip-stacks__chip + .chip-stacks__chip {
  margin-bottom: -10px;
}
.chip-stacks__count,
.chip-stacks__remainder {
  color: white;
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  text-shadow: 0 1px 3px #000;
  white-space: nowrap;
}
.chip-stacks__count {
  position: absolute;
  bottom: -11px;
}
.chip-stacks__remainder {
  align-self: center;
  padding: 3px;
  border-radius: 4px;
  background: rgba(15, 25, 32, 0.75);
}
</style>
