import {
  type StateSnapshot,
  stateSnapshotSchema,
} from "../../shared/pokerState";

import type { DemoState } from "@/domain/types";

const endpoint =
  import.meta.env.VITE_POKER_API_URL?.trim().replace(/\/+$/, "") ?? "";
export const isPokerApiConfigured = () => Boolean(endpoint);
export const apiStoragePrefix = `friendly-poker-api:${endpoint}`;
const keyName = `${apiStoragePrefix}:admin-key`;

const url = (path: string) => {
  const parsed = new URL(endpoint);
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  )
    throw new Error(
      "Укажите HTTP(S)-адрес сервера API без ключей и параметров.",
    );
  return `${endpoint}/api/v1/${path}`;
};

export class PokerApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const request = async (path: string, init?: RequestInit): Promise<unknown> => {
  const response = await fetch(url(path), {
    ...init,
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
  });
  const body = await response.json();
  if (!response.ok)
    throw new PokerApiError(
      body.error ?? "Ошибка сервера.",
      response.status,
      body.code ?? "request_failed",
    );
  return body;
};

export const parseApiSnapshot = (value: unknown): StateSnapshot =>
  stateSnapshotSchema.parse(value) as StateSnapshot;
export const readApiState = async () =>
  parseApiSnapshot(await request("state"));
export const verifyApiKey = async (key: string) => {
  await request("auth", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
  });
};
export const writeApiState = async (
  state: DemoState,
  expectedRevision: number,
  requestId: string,
  key: string,
) =>
  parseApiSnapshot(
    await request("state", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
        "Idempotency-Key": requestId,
      },
      body: JSON.stringify({ state, expectedRevision }),
    }),
  );

export const subscribeApiState = (
  onState: (value: StateSnapshot) => void,
  onOpen: () => void,
  onError: () => void,
) => {
  const stream = new EventSource(url("events"));
  stream.onopen = onOpen;
  stream.onerror = onError;
  stream.addEventListener("state", (event) => {
    try {
      onState(parseApiSnapshot(JSON.parse(event.data)));
    } catch {
      onError();
    }
  });
  return () => stream.close();
};

export const getApiAdminKey = (): string => {
  try {
    const key = sessionStorage.getItem(keyName);
    if (key) return key;
  } catch {
    /* Persistent storage can still be available. */
  }
  try {
    return localStorage.getItem(keyName) || "";
  } catch {
    return "";
  }
};
export const isApiAdminKeyRemembered = () => {
  try {
    return Boolean(localStorage.getItem(keyName));
  } catch {
    return false;
  }
};
export const storeApiAdminKey = (key: string, remember = false) => {
  try {
    if (key) sessionStorage.setItem(keyName, key);
    else sessionStorage.removeItem(keyName);
    if (key && remember) localStorage.setItem(keyName, key);
    else localStorage.removeItem(keyName);
  } catch {
    /* The entered key can still be used during this session. */
  }
};
export const setApiAdminKeyRemembered = (remember: boolean) =>
  storeApiAdminKey(getApiAdminKey(), remember);
