import { createHash, timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { z } from "zod";

import { pokerStateSchema, type StateSnapshot } from "../shared/pokerState.ts";
import { ApiError, type StateStore } from "./store.ts";

const maxBodyBytes = 10 * 1024 * 1024;
const writeSchema = z.object({
  expectedRevision: z.number().int().nonnegative(),
  state: pokerStateSchema,
});
const requestIdSchema = z.uuid();

const readJson = async (request: IncomingMessage): Promise<unknown> => {
  if (
    request.headers["content-type"]?.split(";")[0]?.trim() !==
    "application/json"
  )
    throw new ApiError(415, "content_type", "Ожидается application/json.");
  if (Number(request.headers["content-length"]) > maxBodyBytes) {
    request.resume();
    throw new ApiError(413, "body_too_large", "Размер данных превышает 10 МБ.");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= maxBodyBytes) chunks.push(chunk);
  }
  if (size > maxBodyBytes)
    throw new ApiError(413, "body_too_large", "Размер данных превышает 10 МБ.");
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ApiError(400, "invalid_json", "Некорректный JSON.");
  }
};

export const createApiServer = async (options: {
  store: StateStore;
  adminToken: string;
  origins: string[];
  heartbeatMs?: number;
}) => {
  if (options.adminToken.length < 32)
    throw new Error("POKER_ADMIN_TOKEN must contain at least 32 characters");
  const tokenHash = createHash("sha256").update(options.adminToken).digest();
  const clients = new Map<ServerResponse, number>();
  const push = (response: ServerResponse, value: StateSnapshot) => {
    if (response.destroyed || value.revision <= (clients.get(response) ?? -1))
      return;
    // Disconnect a stalled reader before an unbounded queue can accumulate.
    if (response.writableLength > maxBodyBytes * 2) {
      response.destroy();
      return;
    }
    clients.set(response, value.revision);
    response.write(
      `id: ${value.revision}\nevent: state\ndata: ${JSON.stringify(value)}\n\n`,
    );
  };
  const broadcast = (value: StateSnapshot) => {
    for (const response of clients.keys()) push(response, value);
  };
  const refresh = async () => {
    try {
      broadcast(await options.store.read());
    } catch {
      for (const response of clients.keys()) response.destroy();
    }
  };
  const stopWatching = await options.store.watch(() => void refresh());
  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const json = (status: number, value: unknown) => {
      response.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
      });
      response.end(JSON.stringify(value));
    };
    try {
      const origin = request.headers.origin;
      if (origin && !options.origins.includes(origin))
        throw new ApiError(
          403,
          "origin_not_allowed",
          "Этот адрес сайта не разрешён.",
        );
      if (origin) {
        response.setHeader("Access-Control-Allow-Origin", origin);
        response.setHeader("Vary", "Origin");
      }
      if (request.method === "OPTIONS") {
        response.writeHead(204, {
          "Access-Control-Allow-Methods": "GET, PUT, POST, OPTIONS",
          "Access-Control-Allow-Headers":
            "Authorization, Content-Type, Idempotency-Key, Last-Event-ID",
          "Access-Control-Max-Age": "600",
        });
        response.end();
        return;
      }
      const path = new URL(request.url ?? "/", "http://api.local").pathname;
      if (request.method === "GET" && path === "/health") {
        await options.store.read();
        json(200, { ok: true });
        return;
      }
      if (request.method === "GET" && path === "/api/v1/state") {
        json(200, await options.store.read());
        return;
      }
      if (request.method === "GET" && path === "/api/v1/events") {
        response.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "X-Accel-Buffering": "no",
          Connection: "keep-alive",
        });
        response.flushHeaders();
        response.write("retry: 2000\n\n");
        clients.set(response, -1);
        response.on("close", () => clients.delete(response));
        // Register before read, and send full snapshots on reconnect: no replay gap.
        push(response, await options.store.read());
        return;
      }
      const isAuth = request.method === "POST" && path === "/api/v1/auth";
      const isWrite = request.method === "PUT" && path === "/api/v1/state";
      const isImport = request.method === "POST" && path === "/api/v1/import";
      if (!isAuth && !isWrite && !isImport)
        throw new ApiError(404, "not_found", "Маршрут не найден.");
      const authorization = request.headers.authorization;
      const supplied = authorization?.startsWith("Bearer ")
        ? authorization.slice(7)
        : "";
      if (
        !timingSafeEqual(
          tokenHash,
          createHash("sha256").update(supplied).digest(),
        )
      )
        throw new ApiError(
          401,
          "unauthorized",
          "Неверный ключ администратора.",
        );
      if (isAuth) {
        json(200, { ok: true });
        return;
      }
      const requestId = requestIdSchema.parse(
        request.headers["idempotency-key"],
      );
      const input = writeSchema.parse(await readJson(request));
      const saved = await options.store.write({
        ...input,
        requestId,
        source: isImport ? "import" : "app",
      });
      broadcast(saved); // Send only after COMMIT; LISTEN also updates other instances.
      json(200, saved);
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      if (error instanceof ApiError)
        json(error.status, { error: error.message, code: error.code });
      else if (error instanceof z.ZodError)
        json(400, {
          error: "Некорректная структура данных.",
          code: "validation_error",
          issues: error.issues.map(({ path, message }) => ({ path, message })),
        });
      else {
        console.error("Poker API request failed");
        json(503, {
          error: "Хранилище временно недоступно.",
          code: "storage_unavailable",
        });
      }
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  const heartbeat = setInterval(() => {
    for (const response of clients.keys()) {
      if (response.writableLength > maxBodyBytes * 2) response.destroy();
      else response.write(": heartbeat\n\n");
    }
  }, options.heartbeatMs ?? 15000);
  heartbeat.unref();
  return {
    server,
    async close() {
      clearInterval(heartbeat);
      for (const response of clients.keys()) response.end();
      await stopWatching();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      await options.store.close();
    },
  };
};
