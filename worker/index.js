// Cloudflare Worker: serves the app from /public and keeps the save in D1.
// Same API as server.js (local version):
//   GET /api/state  -> { rev, state }
//   PUT /api/state  <- { rev, state }  -> 200 { rev }  |  409 { rev, state } if another device saved first
// Every /api request needs "Authorization: Bearer <APP_KEY>" (APP_KEY is a Worker secret).

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS saves (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, data TEXT NOT NULL, updated TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS backups (day TEXT PRIMARY KEY, data TEXT NOT NULL)",
];
const MAX_BODY = 2_000_000;
const KEEP_BACKUPS = 30;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

async function sameSecret(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}

let schemaReady = false;
async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((q) => db.prepare(q)));
  schemaReady = true;
}

async function current(db) {
  const row = await db.prepare("SELECT rev, data FROM saves WHERE id = 'main'").first();
  return row ? { rev: row.rev, state: JSON.parse(row.data) } : { rev: 0, state: null };
}

async function handleApi(req, env) {
  if (!env.APP_KEY) return json({ error: "APP_KEY secret is not set on the Worker" }, 500);
  const auth = req.headers.get("Authorization") || "";
  if (!(await sameSecret(auth, `Bearer ${env.APP_KEY}`))) return json({ error: "unauthorized" }, 401);

  const db = env.DB;
  await ensureSchema(db);

  if (req.method === "GET") return json(await current(db));

  if (req.method === "PUT") {
    const text = await req.text();
    if (text.length > MAX_BODY) return json({ error: "save too large" }, 413);
    let body;
    try { body = JSON.parse(text); } catch { return json({ error: "invalid JSON" }, 400); }
    const { rev, state } = body || {};
    if (!Number.isInteger(rev) || !state || typeof state !== "object" || !state.nodes || !state.days) {
      return json({ error: "not a save" }, 400);
    }

    const data = JSON.stringify(state);
    const now = new Date().toISOString();
    // Only write if nobody else saved since this device loaded (rev matches).
    const result = rev === 0
      ? await db.prepare("INSERT INTO saves (id, rev, data, updated) VALUES ('main', 1, ?, ?) ON CONFLICT(id) DO NOTHING")
          .bind(data, now).run()
      : await db.prepare("UPDATE saves SET rev = rev + 1, data = ?, updated = ? WHERE id = 'main' AND rev = ?")
          .bind(data, now, rev).run();
    if (!result.meta.changes) return json(await current(db), 409);

    // One backup per day (UTC), keep the last 30.
    await db.batch([
      db.prepare("INSERT INTO backups (day, data) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET data = excluded.data")
        .bind(now.slice(0, 10), data),
      db.prepare("DELETE FROM backups WHERE day NOT IN (SELECT day FROM backups ORDER BY day DESC LIMIT ?)")
        .bind(KEEP_BACKUPS),
    ]);
    return json({ rev: rev + 1 });
  }

  return json({ error: "method not allowed" }, 405);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/api/state") return handleApi(req, env);
    if (url.pathname.startsWith("/api/")) return json({ error: "not found" }, 404);
    return env.ASSETS.fetch(req);
  },
};
