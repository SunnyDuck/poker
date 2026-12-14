import { defineStore } from "pinia";

import { isPokerApiConfigured } from "@/services/pokerApi";
import { createPokerActions } from "@/stores/pokerActions";
import { createPokerApiSyncController } from "@/stores/pokerApiSync";
import { createPokerSyncController } from "@/stores/pokerSync";

export type { InitialRole } from "@/stores/pokerActions";
export type { GoogleSyncStatus } from "@/stores/pokerSync";

export const usePokerStore = defineStore("poker", () => {
  const syncBackend = isPokerApiConfigured() ? "api" : "google";
  const sync =
    syncBackend === "api"
      ? createPokerApiSyncController()
      : createPokerSyncController();
  const actions = createPokerActions(sync.state);

  return {
    ...sync,
    ...actions,
    syncBackend,
  };
});
