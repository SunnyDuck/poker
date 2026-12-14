import { reactive, ref, watch } from "vue";

import {
  parsePokerState,
  stableSerialize,
  type StateSnapshot,
} from "../../shared/pokerState";

import type { DemoState } from "@/domain/types";
import { downloadBrowserBackup } from "@/services/browserBackup";
import {
  apiStoragePrefix,
  getApiAdminKey,
  isApiAdminKeyRemembered,
  PokerApiError,
  readApiState,
  storeApiAdminKey,
  subscribeApiState,
  verifyApiKey,
  writeApiState,
} from "@/services/pokerApi";
import type { GoogleSyncStatus } from "@/stores/pokerSync";

interface PendingWrite {
  state: DemoState;
  expectedRevision: number;
  requestId: string;
}
interface Cache {
  state: DemoState;
  revision: number;
  dirty: boolean;
  pending: PendingWrite | null;
}

export const createPokerApiSyncController = () => {
  const cacheKey = `${apiStoragePrefix}:state`;
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  let initial: Cache = {
    state: { players: [], tournaments: [] },
    revision: 0,
    dirty: false,
    pending: null,
  };
  let cacheError = false;
  let cacheUnavailable = false;
  try {
    const saved = localStorage.getItem(cacheKey);
    if (saved) {
      const parsed = JSON.parse(saved) as Cache;
      const state = parsePokerState(parsed.state);
      if (
        !Number.isSafeInteger(parsed.revision) ||
        parsed.revision < 0 ||
        typeof parsed.dirty !== "boolean"
      )
        throw new Error("Invalid cache");
      if (parsed.pending) {
        parsePokerState(parsed.pending.state);
        if (
          !Number.isSafeInteger(parsed.pending.expectedRevision) ||
          parsed.pending.expectedRevision < 0 ||
          !parsed.pending.requestId
        )
          throw new Error("Invalid pending write");
      }
      initial = { ...parsed, state };
    }
  } catch {
    cacheError = true;
  }
  const state = reactive(initial.state);
  // Keep the existing store interface while either transport can be selected.
  const googleSyncStatus = ref<GoogleSyncStatus>("connecting");
  const googleSyncMessage = ref("");
  const googleAdminConnected = ref(false);
  let revision = initial.revision;
  let dirty = initial.dirty;
  let pending = initial.pending;
  let applying = false;
  let ready = false;
  let initialized = false;
  let saving = false;
  let authKey = "";
  let conflict = cacheError;
  let serverEmpty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deferred: StateSnapshot | undefined;
  let stopStream: (() => void) | undefined;
  let disposed = false;

  const persist = () => {
    if (cacheError) return; // Keep a malformed cache available for manual recovery.
    try {
      localStorage.setItem(
        cacheKey,
        JSON.stringify({ state, revision, dirty, pending }),
      );
    } catch {
      cacheUnavailable = true;
      googleSyncMessage.value =
        "Не удалось сохранить резервную копию в браузере. Не закрывайте страницу до подтверждения сервера.";
    }
  };
  const status = () => {
    googleSyncStatus.value = conflict
      ? "conflict"
      : dirty && googleAdminConnected.value
        ? "saving"
        : googleAdminConnected.value
          ? "connected"
          : "read-only";
    googleSyncMessage.value = conflict
      ? "На сервере есть другая версия. Локальные изменения сохранены; выберите, какие данные использовать."
      : serverEmpty
        ? "Сервер подключён. Перед началом работы импортируйте текущую базу."
        : dirty
          ? "Есть изменения, ожидающие подтверждения сервера."
          : "Данные получены с сервера. Обновления поступают через SSE.";
    if (cacheUnavailable)
      googleSyncMessage.value +=
        " Локальная резервная копия недоступна. Не закрывайте страницу, пока сервер не подтвердит запись.";
  };
  const reconcile = <T extends { id: string }>(current: T[], incoming: T[]) => {
    const byId = new Map(current.map((item) => [item.id, item]));
    const next = incoming.map((item) => {
      const existing = byId.get(item.id);
      if (!existing) return clone(item);
      // Preserve object references held by an open tournament editor.
      for (const key of Object.keys(existing))
        if (!(key in item)) delete (existing as Record<string, unknown>)[key];
      for (const [key, value] of Object.entries(item))
        if (
          stableSerialize((existing as Record<string, unknown>)[key]) !==
          stableSerialize(value)
        )
          (existing as Record<string, unknown>)[key] = clone(value);
      return existing;
    });
    if (
      current.length !== next.length ||
      current.some((item, index) => item !== next[index])
    )
      current.splice(0, current.length, ...next);
  };
  const apply = (value: StateSnapshot) => {
    applying = true;
    try {
      reconcile(state.players, value.state?.players ?? []);
      reconcile(state.tournaments, value.state?.tournaments ?? []);
      const current = state as unknown as Record<string, unknown>;
      const incoming = value.state as unknown as Record<string, unknown> | null;
      for (const key of Object.keys(current)) {
        if (
          key !== "players" &&
          key !== "tournaments" &&
          !(incoming && key in incoming)
        )
          delete current[key];
      }
      for (const [key, item] of Object.entries(incoming ?? {})) {
        if (key !== "players" && key !== "tournaments")
          current[key] = clone(item);
      }
    } finally {
      applying = false;
    }
    revision = value.revision;
    dirty = false;
    pending = null;
    serverEmpty = value.state === null;
    persist();
  };
  const receive = (value: StateSnapshot, authoritative = false) => {
    if (disposed || cacheError) return;
    if (saving) {
      if (!deferred || deferred.revision < value.revision) deferred = value;
      return;
    }
    if (value.revision < revision) {
      if (authoritative) {
        conflict = true;
        status();
        googleSyncMessage.value =
          "Версия сервера старее локальной копии. Проверьте восстановление базы и выберите нужную версию; локальные данные сохранены.";
      }
      return;
    }
    serverEmpty = value.state === null;
    if (dirty) {
      if (stableSerialize(state) === stableSerialize(value.state)) {
        revision = value.revision;
        dirty = false;
        pending = null;
        conflict = false;
        persist();
      } else if (
        pending &&
        value.revision > pending.expectedRevision &&
        stableSerialize(value.state) === stableSerialize(pending.state)
      ) {
        revision = value.revision;
        pending = null;
        conflict = false;
        persist();
      } else if (value.revision !== revision || serverEmpty) conflict = true;
    } else {
      apply(value);
      conflict = false;
    }
    status();
    schedule();
  };
  const save = async (): Promise<void> => {
    if (!ready || !dirty || saving || conflict || serverEmpty || !authKey)
      return;
    saving = true;
    const job = pending ?? {
      state: clone(state) as DemoState,
      expectedRevision: revision,
      requestId: crypto.randomUUID(),
    };
    pending = job;
    persist();
    googleSyncStatus.value = "saving";
    try {
      const saved = await writeApiState(
        job.state,
        job.expectedRevision,
        job.requestId,
        authKey,
      );
      if (disposed) return;
      revision = Math.max(revision, saved.revision);
      pending = null;
      dirty = stableSerialize(state) !== stableSerialize(saved.state);
      conflict = false;
      persist();
      status();
    } catch (error) {
      if (disposed) return;
      if (error instanceof PokerApiError && error.status === 409)
        conflict = true;
      if (error instanceof PokerApiError && error.status === 401) {
        authKey = "";
        googleAdminConnected.value = false;
        storeApiAdminKey("");
      }
      googleSyncStatus.value = conflict ? "conflict" : "error";
      googleSyncMessage.value = `${error instanceof Error ? error.message : "Сервер не подтвердил запись."} ${cacheUnavailable ? "Локальная резервная копия недоступна; не закрывайте страницу." : "Локальная копия сохранена."} Повторите подключение для проверки записи.`;
    } finally {
      saving = false;
      if (!disposed && deferred) {
        const latest = deferred;
        deferred = undefined;
        receive(latest);
      }
      // Do not repeatedly retry a failing write; reconnect or explicit login retries it.
      if (!disposed && googleSyncStatus.value !== "error") schedule();
    }
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    if (
      !disposed &&
      ready &&
      dirty &&
      !saving &&
      !conflict &&
      !serverEmpty &&
      authKey
    )
      timer = setTimeout(() => void save(), 150);
  };
  const connectGoogleAdmin = async (key: string, remember = false) => {
    if (!key.trim()) throw new Error("Введите ключ администратора API.");
    await verifyApiKey(key.trim());
    authKey = key.trim();
    storeApiAdminKey(authKey, remember);
    googleAdminConnected.value = !serverEmpty && !cacheError;
    const latest = await readApiState();
    ready = true;
    receive(latest, true);
    // An empty server may only be initialized by the explicit import command.
    googleAdminConnected.value = !serverEmpty && !cacheError;
    status();
    await save();
  };
  const initializeGoogleSync = async () => {
    if (initialized) return;
    initialized = true;
    try {
      receive(await readApiState(), true);
      ready = true;
      if (cacheError) {
        googleSyncStatus.value = "conflict";
        googleSyncMessage.value =
          "Не удалось прочитать локальную копию API. Она сохранена в браузере для восстановления. Экспортируйте её перед загрузкой серверной версии.";
        return;
      }
      const rememberedKey = getApiAdminKey();
      if (rememberedKey) {
        try {
          await connectGoogleAdmin(rememberedKey, isApiAdminKeyRemembered());
        } catch (error) {
          googleSyncStatus.value = "error";
          googleSyncMessage.value =
            error instanceof Error
              ? error.message
              : "Не удалось проверить доступ.";
        }
      }
      stopStream = subscribeApiState(
        receive,
        () => {
          // Every SSE connection starts with a current snapshot, including reconnects.
          if (!conflict && !dirty) status();
        },
        () => {
          if (conflict) return;
          googleSyncStatus.value = "error";
          googleSyncMessage.value =
            "Связь с сервером потеряна. Показаны последние данные; подключение восстановится автоматически.";
        },
      );
      schedule();
    } catch (error) {
      googleSyncStatus.value = "error";
      googleSyncMessage.value =
        error instanceof Error
          ? error.message
          : "Не удалось подключиться к API.";
      // EventSource also retries when the API was unavailable on first load.
      try {
        stopStream = subscribeApiState(
          (value) => {
            ready = true;
            receive(value);
          },
          () => {},
          () => {},
        );
      } catch {
        /* Invalid API configuration is already shown above. */
      }
    }
  };
  const backupBrowserState = () => {
    let raw = JSON.stringify({ state, revision, dirty, pending });
    try {
      raw = localStorage.getItem(cacheKey) ?? raw;
    } catch {
      /* Export the in-memory copy if browser storage is disabled. */
    }
    downloadBrowserBackup(raw);
  };
  const useGoogleTableVersion = async () => {
    if (saving) throw new Error("Дождитесь завершения текущего запроса.");
    backupBrowserState();
    const latest = await readApiState();
    cacheError = false;
    conflict = false;
    apply(latest);
    ready = true;
    googleAdminConnected.value = Boolean(authKey) && !serverEmpty;
    status();
  };
  const useBrowserVersion = async (key: string, remember = false) => {
    if (cacheError)
      throw new Error("Сначала восстановите повреждённую локальную копию.");
    if (saving) throw new Error("Дождитесь завершения текущего запроса.");
    await verifyApiKey(key.trim());
    const latest = await readApiState();
    if (latest.state === null)
      throw new Error("Сначала импортируйте базу командой api:import.");
    backupBrowserState();
    revision = latest.revision;
    pending = null;
    dirty = true;
    conflict = false;
    serverEmpty = false;
    ready = true;
    authKey = key.trim();
    storeApiAdminKey(authKey, remember);
    googleAdminConnected.value = true;
    persist();
    await save();
    if (dirty) throw new Error(googleSyncMessage.value);
  };
  const disconnectGoogleAdmin = () => {
    authKey = "";
    googleAdminConnected.value = false;
    storeApiAdminKey("");
    status();
  };
  const stopWatch = watch(
    state,
    () => {
      if (applying) return;
      dirty = true;
      persist();
      schedule();
    },
    { deep: true, flush: "sync" },
  );
  const disposeSync = () => {
    disposed = true;
    stopStream?.();
    stopWatch();
    if (timer) clearTimeout(timer);
  };
  return {
    state,
    googleSyncStatus,
    googleSyncMessage,
    googleAdminConnected,
    initializeGoogleSync,
    connectGoogleAdmin,
    useGoogleTableVersion,
    useBrowserVersion,
    disconnectGoogleAdmin,
    backupBrowserState,
    disposeSync,
  };
};
