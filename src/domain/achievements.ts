import type { DemoState, Tournament } from "./types";

export interface Achievement {
  label: string;
  description: string;
  tone: "gold" | "silver" | "bronze" | "blue" | "lime";
}

interface TournamentStats {
  wins: number;
  raises: number;
  calls: number;
}

const playerStats = (
  tournament: Tournament,
  playerId: string,
): TournamentStats => {
  const hands = tournament.hands.filter(
    (hand) => hand.settled && hand.players[playerId] != null,
  );
  const actions = hands.flatMap((hand) =>
    Object.values(hand.players[playerId]?.actions ?? {}).flat(),
  );
  return {
    wins: hands.filter(
      (hand) =>
        hand.players[playerId]?.takesPot && !hand.players[playerId]?.folded,
    ).length,
    raises: actions.filter((action) => action === "raise").length,
    calls: actions.filter((action) => action === "call").length,
  };
};

/** One badge per player, based on their most recent completed tournament. */
export const calculateAchievements = (
  state: DemoState,
): Map<string, Achievement> => {
  const achievements = new Map<string, Achievement>();
  const completed = state.tournaments
    .filter((tournament) => tournament.status === "finished")
    .slice()
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || (b.startedAt ?? 0) - (a.startedAt ?? 0),
    );

  for (const player of state.players) {
    const tournament = completed.find((entry) =>
      entry.participantIds.includes(player.id),
    );
    if (!tournament) {
      if (
        state.tournaments.some(
          (entry) =>
            entry.gameInitialized && entry.participantIds.includes(player.id),
        )
      ) {
        achievements.set(player.id, {
          label: "Новичок",
          description: "Начал турнир",
          tone: "blue",
        });
      }
      continue;
    }
    const stats = playerStats(tournament, player.id);
    const allStats = tournament.participantIds.map((id) =>
      playerStats(tournament, id),
    );
    const place = tournament.places[player.id];
    let badge: Achievement;
    if (place === 1) {
      badge = {
        label: "Чемпион турнира",
        description: "1-е место",
        tone: "gold",
      };
    } else if (place === 2) {
      badge = {
        label: "Серебряный финалист",
        description: "2-е место",
        tone: "silver",
      };
    } else if (place === 3) {
      badge = {
        label: "Бронзовый призёр",
        description: "3-е место",
        tone: "bronze",
      };
    } else if (
      stats.calls > 0 &&
      stats.calls === Math.max(...allStats.map((entry) => entry.calls))
    ) {
      badge = {
        label: "Главный коллер",
        description: `Больше всех коллов: ${stats.calls}`,
        tone: "blue",
      };
    } else if (
      stats.raises > 0 &&
      stats.raises === Math.max(...allStats.map((entry) => entry.raises))
    ) {
      badge = {
        label: "Инициатор игры",
        description: `Больше всех рейзов: ${stats.raises}`,
        tone: "lime",
      };
    } else if (stats.wins === 1) {
      badge = {
        label: "Первый банк",
        description: "Выиграна 1 раздача",
        tone: "blue",
      };
    } else if (stats.wins > 0 && stats.raises === 0) {
      badge = {
        label: "Сдержанный стиль",
        description: `Выиграно раздач: ${stats.wins}; рейзов: 0`,
        tone: "silver",
      };
    } else if (stats.wins === 0 && stats.raises === 1) {
      badge = {
        label: "Точный ход",
        description: "1 рейз за турнир",
        tone: "lime",
      };
    } else {
      badge = {
        label: "Новичок",
        description: "Сыграл турнир",
        tone: "blue",
      };
    }
    achievements.set(player.id, {
      ...badge,
      description: `${tournament.title}: ${badge.description}`,
    });
  }
  return achievements;
};
