import { createPostgresStore } from "./store.ts";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const store = await createPostgresStore(process.env.DATABASE_URL);
await store.close();
console.log("PostgreSQL schema is ready. Existing state was preserved.");
