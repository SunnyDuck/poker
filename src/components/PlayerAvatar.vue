<script setup lang="ts">
import { computed, ref } from "vue";

const props = defineProps<{ playerId: string }>();

const avatars = import.meta.glob<string>("../assets/avatars/*.png", {
  eager: true,
  query: "?url",
  import: "default",
});

const avatarUrl = computed(
  () => avatars[`../assets/avatars/${props.playerId}.png`],
);

const failedUrl = ref<string>();
</script>

<template>
  <span class="player-avatar" aria-hidden="true">
    <img
      v-if="avatarUrl && avatarUrl !== failedUrl"
      :src="avatarUrl"
      alt=""
      @error="failedUrl = avatarUrl"
    />
    <svg v-else viewBox="0 0 32 32" fill="currentColor">
      <circle cx="16" cy="11" r="5" />
      <path d="M6 27a10 10 0 0 1 20 0z" />
    </svg>
  </span>
</template>

<style scoped>
.player-avatar {
  display: grid;
  flex: 0 0 32px;
  width: 32px;
  aspect-ratio: 1;
  place-items: center;
  overflow: hidden;
  border: 1px solid #ffc926;
  border-radius: 50%;
  background: #303640;
  color: #d3d8d6;
}

img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

svg {
  width: 75%;
  height: 75%;
}
</style>
