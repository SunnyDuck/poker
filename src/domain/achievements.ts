import { handPot } from "./game";
import { calculateStandings } from "./rating";
import type { DemoState } from "./types";

export interface Achievement {
  label: string;
  description: string;
  tone: "gold" | "silver" | "bronze" | "blue" | "lime";
}

interface PlayerStatistics {
  tournaments: number;
  wins: number;
  podiums: number;
  hands: number;
  handsWon: number;
  largestPot: number;
  raises: number;
  calls: number;
  checks: number;
  folds: number;
  improving: boolean;
}

const playerStatistics = (
  state: DemoState,
  playerId: string,
): PlayerStatistics => {
  const tournaments = state.tournaments
    .filter((tournament) => tournament.participantIds.includes(playerId))
    .filter(
      (tournament) =>
        tournament.gameInitialized || tournament.status === "finished",
    );
  const places = tournaments
    .filter(
      (tournament) =>
        tournament.status === "finished" && tournament.places[playerId] != null,
    )
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || (b.startedAt ?? 0) - (a.startedAt ?? 0),
    )
    .map((tournament) => tournament.places[playerId]!);
  const hands = tournaments.flatMap((tournament) =>
    tournament.hands.filter(
      (hand) => hand.settled && hand.players[playerId] != null,
    ),
  );
  const wonHands = hands.filter(
    (hand) =>
      hand.players[playerId]?.takesPot && !hand.players[playerId]?.folded,
  );
  const actions = hands.flatMap((hand) =>
    Object.values(hand.players[playerId]?.actions ?? {}).flat(),
  );
  return {
    tournaments: tournaments.length,
    wins: places.filter((place) => place === 1).length,
    podiums: places.filter((place) => place <= 3).length,
    hands: hands.length,
    handsWon: wonHands.length,
    largestPot: wonHands.reduce((largest, hand) => {
      const winners = Object.values(hand.players).filter(
        (player) => player.takesPot && !player.folded,
      );
      const award =
        hand.settlement?.awards[playerId] ??
        handPot(hand) / Math.max(1, winners.length);
      return Math.max(largest, award);
    }, 0),
    raises: actions.filter((action) => action === "raise").length,
    calls: actions.filter((action) => action === "call").length,
    checks: actions.filter((action) => action === "check").length,
    folds: hands.filter((hand) => hand.players[playerId]?.folded).length,
    improving: places.length >= 2 && places[0]! < places[1]!,
  };
};

/** One current badge per player, using the season's recorded results. */
export const calculateAchievements = (
  state: DemoState,
): Map<string, Achievement> => {
  const achievements = new Map<string, Achievement>();
  const standings = calculateStandings(state);
  const leaderPoints = standings[0]?.points;
  const statistics = new Map(
    state.players.map((player) => [
      player.id,
      playerStatistics(state, player.id),
    ]),
  );
  const allStats = [...statistics.values()];
  const latestTournament = state.tournaments
    .filter((tournament) => tournament.status === "finished")
    .slice()
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || (b.startedAt ?? 0) - (a.startedAt ?? 0),
    )[0];
  const maximum = (
    metric: "podiums" | "handsWon" | "largestPot" | "raises" | "calls",
  ) => Math.max(0, ...allStats.map((stats) => stats[metric]));
  const styleStats = allStats.filter((stats) => stats.hands >= 10);
  const maximumRate = (metric: "checks" | "folds") =>
    Math.max(0, ...styleStats.map((stats) => stats[metric] / stats.hands));
  const format = new Intl.NumberFormat("ru-RU");

  for (const player of state.players) {
    const stats = statistics.get(player.id)!;
    const standing = standings.find((entry) => entry.player.id === player.id);
    const latestPlace = latestTournament?.places[player.id];
    let badge: Achievement;
    if (standing && standing.points === leaderPoints && standing.points > 0) {
      badge = {
        label: "Лидер зачёта",
        description: `Текущий зачёт · ${standing.points} очков`,
        tone: "gold",
      };
    } else if (stats.wins >= 2) {
      badge = {
        label: "Многократный победитель",
        description: `Турнирных побед: ${stats.wins}`,
        tone: "gold",
      };
    } else if (stats.podiums >= 2 && stats.podiums === maximum("podiums")) {
      badge = {
        label: "Стабильный финалист",
        description: `Попаданий в топ-3: ${stats.podiums}`,
        tone: "silver",
      };
    } else if (
      stats.largestPot > 0 &&
      stats.largestPot === maximum("largestPot")
    ) {
      badge = {
        label: "Король банка",
        description: `Крупнейший выигрыш: ${format.format(stats.largestPot)} фишек`,
        tone: "gold",
      };
    } else if (stats.handsWon > 1 && stats.handsWon === maximum("handsWon")) {
      badge = {
        label: "Охотник за банками",
        description: `Выиграно раздач: ${stats.handsWon}`,
        tone: "lime",
      };
    } else if (stats.raises > 0 && stats.raises === maximum("raises")) {
      badge = {
        label: "Агрессор",
        description: `Рейзов: ${stats.raises}`,
        tone: "lime",
      };
    } else if (stats.calls > 0 && stats.calls === maximum("calls")) {
      badge = {
        label: "Железный коллер",
        description: `Коллов: ${stats.calls}`,
        tone: "blue",
      };
    } else if (
      stats.hands >= 10 &&
      stats.checks > 0 &&
      stats.checks / stats.hands === maximumRate("checks")
    ) {
      badge = {
        label: "Тихий стратег",
        description: `Чеков: ${stats.checks} · раздач: ${stats.hands}`,
        tone: "silver",
      };
    } else if (
      stats.hands >= 10 &&
      stats.folds > 0 &&
      stats.folds / stats.hands === maximumRate("folds")
    ) {
      badge = {
        label: "Осторожный игрок",
        description: `Фолдов: ${stats.folds} · раздач: ${stats.hands}`,
        tone: "blue",
      };
    } else if (
      stats.hands >= 10 &&
      [stats.raises, stats.calls, stats.checks].every((count) => count > 0) &&
      Math.max(stats.raises, stats.calls, stats.checks) <=
        (stats.raises + stats.calls + stats.checks) * 0.6
    ) {
      badge = {
        label: "Универсал",
        description: "Использует рейзы, коллы и чеки без выраженного перевеса",
        tone: "lime",
      };
    } else if (latestPlace === 1) {
      badge = {
        label: "Чемпион турнира",
        description: `${latestTournament!.title} · 1-е место`,
        tone: "gold",
      };
    } else if (latestPlace === 2) {
      badge = {
        label: "Серебряный финалист",
        description: `${latestTournament!.title} · 2-е место`,
        tone: "silver",
      };
    } else if (latestPlace === 3) {
      badge = {
        label: "Бронзовый призёр",
        description: `${latestTournament!.title} · 3-е место`,
        tone: "bronze",
      };
    } else if (stats.improving) {
      badge = {
        label: "На подъёме",
        description: "Улучшил место относительно предыдущего турнира",
        tone: "lime",
      };
    } else if (stats.podiums > 0) {
      badge = {
        label: stats.podiums === 1 ? "Первый финал" : "Финалист турниров",
        description: `Попаданий в топ-3: ${stats.podiums}`,
        tone: "bronze",
      };
    } else if (stats.handsWon > 0) {
      badge = {
        label: stats.handsWon === 1 ? "Первый банк" : "Победитель раздач",
        description: `Выиграно раздач: ${stats.handsWon}`,
        tone: "blue",
      };
    } else if (stats.tournaments > 0) {
      badge = {
        label: stats.tournaments === 1 ? "Дебютант" : "Участник сезона",
        description: `Турниров: ${stats.tournaments}`,
        tone: "blue",
      };
    } else {
      badge = {
        label: "Новый участник",
        description: "Пока нет сыгранных турниров",
        tone: "blue",
      };
    }
    achievements.set(player.id, badge);
  }
  return achievements;
};
