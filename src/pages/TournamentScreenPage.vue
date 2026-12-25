<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";

import { useRoute } from "vue-router";

import AchievementBadge from "@/components/AchievementBadge.vue";
import ChipStacks from "@/components/ChipStacks.vue";
import KitIcon from "@/components/KitIcon.vue";
import PlayerAvatar from "@/components/PlayerAvatar.vue";
import { calculateAchievements } from "@/domain/achievements";
import {
  handPot,
  handStreets,
  isPlayerAllIn,
  playerStreetContribution,
  projectedStack,
  rolesForHand,
} from "@/domain/game";
import { formatKrasnoyarskDateTime, formatTournamentDate } from "@/domain/time";
import { usePokerStore } from "@/stores/poker";
const pokerStore = usePokerStore();

const route = useRoute();

const achievements = computed(() => calculateAchievements(pokerStore.state));

const tournament = computed(() =>
  pokerStore.findTournament(String(route.params.id)),
);

const now = ref(Date.now());
const compactTable = ref(false);

let interval: number | undefined;

const updateCompactTable = () => {
  compactTable.value = window.innerWidth <= 680;
};

onMounted(() => {
  updateCompactTable();
  window.addEventListener("resize", updateCompactTable);
  interval = window.setInterval(() => {
    now.value = Date.now();
  }, 200);
});
onUnmounted(() => {
  if (interval) window.clearInterval(interval);
  window.removeEventListener("resize", updateCompactTable);
});

const currentLevel = computed(
  () => tournament.value?.levels[tournament.value.currentLevel],
);
const nextLevel = computed(
  () => tournament.value?.levels[tournament.value.currentLevel + 1],
);
const remainingSeconds = computed(() => {
  return tournament.value
    ? pokerStore.currentSeconds(tournament.value, now.value)
    : 0;
});
const countdown = computed(() => {
  const seconds = remainingSeconds.value;
  const minutesPart = Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0");
  const secondsPart = (seconds % 60).toString().padStart(2, "0");
  return `${minutesPart}:${secondsPart}`;
});
const expired = computed(
  () =>
    tournament.value?.status === "live" &&
    tournament.value.gameInitialized &&
    remainingSeconds.value === 0,
);

const numberFormat = new Intl.NumberFormat("ru-RU");

const currentHand = computed(() =>
  tournament.value ? pokerStore.getCurrentHand(tournament.value) : undefined,
);
const lastHand = computed(() => tournament.value?.hands.at(-1));
const initialRoles = computed(() => {
  const currentTournament = tournament.value;
  if (!currentTournament?.initialDealerId) return null;
  const activeIds = currentTournament.participantIds.filter(
    (id) => currentTournament.places[id] == null,
  );
  return rolesForHand(
    currentTournament.participantIds,
    activeIds,
    currentTournament.initialDealerId,
    false,
  );
});
const displayedRoles = computed(
  () => currentHand.value?.roles ?? lastHand.value?.roles ?? initialRoles.value,
);
const handStreetLabel = computed(
  () =>
    handStreets.find((street) => street.id === currentHand.value?.street)
      ?.label ?? "",
);
const handPotValue = computed(() =>
  currentHand.value ? handPot(currentHand.value) : 0,
);
const gameRoster = computed(() => {
  const currentTournament = tournament.value;
  if (!currentTournament) return [];

  const activeIds = currentTournament.participantIds.filter(
    (id) =>
      currentTournament.places[id] == null ||
      (currentTournament.status === "finished" &&
        currentTournament.places[id] === 1),
  );
  const count = activeIds.length;
  return activeIds.map((id, index) => {
    const player = currentHand.value?.players[id];
    const angle = (360 / Math.max(count, 1)) * index - 90;
    const radians = (angle * Math.PI) / 180;
    const roles = [
      displayedRoles.value?.dealer === id ? "Дилер" : "",
      displayedRoles.value?.smallBlind === id ? "МБ" : "",
      displayedRoles.value?.bigBlind === id ? "ББ" : "",
    ].filter(Boolean);
    const stack = currentHand.value
      ? projectedStack(currentTournament, currentHand.value, id)
      : (currentTournament.stacks[id] ?? 0);
    const lastAction =
      currentHand.value && player
        ? [...(player.actions[currentHand.value.street] ?? [])]
            .reverse()
            .find((action) => action != null)
        : null;
    const actionLabels = {
      check: "Чек",
      call: "Колл",
      bet: "Бет",
      raise: "Рейз",
      "all-in": "Олл-ин",
      "small-blind": "МБ",
      "big-blind": "ББ",
    } as const;
    const actionLabel = player?.folded
      ? "Фолд"
      : currentHand.value &&
          isPlayerAllIn(currentTournament, currentHand.value, id)
        ? "Олл-ин"
        : lastAction
          ? actionLabels[lastAction]
          : "Ставка";
    const stackStatus =
      currentTournament.places[id] === 1
        ? "Победитель"
        : currentTournament.places[id] != null
          ? `Место ${currentTournament.places[id]}`
          : currentTournament.gameInitialized
            ? ""
            : "Ожидает старта";
    const diagonal =
      Math.abs(Math.cos(radians)) > 0.5 && Math.abs(Math.sin(radians)) > 0.5;
    const chipXRadius = compactTable.value
      ? 30
      : !compactTable.value && diagonal && Math.sin(radians) < 0
        ? 26
        : 32;
    const chipYRadius = compactTable.value
      ? 36
      : diagonal && Math.sin(radians) < 0
        ? 20
        : diagonal && Math.sin(radians) > 0
          ? 27
          : 29;

    return {
      id,
      name:
        pokerStore.state.players.find((person) => person.id === id)?.name ??
        "Участник",
      stack,
      stackStatus,
      actionLabel,
      chipPosition: {
        left: `${50 + Math.cos(radians) * chipXRadius}%`,
        top: `${50 + Math.sin(radians) * chipYRadius}%`,
      },
      place: currentTournament.places[id],
      bet:
        player && currentHand.value
          ? playerStreetContribution(player, currentHand.value.street)
          : 0,
      roles,
      folded: player?.folded ?? false,
      allIn: currentHand.value
        ? isPlayerAllIn(currentTournament, currentHand.value, id)
        : false,
      position: {
        left: `clamp(calc(var(--seat-width) / 2 + 6px), ${50 + Math.cos(radians) * (compactTable.value && count >= 9 ? 46 : count >= 9 ? 39 : 43)}%, calc(100% - var(--seat-width) / 2 - 6px))`,
        top: `${50 + Math.sin(radians) * (count >= 9 ? 36 : 41)}%`,
      },
    };
  });
});
const tableSectors = computed(() => {
  const count = gameRoster.value.length;
  if (count < 2) return [];
  return Array.from({ length: count }, (_, index) => {
    const step = 360 / count;
    const boundaryAngle = ((step * (index + 0.5) - 90) * Math.PI) / 180;
    const labelAngle = ((step * index - 90) * Math.PI) / 180;
    return {
      x: 50 + Math.cos(boundaryAngle) * 47,
      y: 50 + Math.sin(boundaryAngle) * 47,
      labelX: 50 + Math.cos(labelAngle + (step * 0.4 * Math.PI) / 180) * 35,
      labelY: 50 + Math.sin(labelAngle + (step * 0.4 * Math.PI) / 180) * 35,
      number: index + 1,
    };
  });
});
const activePlayers = computed(
  () =>
    gameRoster.value.filter((player) =>
      tournament.value?.status === "finished"
        ? player.place === 1
        : player.place == null,
    ).length,
);
const statusLabel = computed(() => {
  if (tournament.value?.status === "live") return "Идёт сейчас";
  if (tournament.value?.status === "finished") return "Завершён";
  return "Скоро начало";
});
const tournamentDate = computed(() =>
  tournament.value
    ? formatTournamentDate(tournament.value.date, false, true)
    : "",
);
</script>

<template>
  <main v-if="tournament" class="screen screen__page">
    <header class="screen__top">
      <RouterLink class="screen__brand" to="/"
        ><KitIcon name="rocket" :size="22" />Galaxy Poker</RouterLink
      >
      <span class="screen__season">СЕЗОН 1</span>
    </header>

    <div class="screen__dashboard">
      <section
        class="screen__table-panel"
        aria-label="Состав игроков за покерным столом"
      >
        <div class="screen__table-heading">
          <div>
            <div class="eyebrow">{{ tournament.title.toUpperCase() }}</div>
            <h1>
              {{
                currentHand
                  ? `Раздача № ${currentHand.number}`
                  : "Игроки за столом"
              }}
            </h1>
          </div>
          <div v-if="currentHand" class="screen__pot">
            <span>БАНК</span>
            <strong>{{ numberFormat.format(handPotValue) }}</strong>
          </div>
        </div>

        <div
          class="screen__table"
          :class="{ 'screen__table--empty': !gameRoster.length }"
        >
          <div class="screen__table-felt" aria-hidden="true">
            <svg
              class="screen__sector-lines"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              <line
                v-for="(sector, index) in tableSectors"
                :key="index"
                x1="50"
                y1="50"
                :x2="sector.x"
                :y2="sector.y"
              />
              <g
                v-for="sector in tableSectors"
                :key="`number-${sector.number}`"
                class="screen__sector-number"
              >
                <circle :cx="sector.labelX" :cy="sector.labelY" r="3.8" />
                <text :x="sector.labelX" :y="sector.labelY">
                  {{ sector.number }}
                </text>
              </g>
            </svg>
            <div v-if="handPotValue > 0" class="screen__pot-chips">
              <div :key="handPotValue" class="screen__pot-chip-pile">
                <ChipStacks :amount="handPotValue" label="Банк" />
              </div>
            </div>
            <span v-else class="screen__felt-mark">♠</span>
            <span class="screen__felt-caption">{{
              currentHand ? handStreetLabel : "МЕСТА ЗА СТОЛОМ"
            }}</span>
            <TransitionGroup
              name="chip-exit"
              tag="div"
              class="screen__chip-layer"
            >
              <span
                v-for="player in gameRoster"
                :key="`chips-${player.id}`"
                class="screen__chip-pile"
                :style="player.chipPosition"
              >
                <ChipStacks
                  :amount="player.stack"
                  :label="`Стек ${player.name}`"
                />
              </span>
            </TransitionGroup>
          </div>
          <TransitionGroup
            name="seat-exit"
            tag="div"
            class="screen__seat-layer"
          >
            <article
              v-for="player in gameRoster"
              :key="player.id"
              class="screen__seat"
              :class="{
                'screen__seat--folded': player.folded,
                'screen__seat--all-in': player.allIn,
                'screen__seat--dense': gameRoster.length >= 9,
              }"
              :style="[
                player.position,
                {
                  '--seat-growth': `${Math.max(0, 9 - gameRoster.length) * 10}px`,
                },
              ]"
            >
              <div class="screen__seat-header">
                <PlayerAvatar
                  class="screen__seat-avatar"
                  :player-id="player.id"
                />
                <div class="screen__seat-identity">
                  <strong class="screen__seat-name" :title="player.name">{{
                    player.name
                  }}</strong>
                  <AchievementBadge
                    v-if="achievements.get(player.id)"
                    class="screen__achievement"
                    :achievement="achievements.get(player.id)!"
                  />
                </div>
                <div
                  v-if="player.roles.length"
                  class="screen__seat-roles"
                  :aria-label="player.roles.join(', ')"
                >
                  <span
                    v-for="role in player.roles"
                    :key="role"
                    :class="
                      role === 'Дилер'
                        ? 'screen__seat-role--dealer'
                        : 'screen__seat-role--blind'
                    "
                    :title="role"
                    >{{ role === "Дилер" ? "D" : role }}</span
                  >
                </div>
              </div>
              <div v-if="player.stackStatus" class="screen__seat-status">
                {{ player.stackStatus }}
              </div>
              <div
                v-if="tournament.gameInitialized"
                class="screen__seat-values"
              >
                <div class="screen__seat-value screen__seat-value--stack">
                  <span class="screen__seat-value-label">Фишки</span>
                  <b
                    :style="{
                      '--number-length': numberFormat.format(player.stack)
                        .length,
                    }"
                    >{{ numberFormat.format(player.stack) }}</b
                  >
                </div>
                <div
                  class="screen__seat-value screen__seat-value--bet"
                  :class="{
                    'screen__seat-value--all-in': player.allIn,
                    'screen__seat-value--folded': player.folded,
                  }"
                >
                  <span
                    class="screen__seat-value-label"
                    title="Последнее действие; число — общая ставка на текущей улице"
                    >{{ player.actionLabel }}</span
                  >
                  <b
                    :style="{
                      '--number-length': numberFormat.format(player.bet).length,
                    }"
                    >{{ numberFormat.format(player.bet) }}</b
                  >
                </div>
              </div>
            </article>
          </TransitionGroup>
          <div v-if="!gameRoster.length" class="screen__empty">
            Состав турнира ещё не добавлен
          </div>
        </div>

        <div class="screen__table-legend">
          <span><b>Дилер</b> — кнопка дилера</span>
          <span><b>МБ</b> — малый блайнд</span>
          <span><b>ББ</b> — большой блайнд</span>
          <span class="screen__legend-bet"
            >Действие · сумма на текущей улице</span
          >
        </div>
      </section>

      <aside
        class="screen__info-panel"
        aria-label="Уровень блайндов и время турнира"
      >
        <div class="screen__info-content">
          <div class="screen__info-heading">
            <div class="eyebrow">{{ tournament.title.toUpperCase() }}</div>
            <span
              class="screen__status"
              :class="`status--${tournament.status}`"
              >{{ statusLabel }}</span
            >
          </div>

          <div class="screen__level-title">
            <span>{{
              currentLevel?.break ? "ПЕРЕРЫВ" : "ТЕКУЩИЙ УРОВЕНЬ"
            }}</span>
            <strong v-if="!currentLevel?.break">{{
              tournament.currentLevel + 1
            }}</strong>
          </div>

          <div
            class="screen__clock-card"
            :class="{ 'screen__clock-card--expired': expired }"
          >
            <div class="screen__clock-label">
              {{
                tournament.status === "finished"
                  ? "ТУРНИР ЗАВЕРШЁН"
                  : expired
                    ? "ВРЕМЯ УРОВНЯ ИСТЕКЛО"
                    : tournament.timerStartedAt === null
                      ? "ТАЙМЕР НА ПАУЗЕ"
                      : "ДО ОКОНЧАНИЯ УРОВНЯ"
              }}
            </div>
            <div class="screen__timer">{{ countdown }}</div>
            <p v-if="expired" class="screen__expired-hint" role="status">
              {{
                nextLevel
                  ? "Смена уровня — вручную"
                  : "Последний уровень · завершение вручную"
              }}
            </p>
          </div>
          <div v-if="!currentLevel?.break" class="screen__blinds">
            <div>
              <span>МАЛЫЙ БЛАЙНД</span
              ><strong>{{
                numberFormat.format(currentLevel?.small ?? 0)
              }}</strong>
            </div>
            <i aria-hidden="true"></i>
            <div>
              <span>БОЛЬШОЙ БЛАЙНД</span
              ><strong>{{
                numberFormat.format(currentLevel?.big ?? 0)
              }}</strong>
            </div>
          </div>

          <div class="screen__next-level">
            <span>
              {{ nextLevel?.break ? "ДАЛЕЕ · ПЕРЕРЫВ" : "СЛЕДУЮЩИЙ УРОВЕНЬ" }}
              <small v-if="currentLevel?.minutes">
                · {{ currentLevel.minutes }} мин.
              </small>
            </span>
            <strong v-if="nextLevel && !nextLevel.break"
              >{{ numberFormat.format(nextLevel.small) }} /
              {{ numberFormat.format(nextLevel.big) }}</strong
            >
            <strong v-else-if="!nextLevel">Последний уровень</strong>
          </div>

          <div class="screen__game-details">
            <div class="screen__detail-hand">
              <span>{{
                currentHand
                  ? `РАЗДАЧА № ${currentHand.number}`
                  : lastHand
                    ? `ПОСЛЕДНЯЯ РАЗДАЧА № ${lastHand.number}`
                    : "РАЗДАЧИ"
              }}</span>
              <strong>{{
                currentHand
                  ? handStreetLabel
                  : lastHand
                    ? "Завершена"
                    : "Ещё не начаты"
              }}</strong>
            </div>
            <div class="screen__detail-pot">
              <span>Банк</span
              ><strong>{{ numberFormat.format(handPotValue) }}</strong>
            </div>
          </div>

          <div class="screen__tournament-details">
            <div>
              <span>{{
                tournament.status === "finished"
                  ? "Победителей"
                  : tournament.gameInitialized
                    ? "В игре"
                    : "Участников"
              }}</span><strong
                >{{ activePlayers }} / {{ gameRoster.length }}</strong
              >
            </div>
            <div>
              <span>Взнос</span
              ><strong>{{ numberFormat.format(tournament.buyIn) }} ₽</strong>
            </div>
            <div>
              <span>Стартовый стек</span
              ><strong>{{
                numberFormat.format(tournament.startingStack)
              }}</strong>
            </div>
          </div>

          <footer class="screen__footer">
            <span>{{
              tournament.startedAt == null
                ? `Плановый старт ${tournament.startTime}`
                : `Старт ${formatKrasnoyarskDateTime(tournament.startedAt)} · Красноярск`
            }}</span>
            <span>{{ tournamentDate }} · Красноярск</span>
          </footer>
        </div>
        <div class="screen__video-panel" aria-hidden="true">
          <div class="screen__video-window"></div>
        </div>
      </aside>
    </div>
  </main>
  <main v-else class="empty-state screen__missing">
    <strong>Турнир не найден</strong
    ><RouterLink to="/" class="text-link">На главную</RouterLink>
  </main>
</template>

<style scoped>
.screen__clock-card--expired {
  border-color: var(--orange-500);
  background: rgba(255, 125, 38, 0.14);
}
.screen__expired-hint {
  font-size: 12px;
  color: var(--yellow-500);
  margin: 5px 0 0;
}
.screen__page {
  width: 100%;
  height: 100vh;
  height: 100svh;
  min-height: 0;
  overflow: hidden;
  padding: clamp(12px, 2.3vh, 24px) clamp(14px, 2.7vw, 42px);
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  gap: clamp(10px, 1.8vh, 18px);
  color: #fff;
  background:
    radial-gradient(
      ellipse at 13% 8%,
      rgba(88, 186, 86, 0.16),
      transparent 35%
    ),
    radial-gradient(
      ellipse at 92% 95%,
      rgba(255, 201, 38, 0.08),
      transparent 32%
    ),
    #1f232e;
}

.screen__top,
.screen__footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 14px;
  color: rgba(255, 255, 255, 0.72);
}

.screen__top {
  min-height: 28px;
  font-size: 13px;
  letter-spacing: 0.09em;
}

.screen__brand {
  color: white;
  font-size: 19px;
  letter-spacing: -0.03em;
}

.screen__season {
  color: #ddee73;
}

.screen__dashboard {
  display: grid;
  grid-template-columns: minmax(0, 1.65fr) minmax(300px, 0.78fr);
  gap: clamp(12px, 2vw, 28px);
  min-height: 0;
}

.screen__table-panel,
.screen__info-content,
.screen__video-panel {
  min-width: 0;
  min-height: 0;
  border: 1px solid rgba(221, 238, 115, 0.2);
  border-radius: 18px;
  background: linear-gradient(
    145deg,
    rgba(65, 72, 89, 0.92),
    rgba(37, 42, 55, 0.96)
  );
  box-shadow: 0 14px 38px rgba(0, 0, 0, 0.2);
}

.screen__table-panel {
  display: flex;
  flex-direction: column;
  padding: clamp(16px, 2vw, 30px);
}

.screen__table-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.screen__table-heading .eyebrow,
.screen__info-heading .eyebrow {
  color: #ddee73;
  font-size: 12px;
}

.screen__table-heading h1 {
  margin: 5px 0 0;
  color: #fff;
  font:
    700 clamp(24px, 2.3vw, 36px)/1.1 "Playfair Display",
    Georgia,
    serif;
}

.screen__pot {
  display: grid;
  gap: 2px;
  text-align: right;
}

.screen__pot span,
.screen__level-title span,
.screen__blinds span,
.screen__next-level > span,
.screen__detail-hand > span {
  color: #aebeb4;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.12em;
}

.screen__pot strong {
  color: #ffc926;
  font-size: clamp(24px, 2.8vw, 38px);
  font-variant-numeric: tabular-nums;
}

.screen__table {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  margin: 8px 0 4px;
}

.screen__table-felt {
  overflow: hidden;
  position: absolute;
  z-index: 0;
  inset: 17% 14%;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 8px;
  border: 3px solid #ffc926;
  border-radius: 50%;
  background:
    radial-gradient(circle, rgba(255, 255, 255, 0.07) 0 1px, transparent 1.5px)
      0 0 / 20px 20px,
    radial-gradient(ellipse at 50% 42%, #2f9d62 0%, #187349 48%, #0c583d 100%);
  box-shadow:
    inset 0 0 0 8px rgba(221, 238, 115, 0.12),
    inset 0 0 45px rgba(0, 0, 0, 0.24),
    0 12px 32px rgba(0, 0, 0, 0.28);
}

.screen__chip-layer,
.screen__seat-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.screen__chip-layer {
  z-index: 1;
}

.screen__seat-layer {
  z-index: 2;
}

.screen__sector-lines {
  position: absolute;
  z-index: 0;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.screen__sector-lines line {
  stroke: rgba(255, 255, 255, 0.24);
  stroke-width: 0.32;
  vector-effect: non-scaling-stroke;
}

.screen__sector-number circle {
  fill: #0c583d;
  stroke: #ffc926;
  stroke-width: 0.55;
  vector-effect: non-scaling-stroke;
}

.screen__sector-number text {
  fill: #fff;
  stroke: #0c583d;
  stroke-width: 0.8px;
  paint-order: stroke;
  font-size: 4.5px;
  font-weight: 800;
  text-anchor: middle;
  dominant-baseline: central;
}

.screen__felt-mark {
  position: relative;
  z-index: 1;
  top: -18px;
  color: rgba(255, 201, 38, 0.34);
  font-size: clamp(44px, 6vw, 74px);
  line-height: 0.9;
}

.screen__pot-chips {
  position: relative;
  z-index: 1;
  top: -18px;
  display: grid;
  min-height: clamp(40px, 5vw, 66px);
  place-items: end center;
  filter: drop-shadow(0 3px 2px rgba(0, 0, 0, 0.42));
}

.screen__pot-chip-pile {
  display: flex;
  align-items: flex-end;
  gap: 3px;
  animation: pot-chips-arrive 360ms ease-out;
}

@keyframes pot-chips-arrive {
  from {
    opacity: 0.4;
    transform: translateY(-10px) scale(0.8);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.screen__felt-caption {
  position: relative;
  z-index: 1;
  top: -18px;
  color: rgba(255, 255, 255, 0.72);
  font-size: clamp(12px, 1.15vw, 16px);
  font-weight: 700;
  letter-spacing: 0.16em;
  text-align: center;
}

.screen__seat {
  position: absolute;
  --seat-width: min(
    240px,
    calc(clamp(118px, 14vw, 180px) + var(--seat-growth))
  );
  width: var(--seat-width);
  min-height: 0;
  padding: 9px 10px 8px;
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 5px;
  transform: translate(-50%, -50%);
  transition:
    left 620ms cubic-bezier(0.22, 1, 0.36, 1),
    top 620ms cubic-bezier(0.22, 1, 0.36, 1),
    width 620ms cubic-bezier(0.22, 1, 0.36, 1);
  border: 1px solid rgba(255, 201, 38, 0.68);
  border-radius: 11px;
  background: linear-gradient(
    145deg,
    rgba(31, 35, 46, 0.98),
    rgba(25, 28, 36, 0.98)
  );
  box-shadow:
    0 8px 20px rgba(0, 0, 0, 0.44),
    inset 0 1px 0 rgba(255, 255, 255, 0.12);
  text-align: center;
}

.seat-exit-leave-active {
  animation: seat-exit 560ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
  pointer-events: none;
}

.chip-exit-leave-active {
  animation: chips-exit 480ms ease-in forwards;
  pointer-events: none;
}

@keyframes seat-exit {
  0% {
    opacity: 1;
    filter: blur(0) brightness(1);
    transform: translate(-50%, -50%) scale(1) rotate(0);
  }
  55% {
    opacity: 0.88;
    filter: blur(1px) brightness(1.25);
    transform: translate(-50%, -55%) scale(0.88) rotate(-3deg);
  }
  100% {
    opacity: 0;
    filter: blur(8px) brightness(1.8);
    transform: translate(-50%, -78%) scale(0.5) rotate(8deg);
  }
}

@keyframes chips-exit {
  to {
    opacity: 0;
    filter: blur(4px);
    transform: translate(-50%, -65%) scale(0.45) rotate(18deg);
  }
}

.screen__seat--eliminated {
  opacity: 0.48;
  filter: grayscale(0.65);
}

.screen__seat--folded {
  border-color: rgba(174, 190, 180, 0.35);
  opacity: 0.72;
}

.screen__seat--all-in {
  border-color: #ff7866;
  box-shadow:
    0 0 0 2px rgba(255, 120, 102, 0.22),
    0 5px 14px rgba(0, 0, 0, 0.25);
}

.screen__seat-header {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex-wrap: wrap;
  text-align: left;
}

.screen__seat-avatar {
  flex: 0 0 clamp(32px, 3.6vw, 48px);
  width: clamp(32px, 3.6vw, 48px);
}

.screen__seat-identity {
  display: grid;
  flex: 1 1 35px;
  min-width: 0;
  justify-items: start;
  gap: 3px;
}

.screen__seat-name {
  max-width: 100%;
  overflow: hidden;
  color: #fff;
  font-size: clamp(14px, 1.3vw, 20px);
  font-weight: 700;
  line-height: 1.1;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.screen__achievement {
  font-size: clamp(8px, 0.7vw, 10px);
  padding: 2px 4px;
}

.screen__seat-roles {
  position: absolute;
  top: 5px;
  right: 5px;
  display: flex;
  flex: 0 0 auto;
  justify-content: flex-end;
  gap: 3px;
  margin-left: auto;
}

.screen__seat-roles span {
  display: grid;
  min-width: 20px;
  min-height: 20px;
  padding: 2px 4px;
  place-items: center;
  border-radius: 50%;
  background: #ddee73;
  color: #191c24;
  font-size: 10px;
  font-weight: 800;
  line-height: 1;
}

.screen__seat-roles .screen__seat-role--dealer {
  background: var(--yellow-500);
}
.screen__seat-roles .screen__seat-role--blind {
  background: var(--lime-500);
}

.screen__seat-status {
  color: #ddee73;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.15;
}

.screen__seat-values {
  display: flex;
  width: 100%;
  padding-top: 5px;
  border-top: 1px solid rgba(255, 255, 255, 0.12);
  font-variant-numeric: tabular-nums;
}

.screen__seat-value {
  display: flex;
  flex: 1 1 0;
  min-width: 0;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  color: #fff;
}

.screen__seat-value + .screen__seat-value {
  border-left: 1px solid rgba(255, 255, 255, 0.16);
}

.screen__seat-value-label {
  color: #c4d0c8;
  font-size: clamp(8px, 0.7vw, 10px);
  font-weight: 700;
  line-height: 1;
  text-transform: uppercase;
}

.screen__seat-value b {
  max-width: 100%;
  font-size: min(23px, 18cqi, calc(90cqi / max(var(--number-length), 3)));
  line-height: 1.1;
  white-space: nowrap;
}

.screen__seat-value--stack {
  color: #ffc926;
}

.screen__seat-value--all-in,
.screen__seat-value--all-in .screen__seat-value-label {
  color: var(--salmon-500);
}

.screen__seat-value--folded {
  color: var(--text-muted);
}

.screen__chip-pile {
  position: absolute;
  z-index: 1;
  display: flex;
  align-items: flex-end;
  gap: 3px;
  transform: translate(-50%, -50%);
  transition:
    left 620ms cubic-bezier(0.22, 1, 0.36, 1),
    top 620ms cubic-bezier(0.22, 1, 0.36, 1);
  filter: drop-shadow(0 3px 2px rgba(0, 0, 0, 0.42));
}

@media (prefers-reduced-motion: reduce) {
  .screen__seat,
  .screen__chip-pile {
    transition-duration: 0.01ms;
  }

  .seat-exit-leave-active,
  .chip-exit-leave-active,
  .screen__pot-chip-pile {
    animation-duration: 0.01ms;
  }
}

.screen__empty {
  position: absolute;
  inset: 50% auto auto 50%;
  transform: translate(-50%, -50%);
  color: #ffc926;
  font-size: 16px;
  text-align: center;
}

.screen__table-legend {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 5px 15px;
  color: #aebeb4;
  font-size: 11px;
}

.screen__table-legend b {
  color: #ffc926;
}

.screen__legend-bet {
  color: #d1d9d3;
}

.screen__info-panel {
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  min-width: 0;
  min-height: 0;
  gap: clamp(12px, 2.2vh, 22px);
}

.screen__info-content {
  display: flex;
  min-height: 0;
  flex-direction: column;
  justify-content: space-between;
  gap: clamp(3px, 0.4vh, 4px);
  padding: clamp(12px, 1.8vh, 18px) clamp(18px, 2vw, 30px);
  overflow: auto;
}

.screen__info-content > * {
  flex-shrink: 0;
}

.screen__video-panel {
  padding: 16px clamp(18px, 2vw, 30px);
}

.screen__video-window {
  width: 100%;
  aspect-ratio: 16 / 9;
  border: 1px solid #555b65;
  border-radius: 12px;
  background: #454a52;
}

.screen__info-heading .eyebrow {
  font-size: clamp(11px, 1.3vh, 13px);
}

.screen__info-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.screen__status {
  padding: 6px 10px;
  border-radius: 99px;
  background: rgba(255, 255, 255, 0.09);
  color: rgba(255, 255, 255, 0.82);
  font-size: clamp(12px, 1.4vh, 15px);
  font-weight: 700;
  white-space: nowrap;
}

.screen__status.status--live {
  background: rgba(255, 201, 38, 0.14);
  color: #ffc926;
}

.screen__status.status--finished {
  background: rgba(255, 255, 255, 0.12);
}

.screen__level-title {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 12px;
}

.screen__level-title span,
.screen__blinds span,
.screen__next-level > span,
.screen__detail-hand > span,
.screen__detail-pot span,
.screen__clock-label {
  color: #d3ded7;
  font-size: clamp(12px, 1.45vh, 16px);
  letter-spacing: 0.08em;
}

.screen__level-title strong {
  color: #fff;
  font:
    700 22px/1 "Playfair Display",
    Georgia,
    serif;
}

.screen__blinds {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 12px;
  padding: clamp(8px, 1.1vh, 11px);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 12px;
  background: rgba(18, 24, 34, 0.2);
  text-align: center;
}

.screen__blinds div {
  display: grid;
  gap: 5px;
}

.screen__blinds strong {
  color: #ffc926;
  font-size: clamp(28px, 3.8vh, 38px);
  font-weight: 600;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.screen__blinds i {
  width: 1px;
  height: 48px;
  background: rgba(255, 255, 255, 0.22);
}

.screen__clock-card {
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 12px;
  text-align: center;
}

.screen__clock-label {
  font-weight: 700;
}

.screen__timer {
  margin-top: 2px;
  color: #ddee73;
  font-size: clamp(48px, 9vh, 90px);
  font-weight: 500;
  letter-spacing: 0.02em;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  text-shadow: 0 0 24px rgba(221, 238, 115, 0.18);
}

.screen__clock-card--expired .screen__timer {
  color: #ff7d26;
  text-shadow: 0 0 24px rgba(255, 125, 38, 0.22);
}

.screen__next-level {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: baseline;
  gap: 4px 10px;
  padding: 8px 12px;
  border: 1px solid rgba(221, 238, 115, 0.32);
  border-radius: 12px;
  background: rgba(221, 238, 115, 0.08);
}

.screen__next-level strong {
  color: #ffc926;
  font-size: clamp(18px, 2.2vh, 22px);
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}

.screen__next-level small {
  color: #c1cec5;
  font-size: 11px;
  letter-spacing: normal;
  white-space: nowrap;
}

.screen__game-details {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 12px;
  background: rgba(18, 24, 34, 0.2);
}

.screen__detail-hand {
  display: grid;
  gap: 3px;
}

.screen__detail-hand strong,
.screen__detail-pot strong {
  color: #fff;
  font-size: clamp(16px, 1.9vh, 19px);
  line-height: 1.15;
  font-variant-numeric: tabular-nums;
}

.screen__detail-pot {
  display: grid;
  gap: 3px;
  text-align: right;
}

.screen__detail-pot span {
  font-weight: 700;
}

.screen__tournament-details {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid rgba(255, 255, 255, 0.12);
}

.screen__tournament-details div {
  display: grid;
  gap: 4px;
}

.screen__tournament-details span {
  color: #c1cec5;
  font-size: 12px;
}

.screen__tournament-details strong {
  color: #ffc926;
  font-size: clamp(15px, 1.8vh, 18px);
  line-height: 1.15;
  font-variant-numeric: tabular-nums;
}

.screen__footer {
  padding-top: 9px;
  color: #c1cec5;
  font-size: 11px;
  flex-wrap: wrap;
}

.screen__missing {
  min-height: 100vh;
  background: #353c4d;
}

@media (max-width: 900px) {
  .screen__dashboard {
    grid-template-columns: minmax(0, 1.4fr) minmax(260px, 0.9fr);
  }

  .screen__seat {
    --seat-width: min(
      190px,
      calc(clamp(108px, 14vw, 132px) + var(--seat-growth))
    );
    padding-inline: 7px;
  }

  .screen__table-legend {
    column-gap: 9px;
    font-size: 10px;
  }
}

@media (max-width: 680px) {
  .screen__page {
    height: auto;
    min-height: 100svh;
    overflow: visible;
    padding: 10px;
    gap: 8px;
  }

  .screen__dashboard {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr) auto;
    gap: 8px;
  }

  .screen__table-panel {
    min-height: 420px;
    padding: 10px;
  }

  .screen__table-heading .eyebrow,
  .screen__info-heading .eyebrow {
    font-size: 9px;
  }

  .screen__table-heading h1 {
    font-size: 18px;
  }

  .screen__table-felt {
    inset: 18% 16%;
  }

  .screen__seat {
    --seat-width: min(
      140px,
      calc(clamp(72px, 21vw, 92px) + var(--seat-growth))
    );
    padding: 5px 4px;
  }

  .screen__seat--dense {
    --seat-width: clamp(65px, 18vw, 82px);
    gap: 2px;
    padding-block: 3px;
  }

  .screen__seat--dense .screen__seat-avatar {
    flex-basis: 21px;
    width: 21px;
  }

  .screen__seat--dense .screen__seat-values {
    padding-top: 3px;
  }

  .screen__seat-name {
    font-size: 13px;
  }

  .screen__achievement {
    font-size: 8px;
    line-height: 1;
  }

  .screen__seat-header {
    gap: 4px;
  }

  .screen__seat-avatar {
    flex-basis: 26px;
    width: 26px;
  }

  .screen__seat-roles span {
    min-width: 16px;
    min-height: 16px;
    font-size: 8px;
  }

  .screen__seat-value-label {
    font-size: 7px;
  }
  .screen__chip-pile {
    gap: 2px;
    transform: translate(-50%, -50%) scale(0.52);
  }

  .screen__table-legend {
    gap: 3px 8px;
    font-size: 7px;
  }

  .screen__info-panel {
    grid-template-rows: auto auto;
    gap: 8px;
  }

  .screen__info-content {
    display: grid;
    grid-template-columns: 1fr 1.1fr;
    gap: 7px 10px;
    padding: 9px 11px;
  }

  .screen__video-panel {
    padding: 12px;
  }

  .screen__video-window {
    max-width: 480px;
    margin-inline: auto;
  }

  .screen__info-heading,
  .screen__level-title,
  .screen__next-level,
  .screen__game-details,
  .screen__tournament-details,
  .screen__footer {
    min-width: 0;
  }

  .screen__info-heading {
    grid-column: 1 / -1;
  }

  .screen__level-title {
    grid-column: 1;
    grid-row: 2;
    justify-content: space-between;
    padding: 0;
  }

  .screen__clock-card {
    grid-column: 2;
    grid-row: 2 / span 2;
    align-self: center;
    padding: 8px;
  }

  .screen__timer {
    font-size: clamp(38px, 12vw, 54px);
  }

  .screen__next-level {
    grid-template-columns: 1fr;
    padding: 0;
    border: 0;
    background: none;
  }

  .screen__next-level strong {
    font-size: 14px;
  }

  .screen__next-level small {
    display: none;
  }

  .screen__blinds {
    grid-column: 1;
    grid-row: 3;
    padding: 0;
    border: 0;
    background: none;
  }

  .screen__blinds strong {
    font-size: 24px;
  }

  .screen__blinds span,
  .screen__clock-label,
  .screen__next-level > span {
    font-size: 9px;
  }

  .screen__blinds i {
    height: 28px;
  }

  .screen__game-details {
    grid-column: 1 / -1;
    padding: 5px 0 0;
    border: 0;
    border-top: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 0;
    background: none;
  }

  .screen__detail-hand > span,
  .screen__detail-pot span {
    font-size: 9px;
  }

  .screen__detail-hand strong,
  .screen__detail-pot strong {
    font-size: 14px;
  }

  .screen__tournament-details {
    display: none;
  }

  .screen__footer {
    grid-column: 1 / -1;
    padding-top: 4px;
    border-top: 1px solid rgba(255, 255, 255, 0.12);
  }
}

@media (max-width: 380px) {
  .screen__seat-roles span {
    padding-inline: 3px;
    font-size: 7px;
  }

  .screen__table-legend {
    display: none;
  }
}
</style>
