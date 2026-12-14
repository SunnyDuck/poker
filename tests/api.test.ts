import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import pg from "pg";

import { createApiServer } from "../server/app.ts";
import { createPostgresStore } from "../server/store.ts";
import { createDemoState } from "../src/domain/demoData.ts";
import { parsePokerState } from "../shared/pokerState.ts";

const token = "test-token-for-isolated-api-tests-123456789";
const origin = "http://localhost:5173";

test(
  "PostgreSQL API: lossless import, atomic writes, retries, SSE and persistence",
  { skip: !process.env.API_TEST_DATABASE_URL },
  async (t) => {
    const base = new URL(process.env.API_TEST_DATABASE_URL!);
    assert.equal(
      base.pathname,
      "/poker_api_test",
      "Use a dedicated poker_api_test database",
    );
    const admin = new pg.Client({ connectionString: base.href });
    await admin.connect();
    const schema = `api_test_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE SCHEMA ${schema}`);
    base.searchParams.set("options", `-c search_path=${schema}`);
    const connectionString = base.href;
    const apps: Awaited<ReturnType<typeof createApiServer>>[] = [];
    const streams: AbortController[] = [];
    t.after(async () => {
      streams.forEach((controller) => controller.abort());
      for (const app of apps) await app.close();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    });
    const start = async () => {
      const app = await createApiServer({
        store: await createPostgresStore(connectionString),
        adminToken: token,
        origins: [origin],
        heartbeatMs: 100,
      });
      app.server.listen(0, "127.0.0.1");
      await once(app.server, "listening");
      apps.push(app);
      const address = app.server.address();
      assert.ok(address && typeof address !== "string");
      return `http://127.0.0.1:${address.port}`;
    };
    const first = await start();
    const second = await start();
    const state = createDemoState();
    const fixture = JSON.parse(
      await readFile(
        new URL(
          "./fixtures/six-player-tournament-history.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    // The old fixture predates this field; retain all of its history verbatim.
    const historical = {
      ...fixture.tournament,
      eliminatedInHand: fixture.tournament.eliminatedInHand ?? {},
    };
    for (const hand of historical.hands) {
      for (const player of Object.values(hand.players) as {
        bets: Record<string, number[]>;
        actions?: Record<string, null[]>;
      }[]) {
        player.actions ??= Object.fromEntries(
          Object.entries(player.bets).map(([street, bets]) => [
            street,
            bets.map(() => null),
          ]),
        );
      }
    }
    state.players.push(...fixture.players);
    state.tournaments.push(historical);
    Object.assign(state, { migrationMarker: { original: true } });
    Object.assign(state.tournaments[0]!, {
      futureField: { preserve: [1, 2, 3] },
    });
    parsePokerState(state);
    const write = (
      target: string,
      method: string,
      path: string,
      value: unknown,
      key = randomUUID(),
      credential = token,
    ) =>
      fetch(`${target}/api/v1/${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${credential}`,
          "Idempotency-Key": key,
          Origin: origin,
        },
        body: JSON.stringify(value),
      });
    const stream = async (target: string) => {
      const controller = new AbortController();
      streams.push(controller);
      const response = await fetch(`${target}/api/v1/events`, {
        signal: controller.signal,
      });
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type")!, /text\/event-stream/);
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      return async () => {
        const read = async () => {
          while (true) {
            const end = buffer.indexOf("\n\n");
            if (end >= 0) {
              const event = buffer.slice(0, end);
              buffer = buffer.slice(end + 2);
              const data = event
                .split("\n")
                .find((line) => line.startsWith("data: "));
              if (data) return JSON.parse(data.slice(6));
            } else {
              const next = await reader.read();
              if (next.done) throw new Error("SSE closed unexpectedly");
              buffer += decoder.decode(next.value, { stream: true });
            }
          }
        };
        let timeout: ReturnType<typeof setTimeout>;
        try {
          return await Promise.race([
            read(),
            new Promise<never>((_, reject) => {
              timeout = setTimeout(
                () => reject(new Error("SSE update timeout")),
                5000,
              );
            }),
          ]);
        } finally {
          clearTimeout(timeout!);
        }
      };
    };
    let revision = 0;
    await t.test(
      "empty database stays empty; reads are public and writes require a key",
      async () => {
        assert.deepEqual(await (await fetch(`${first}/api/v1/state`)).json(), {
          state: null,
          revision: 0,
          apiVersion: 1,
        });
        assert.equal(
          (
            await write(
              first,
              "POST",
              "import",
              { state, expectedRevision: 0 },
              randomUUID(),
              "wrong",
            )
          ).status,
          401,
        );
        assert.equal(
          (await write(first, "PUT", "state", { state, expectedRevision: 0 }))
            .status,
          409,
        );
        assert.equal(
          (
            await fetch(`${first}/api/v1/state`, {
              headers: { Origin: "https://untrusted.example" },
            })
          ).status,
          403,
        );
      },
    );
    await t.test(
      "imports a full historical state without changing IDs or unknown fields",
      async () => {
        const directory = await mkdtemp(join(tmpdir(), "poker-api-import-"));
        try {
          const file = join(directory, "source.json");
          const raw = JSON.stringify({ state, revision: 123, apiVersion: 6 });
          await writeFile(file, raw);
          const execute = promisify(execFile);
          const args = [
            "--experimental-strip-types",
            "server/transfer.ts",
            "import",
            "--file",
            file,
          ];
          const dryRun = await execute(process.execPath, args);
          assert.match(dryRun.stdout, /Dry run only/);
          assert.equal(
            (await (await fetch(`${first}/api/v1/state`)).json()).state,
            null,
          );
          const appliedArgs = [
            ...args,
            "--url",
            first,
            "--apply",
            "--backup-dir",
            join(directory, "backups"),
          ];
          const imported = await execute(process.execPath, appliedArgs, {
            env: { ...process.env, POKER_ADMIN_TOKEN: token },
          });
          assert.match(imported.stdout, /Imported and verified revision 1/);
          const files = await readdir(join(directory, "backups"));
          assert.equal(
            await readFile(join(directory, "backups", files[0]!), "utf8"),
            raw,
          );
          const retried = await execute(process.execPath, appliedArgs, {
            env: { ...process.env, POKER_ADMIN_TOKEN: token },
          });
          assert.match(retried.stdout, /Imported and verified revision 1/);
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
        revision = 1;
        assert.deepEqual(
          (await (await fetch(`${first}/api/v1/state`)).json()).state,
          state,
        );
        assert.equal(
          (
            await write(first, "POST", "import", {
              state,
              expectedRevision: revision,
            })
          ).status,
          409,
        );
      },
    );
    await t.test(
      "SSE receives a current snapshot, including on another API instance",
      async () => {
        const next = await stream(second);
        assert.equal((await next()).revision, revision);
        state.players[0]!.name = "Обновлено через API";
        const response = await write(first, "PUT", "state", {
          state,
          expectedRevision: revision,
        });
        assert.equal(response.status, 200);
        revision = (await response.json()).revision;
        const event = await next();
        assert.equal(event.revision, revision);
        assert.deepEqual(event.state, state);
      },
    );
    await t.test(
      "identical retries return the original result and create one revision",
      async () => {
        const key = randomUUID();
        const input = { state, expectedRevision: revision };
        const accepted = await write(first, "PUT", "state", input, key);
        const saved = await accepted.json();
        assert.equal(accepted.status, 200);
        const retry = await write(second, "PUT", "state", input, key);
        assert.equal(retry.status, 200);
        assert.deepEqual(await retry.json(), saved);
        const reused = await write(
          first,
          "PUT",
          "state",
          { ...input, expectedRevision: saved.revision },
          key,
        );
        assert.equal(reused.status, 409);
        revision = saved.revision;
      },
    );
    await t.test(
      "simultaneous writers cannot overwrite each other",
      async () => {
        const a = structuredClone(state),
          b = structuredClone(state);
        a.players[0]!.name = "Первый";
        b.players[0]!.name = "Второй";
        const results = await Promise.all([
          write(first, "PUT", "state", {
            state: a,
            expectedRevision: revision,
          }),
          write(second, "PUT", "state", {
            state: b,
            expectedRevision: revision,
          }),
        ]);
        assert.deepEqual(
          results.map((result) => result.status).sort(),
          [200, 409],
        );
        const current = await (await fetch(`${first}/api/v1/state`)).json();
        assert.equal(current.revision, revision + 1);
        revision = current.revision;
        Object.assign(state, current.state);
      },
    );
    await t.test(
      "rejects malformed or partial snapshots without changing stored history",
      async () => {
        assert.equal(
          (
            await write(first, "PUT", "state", {
              state: { players: [], tournaments: [{}] },
              expectedRevision: revision,
            })
          ).status,
          400,
        );
        const broken = structuredClone(state);
        broken.tournaments[0]!.participantIds.push("missing-player");
        assert.equal(
          (
            await write(first, "PUT", "state", {
              state: broken,
              expectedRevision: revision,
            })
          ).status,
          400,
        );
        const current = await (await fetch(`${first}/api/v1/state`)).json();
        assert.equal(current.revision, revision);
        assert.deepEqual(current.state, state);
      },
    );
    await t.test(
      "new process and reconnected SSE restore the latest committed version",
      async () => {
        const restarted = await start();
        assert.deepEqual(
          (await (await fetch(`${restarted}/api/v1/state`)).json()).state,
          state,
        );
        const next = await stream(restarted);
        const current = await next();
        assert.equal(current.revision, revision);
        assert.deepEqual(current.state, state);
        const history = await admin.query(
          `SELECT revision, state FROM ${schema}.poker_revisions ORDER BY revision`,
        );
        assert.equal(history.rows.length, revision);
        assert.equal(
          history.rows[0].state.tournaments.at(-1).hands.length,
          historical.hands.length,
        );
      },
    );
  },
);
