import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { parseArgs } from "node:util";

import {
  parsePokerState,
  stableSerialize,
  stateSnapshotSchema,
} from "../shared/pokerState.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    file: { type: "string" },
    url: { type: "string" },
    out: { type: "string" },
    apply: { type: "boolean", default: false },
    "backup-dir": { type: "string", default: "backups" },
  },
});
const saveNewFile = async (path: string, value: string) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, value, { flag: "wx", mode: 0o600 });
};
const mode = positionals[0];
if (mode === "export-google") {
  if (!values.url || !values.out)
    throw new Error(
      "Use --url GOOGLE_APPS_SCRIPT_URL --out backups/google-export.json",
    );
  const source = new URL(values.url);
  if (
    source.protocol !== "https:" ||
    source.hostname !== "script.google.com" ||
    !/^\/macros\/s\/[^/]+\/exec$/.test(source.pathname)
  )
    throw new Error("Expected a Google Apps Script HTTPS /exec URL");
  const callback = "pokerMigrationExport";
  source.searchParams.set("action", "read");
  source.searchParams.set("callback", callback);
  const response = await fetch(source, { signal: AbortSignal.timeout(60000) });
  if (!response.ok)
    throw new Error(`Google export failed: HTTP ${response.status}`);
  const raw = await response.text();
  const match = raw.trim().match(/^pokerMigrationExport\(([\s\S]*)\);?$/);
  const envelope = JSON.parse(match ? match[1]! : raw);
  if (!envelope.ok || !envelope.state)
    throw new Error("Google did not return a saved state");
  // Preserve the exact response separately, even if a historical state needs repair.
  const output = resolve(values.out);
  await saveNewFile(
    output,
    JSON.stringify(
      { ...envelope, exportedAt: new Date().toISOString() },
      null,
      2,
    ),
  );
  parsePokerState(envelope.state);
  console.log(
    `Read-only export saved: ${output}; revision ${envelope.revision}`,
  );
} else if (mode === "import") {
  if (!values.file)
    throw new Error(
      "Use --file backups/google-export.json [--url http://localhost:3001 --apply]",
    );
  const raw = await readFile(values.file, "utf8");
  const parsed = JSON.parse(raw);
  const state = parsePokerState(parsed.state ?? parsed);
  const hash = createHash("sha256")
    .update(stableSerialize(state))
    .digest("hex");
  console.log(
    `Validated: ${state.players.length} players; ${state.tournaments.length} tournaments; ${state.tournaments.reduce((count, item) => count + item.hands.length, 0)} hands; SHA256 ${hash}`,
  );
  if (!values.apply)
    console.log(
      "Dry run only. Add --url API_URL --apply to import into an empty database.",
    );
  else {
    const token = process.env.POKER_ADMIN_TOKEN;
    if (!token || !values.url)
      throw new Error("POKER_ADMIN_TOKEN and --url are required for --apply");
    const base = new URL(values.url);
    if (
      !["http:", "https:"].includes(base.protocol) ||
      base.username ||
      base.password ||
      base.search ||
      base.hash
    )
      throw new Error(
        "Expected an HTTP(S) API URL without credentials or parameters",
      );
    const backup = resolve(
      values["backup-dir"]!,
      `pre-import-${Date.now()}-${hash.slice(0, 12)}.json`,
    );
    await saveNewFile(backup, raw);
    // Same file => same request ID, so a timed-out import can be retried safely.
    const uuid = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    const response = await fetch(
      `${base.href.replace(/\/+$/, "")}/api/v1/import`,
      {
        method: "POST",
        signal: AbortSignal.timeout(30000),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": uuid,
        },
        body: JSON.stringify({ state, expectedRevision: 0 }),
      },
    );
    const body = await response.json();
    if (!response.ok)
      throw new Error(
        (body as { error?: string }).error ??
          `Import failed: HTTP ${response.status}`,
      );
    const result = stateSnapshotSchema.parse(body);
    if (stableSerialize(result.state) !== stableSerialize(state))
      throw new Error("Server import response differs from the original");
    const verification = await fetch(
      `${base.href.replace(/\/+$/, "")}/api/v1/state`,
      { cache: "no-store", signal: AbortSignal.timeout(15000) },
    );
    if (!verification.ok)
      throw new Error(
        `Import accepted, but verification failed: HTTP ${verification.status}. Keep the backup and retry verification.`,
      );
    const current = stateSnapshotSchema.parse(await verification.json());
    if (
      current.revision !== result.revision ||
      stableSerialize(current.state) !== stableSerialize(state)
    )
      throw new Error(
        "Import was accepted, but the current server state differs. Check subsequent writes; do not overwrite the database.",
      );
    console.log(
      `Imported and verified revision ${result.revision}. Original file retained at ${backup}`,
    );
  }
} else throw new Error("Choose export-google or import");
