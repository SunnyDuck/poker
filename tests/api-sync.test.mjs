import assert from "node:assert/strict";
import test from "node:test";
import { resolve } from "node:path";
import { createServer } from "vite";

test("API browser sync: SSE, local recovery and concurrent changes", async (t) => {
  const values = new Map(),
    sessions = new Map();
  const storage = (map) => ({
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  });
  globalThis.localStorage = storage(values);
  globalThis.sessionStorage = storage(sessions);
  let remote, failWrite, beforeWrite;
  const streams = [],
    writes = [],
    accepted = new Map();
  class Stream {
    listeners = new Map();
    constructor() {
      streams.push(this);
    }
    addEventListener(name, callback) {
      this.listeners.set(name, callback);
    }
    close() {
      this.closed = true;
    }
    emit(value) {
      this.listeners.get("state")({ data: JSON.stringify(value) });
    }
  }
  globalThis.EventSource = Stream;
  const originalFetch = globalThis.fetch;
  const token = "test-token-for-browser-sync-123456789";
  globalThis.fetch = async (target, init = {}) => {
    const path = new URL(target).pathname;
    if (path.endsWith("/auth"))
      return Response.json(
        init.headers.Authorization === `Bearer ${token}`
          ? { ok: true }
          : { error: "Неверный ключ" },
        {
          status: init.headers.Authorization === `Bearer ${token}` ? 200 : 401,
        },
      );
    if (init.method !== "PUT") return Response.json(remote);
    const input = JSON.parse(init.body);
    writes.push(input);
    if (beforeWrite) await beforeWrite();
    const id = init.headers["Idempotency-Key"];
    if (accepted.has(id)) return Response.json(accepted.get(id));
    if (input.expectedRevision !== remote.revision)
      return Response.json(
        { error: "Конфликт", code: "revision_conflict" },
        { status: 409 },
      );
    remote = {
      state: input.state,
      revision: remote.revision + 1,
      apiVersion: 1,
    };
    accepted.set(id, structuredClone(remote));
    if (failWrite) {
      failWrite = false;
      throw new TypeError("Ответ потерян после записи");
    }
    return Response.json(remote);
  };
  const vite = await createServer({
    configFile: false,
    envDir: false,
    logLevel: "silent",
    plugins: [],
    define: {
      "import.meta.env.VITE_POKER_API_URL": JSON.stringify(
        "http://localhost:3001",
      ),
    },
    resolve: { alias: { "@": resolve("src") } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: "custom",
  });
  const { createPokerApiSyncController: create } = await vite.ssrLoadModule(
    "/src/stores/pokerApiSync.ts",
  );
  const { createDemoState } = await vite.ssrLoadModule(
    "/src/domain/demoData.ts",
  );
  const instances = [];
  t.after(async () => {
    instances.forEach((instance) => instance.disposeSync());
    globalThis.fetch = originalFetch;
    await vite.close();
  });
  const setup = async () => {
    values.clear();
    sessions.clear();
    writes.length = 0;
    accepted.clear();
    failWrite = false;
    beforeWrite = null;
    remote = { state: createDemoState(), revision: 1, apiVersion: 1 };
    const instance = create();
    instances.push(instance);
    await instance.initializeGoogleSync();
    return instance;
  };
  const waitFor = async (condition) => {
    for (let count = 0; count < 150; count++) {
      if (condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail("Timed out waiting for sync");
  };
  await t.test(
    "reads from API without modifying legacy Google cache; SSE preserves editor references",
    async () => {
      const instance = await setup();
      values.set("friendly-poker-demo-v1", "legacy-data-untouched");
      const tournament = instance.state.tournaments[0];
      remote = structuredClone(remote);
      remote.revision++;
      remote.state.tournaments[0].title = "Через SSE";
      streams.at(-1).emit(remote);
      assert.equal(instance.state.tournaments[0], tournament);
      assert.equal(tournament.title, "Через SSE");
      assert.equal(
        values.get("friendly-poker-demo-v1"),
        "legacy-data-untouched",
      );
      assert.equal(writes.length, 0);
      instance.disposeSync();
    },
  );
  await t.test(
    "empty API is never populated with demo or browser data automatically",
    async () => {
      values.clear();
      sessions.clear();
      remote = { state: null, revision: 0, apiVersion: 1 };
      writes.length = 0;
      const instance = create();
      instances.push(instance);
      await instance.initializeGoogleSync();
      await instance.connectGoogleAdmin(token);
      assert.equal(instance.state.tournaments.length, 0);
      assert.equal(instance.googleAdminConnected.value, false);
      assert.equal(writes.length, 0);
      instance.disposeSync();
    },
  );
  await t.test(
    "a confirmed admin edit is saved immediately and rapid edits during a write survive",
    async () => {
      const instance = await setup();
      await instance.connectGoogleAdmin(token);
      let release;
      beforeWrite = () =>
        new Promise((resolve) => {
          release = resolve;
        });
      instance.state.players[0].name = "Изменение 1";
      await waitFor(() => writes.length === 1);
      instance.state.players[1].name = "Изменение 2";
      beforeWrite = null;
      release();
      await waitFor(
        () =>
          remote.state.players[1].name === "Изменение 2" &&
          instance.googleSyncStatus.value === "connected",
      );
      assert.equal(remote.state.players[0].name, "Изменение 1");
      assert.equal(writes.length, 2);
      instance.disposeSync();
    },
  );
  await t.test(
    "unrecognized root and tournament fields survive an edit and save",
    async () => {
      const instance = await setup();
      remote = structuredClone(remote);
      remote.revision++;
      remote.state.extra = { original: [1, 2, 3] };
      remote.state.tournaments[0].extra = "Keep historical field";
      streams.at(-1).emit(remote);
      await instance.connectGoogleAdmin(token);
      instance.state.players[0].name = "Changed";
      await waitFor(() => remote.state.players[0].name === "Changed");
      assert.deepEqual(remote.state.extra, { original: [1, 2, 3] });
      assert.equal(remote.state.tournaments[0].extra, "Keep historical field");
      instance.disposeSync();
    },
  );
  await t.test(
    "committed write with lost response is recovered after reload without another revision",
    async () => {
      const instance = await setup();
      await instance.connectGoogleAdmin(token, true);
      failWrite = true;
      instance.state.players[0].name = "Сохранено, ответ потерян";
      await waitFor(() => instance.googleSyncStatus.value === "error");
      const revision = remote.revision;
      instance.disposeSync();
      const restored = create();
      instances.push(restored);
      await restored.initializeGoogleSync();
      assert.equal(restored.state.players[0].name, "Сохранено, ответ потерян");
      assert.equal(restored.googleSyncStatus.value, "connected");
      assert.equal(remote.revision, revision);
      restored.disposeSync();
    },
  );
  await t.test(
    "a competing server update never replaces unsaved local edits",
    async () => {
      const instance = await setup();
      await instance.connectGoogleAdmin(token);
      instance.state.players[0].name = "Локальная версия";
      remote = structuredClone(remote);
      remote.revision++;
      remote.state.players[0].name = "Другой администратор";
      streams.at(-1).emit(remote);
      assert.equal(instance.googleSyncStatus.value, "conflict");
      assert.equal(instance.state.players[0].name, "Локальная версия");
      await new Promise((resolve) => setTimeout(resolve, 200));
      assert.equal(writes.length, 0);
      instance.disposeSync();
    },
  );
  await t.test(
    "a database rollback is shown as a conflict and keeps the browser copy",
    async () => {
      const instance = await setup();
      const title = instance.state.tournaments[0].title;
      instance.disposeSync();
      remote = { state: null, revision: 0, apiVersion: 1 };
      const restored = create();
      instances.push(restored);
      await restored.initializeGoogleSync();
      assert.equal(restored.googleSyncStatus.value, "conflict");
      assert.equal(restored.state.tournaments[0].title, title);
      assert.equal(writes.length, 0);
      restored.disposeSync();
    },
  );
});
