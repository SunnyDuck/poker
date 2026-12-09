<script setup lang="ts">
import type { Achievement } from "@/domain/achievements";

defineProps<{ achievement: Achievement }>();
</script>

<template>
  <span
    class="achievement"
    :class="`achievement--${achievement.tone}`"
    :title="achievement.description"
    :aria-label="`${achievement.label}. ${achievement.description}`"
  >
    <span>{{ achievement.label }}</span>
  </span>
</template>

<style scoped>
.achievement {
  display: inline-flex;
  max-width: 100%;
  align-items: center;
  padding: 3px 6px;
  border-radius: 5px;
  background: #b7e9f4;
  color: #174e5b;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.2;
  vertical-align: middle;
}
.achievement--gold {
  background: #f9dc79;
  color: #634700;
}
.achievement--silver {
  background: #d7e1eb;
  color: #35485c;
}
.achievement--bronze {
  background: #e8bc9b;
  color: #673c25;
}
.achievement--lime {
  background: #d9e995;
  color: #40530c;
}
</style>
