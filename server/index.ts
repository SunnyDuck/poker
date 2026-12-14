import { createApiServer } from "./app.ts";
import { createPostgresStore } from "./store.ts";

const connectionString = process.env.DATABASE_URL;
const adminToken = process.env.POKER_ADMIN_TOKEN ?? "";
if (!connectionString) throw new Error("DATABASE_URL is required");
if (adminToken.length < 32)
  throw new Error(
    "Set POKER_ADMIN_TOKEN to a random secret of at least 32 characters",
  );
const store = await createPostgresStore(connectionString);
const app = await createApiServer({
  store,
  adminToken,
  origins: (process.env.POKER_ALLOWED_ORIGINS ?? "http://localhost:5173")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean),
});
const port = Number(process.env.PORT ?? 3001);
app.server.listen(port, process.env.HOST ?? "127.0.0.1", () =>
  console.log(`Poker API listening on port ${port}`),
);
let closing = false;
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    const timeout = setTimeout(() => process.exit(1), 10000);
    timeout.unref();
    void app.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
