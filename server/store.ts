import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";

import type { DemoState } from "../src/domain/types.ts";
import { stableSerialize, type StateSnapshot } from "../shared/pokerState.ts";

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface StateWrite {
  state: DemoState;
  expectedRevision: number;
  requestId: string;
  source: "app" | "import";
}

export interface StateStore {
  read(): Promise<StateSnapshot>;
  write(input: StateWrite): Promise<StateSnapshot>;
  watch(onChange: () => void): Promise<() => Promise<void>>;
  close(): Promise<void>;
}

export const requestHash = (input: StateWrite) =>
  createHash("sha256")
    .update(
      stableSerialize({
        state: input.state,
        expectedRevision: input.expectedRevision,
        source: input.source,
      }),
    )
    .digest("hex");

export const createPostgresStore = async (
  connectionString: string,
): Promise<StateStore> => {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  pool.on("error", () => console.error("PostgreSQL connection error"));
  try {
    await pool.query(
      await readFile(new URL("./schema.sql", import.meta.url), "utf8"),
    );
  } catch (error) {
    await pool.end();
    throw error;
  }
  const snapshot = (row: {
    state: DemoState | null;
    revision: number;
  }): StateSnapshot => ({
    state: row.state,
    revision: row.revision,
    apiVersion: 1,
  });
  return {
    async read() {
      const result = await pool.query(
        "SELECT state, revision FROM poker_state WHERE id = 1",
      );
      return snapshot(result.rows[0]);
    },
    async write(input) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const head = await client.query(
          "SELECT revision, state FROM poker_state WHERE id = 1 FOR UPDATE",
        );
        const hash = requestHash(input);
        const retry = await client.query(
          "SELECT revision, state, request_hash FROM poker_revisions WHERE request_id = $1",
          [input.requestId],
        );
        if (retry.rows[0]) {
          if (retry.rows[0].request_hash !== hash)
            throw new ApiError(
              409,
              "request_reused",
              "Этот идентификатор запроса уже использован для других данных.",
            );
          await client.query("COMMIT");
          return snapshot(retry.rows[0]);
        }
        if (head.rows[0].revision !== input.expectedRevision)
          throw new ApiError(
            409,
            "revision_conflict",
            "На сервере есть новые изменения. Загрузите их перед записью.",
          );
        if (input.source === "import" && head.rows[0].state !== null)
          throw new ApiError(
            409,
            "already_initialized",
            "Импорт разрешён только в пустую базу.",
          );
        if (input.source === "app" && head.rows[0].state === null)
          throw new ApiError(
            409,
            "import_required",
            "Сначала импортируйте сохранённые данные.",
          );
        const revision = head.rows[0].revision + 1;
        const json = JSON.stringify(input.state);
        await client.query(
          "INSERT INTO poker_revisions (revision, request_id, request_hash, source, state) VALUES ($1, $2, $3, $4, $5::jsonb)",
          [revision, input.requestId, hash, input.source, json],
        );
        await client.query(
          "UPDATE poker_state SET state = $1::jsonb, revision = $2, updated_at = now() WHERE id = 1",
          [json, revision],
        );
        await client.query("SELECT pg_notify('poker_state_changed', $1)", [
          String(revision),
        ]);
        await client.query("COMMIT");
        return { state: input.state, revision, apiVersion: 1 };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    async watch(onChange) {
      let stopped = false;
      let listener: pg.Client | undefined;
      let retry: ReturnType<typeof setTimeout> | undefined;
      const connect = async () => {
        const next = new pg.Client({
          connectionString,
          connectionTimeoutMillis: 5000,
        });
        listener = next;
        let failed = false;
        const reconnect = () => {
          if (failed || stopped) return;
          failed = true;
          void next.end().catch(() => {});
          retry = setTimeout(() => void connect().catch(reconnect), 1000);
        };
        next.on("error", reconnect);
        next.on("end", reconnect);
        next.on("notification", onChange);
        try {
          await next.connect();
          if (stopped) {
            await next.end();
            return;
          }
          await next.query("LISTEN poker_state_changed");
          onChange(); // Resynchronize after a dropped LISTEN connection.
        } catch {
          reconnect();
        }
      };
      await connect();
      return async () => {
        stopped = true;
        if (retry) clearTimeout(retry);
        await listener?.end().catch(() => {});
      };
    },
    async close() {
      await pool.end();
    },
  };
};
