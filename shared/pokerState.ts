import { z } from "zod";

import type { DemoState } from "../src/domain/types.ts";

const id = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (value) => !["__proto__", "prototype", "constructor"].includes(value),
    "Недопустимый идентификатор",
  );
const amount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const timestamp = amount.nullable();
const amounts = z.record(id, amount);
const street = z.enum(["preflop", "flop", "turn", "river"]);
const status = z.enum(["upcoming", "live", "finished"]);
const action = z.enum([
  "check",
  "call",
  "bet",
  "raise",
  "all-in",
  "small-blind",
  "big-blind",
]);
const streets = <T extends z.ZodType>(item: T) =>
  z
    .object({
      preflop: z.array(item),
      flop: z.array(item),
      turn: z.array(item),
      river: z.array(item),
    })
    .passthrough();
const checkpoint = z
  .object({
    kind: z.enum(["settlement", "rebuy", "elimination", "finish"]),
    label: z.string(),
    at: amount,
    handNumber: amount,
    status,
    stacks: amounts,
    rebuys: amounts,
    places: amounts,
    eliminatedInHand: amounts,
    secondsRemaining: z.number().nonnegative().finite(),
    wasRunning: z.boolean(),
  })
  .passthrough();
const tournament = z
  .object({
    id,
    title: z.string(),
    date: z.string(),
    startTime: z.string(),
    status,
    buyIn: amount,
    startingStack: amount,
    rebuyCost: amount,
    maxRebuys: amount,
    rebuyUntil: z.string(),
    participantIds: z.array(id).max(10),
    initialDealerId: id.nullable(),
    rebuys: amounts,
    places: amounts,
    eliminatedInHand: amounts,
    gameInitialized: z.boolean(),
    stacks: amounts,
    hands: z.array(
      z
        .object({
          number: amount,
          street,
          settled: z.boolean(),
          players: z.record(
            id,
            z
              .object({
                bets: streets(amount),
                actions: streets(action.nullable()),
                folded: z.boolean(),
                foldedOn: street.nullable(),
                takesPot: z.boolean(),
              })
              .passthrough(),
          ),
          roles: z
            .object({ dealer: id, smallBlind: id, bigBlind: id })
            .passthrough()
            .nullable(),
          bigBlind: amount.optional(),
          startingStacks: amounts.optional(),
          potWinners: z.record(z.string(), z.array(id)).optional(),
          settlement: z
            .object({ awards: amounts, refunds: amounts })
            .passthrough()
            .optional(),
          startedAt: amount.optional(),
          endedAt: amount.optional(),
          events: z
            .array(
              z.object({ at: amount, description: z.string() }).passthrough(),
            )
            .optional(),
        })
        .passthrough(),
    ),
    levels: z
      .array(
        z
          .object({
            small: amount,
            big: amount,
            minutes: z.number().nonnegative().finite(),
            break: z.boolean().optional(),
          })
          .passthrough(),
      )
      .min(1),
    currentLevel: amount,
    secondsRemaining: z.number().nonnegative().finite(),
    timerStartedAt: timestamp,
    startedAt: timestamp,
    operationHistory: z.array(checkpoint).optional(),
  })
  .passthrough();

// Keep unknown historical fields: migration must not silently strip information.
export const pokerStateSchema = z
  .object({
    players: z.array(z.object({ id, name: z.string().min(1) }).passthrough()),
    tournaments: z.array(tournament),
  })
  .passthrough()
  .superRefine((state, ctx) => {
    const checkUnique = (values: string[], path: (string | number)[]) => {
      if (new Set(values).size !== values.length)
        ctx.addIssue({
          code: "custom",
          message: "Повторяющийся идентификатор",
          path,
        });
    };
    checkUnique(
      state.players.map((player) => player.id),
      ["players"],
    );
    checkUnique(
      state.tournaments.map((item) => item.id),
      ["tournaments"],
    );
    const players = new Set(state.players.map((player) => player.id));
    state.tournaments.forEach((item, index) => {
      checkUnique(item.participantIds, [
        "tournaments",
        index,
        "participantIds",
      ]);
      if (item.participantIds.some((playerId) => !players.has(playerId)))
        ctx.addIssue({
          code: "custom",
          message: "Участник отсутствует в списке игроков",
          path: ["tournaments", index, "participantIds"],
        });
      if (item.currentLevel >= item.levels.length)
        ctx.addIssue({
          code: "custom",
          message: "Уровень отсутствует",
          path: ["tournaments", index, "currentLevel"],
        });
    });
  });

export interface StateSnapshot {
  state: DemoState | null;
  revision: number;
  apiVersion: 1;
}

export const stateSnapshotSchema = z.object({
  state: pokerStateSchema.nullable(),
  revision: z.number().int().nonnegative(),
  apiVersion: z.literal(1),
});

export const parsePokerState = (value: unknown): DemoState =>
  pokerStateSchema.parse(value) as DemoState;

export const stableSerialize = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableSerialize(item)}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
};
