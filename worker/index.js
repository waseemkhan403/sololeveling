// Cloudflare Worker: serves the app from /public and keeps the save in D1.
// Same API as server.js (local version):
//   GET /api/state  -> { rev, state }
//   PUT /api/state  <- { rev, state }  -> 200 { rev }  |  409 { rev, state } if another device saved first
// Every /api request needs "Authorization: Bearer <APP_KEY>" (APP_KEY is a Worker secret), except the two
// public push helpers below.
//
// Push notifications (Pomodoro end alerts):
//   GET  /api/push/key          -> { key }  VAPID public key (public)
//   GET  /api/push/message      -> { title, body }  text of the latest alert, read by public/sw.js (public)
//   POST /api/push/subscribe    <- { subscription }   (auth)
//   POST /api/push/unsubscribe  <- { endpoint }       (auth)
// A cron trigger runs every minute: if the saved Pomodoro phase has ended, every subscribed device gets
// an (empty) push, and the service worker shows the notification. VAPID_JWK is a Worker secret.
//
// AI tests (auth): POST /api/test/new and /api/test/grade, see ai-test.mjs. ANTHROPIC_API_KEY is a Worker secret.
import { handleTest } from "./ai-test.mjs";

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS saves (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, data TEXT NOT NULL, updated TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS backups (day TEXT PRIMARY KEY, data TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, sub TEXT NOT NULL, created TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS push_sent (k TEXT PRIMARY KEY, ts INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS push_msg (id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, ts INTEGER NOT NULL)",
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

/* ---------------- web push (VAPID, no payload) ---------------- */
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const vapidJwk = (env) => JSON.parse(env.VAPID_JWK);
function vapidPublicKey(env) {
  const { x, y } = vapidJwk(env);
  const raw = new Uint8Array(65);
  raw[0] = 4; raw.set(unb64url(x), 1); raw.set(unb64url(y), 33);
  return b64url(raw);
}
async function vapidAuth(env, endpoint, origin) {
  const key = await crypto.subtle.importKey("jwk", { ...vapidJwk(env), ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: origin })}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned));
  return `vapid t=${unsigned}.${b64url(sig)}, k=${vapidPublicKey(env)}`;
}
async function sendPushAll(env, origin) {
  const db = env.DB;
  const { results } = await db.prepare("SELECT endpoint FROM push_subs").all();
  let sent = 0;
  for (const { endpoint } of results) {
    try {
      const r = await fetch(endpoint, { method: "POST", headers: { TTL: "900", Urgency: "high", Authorization: await vapidAuth(env, endpoint, origin), "Content-Length": "0" } });
      if (r.status === 404 || r.status === 410) await db.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(endpoint).run();
      else if (r.ok) sent++;
    } catch { /* try again next time */ }
  }
  return sent;
}

// Runs every minute (cron). Sends one alert per finished Pomodoro phase.
async function checkPomodoro(env) {
  if (!env.VAPID_JWK) return;
  const db = env.DB;
  await ensureSchema(db);
  const { state: S } = await current(db);
  const p = S?.pomo;
  if (!p?.running || !p.start || !p.dur || Date.now() < p.start + p.dur) return;
  const key = `${p.phase}:${p.start}`;
  const fresh = await db.prepare("INSERT INTO push_sent (k, ts) VALUES (?, ?) ON CONFLICT(k) DO NOTHING").bind(key, Date.now()).run();
  if (!fresh.meta.changes) return; // already sent
  const st = S.settings || {};
  let title, body;
  if (p.phase === "focus") {
    const long = (p.done || 0) + 1 >= (st.longEvery || 4);
    title = "👒 Focus session complete!";
    body = `Time for a ${long ? st.longMin || 15 : st.shortMin || 5}-minute ${long ? "long break. You earned it" : "break"}.`;
  } else {
    title = "☕ Break's over";
    body = `Ready for the next ${st.focusMin || 25}-minute focus session?`;
  }
  await db.batch([
    db.prepare("INSERT INTO push_msg (id, title, body, ts) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title = excluded.title, body = excluded.body, ts = excluded.ts").bind(title, body, Date.now()),
    db.prepare("DELETE FROM push_sent WHERE ts < ?").bind(Date.now() - 3 * 864e5),
  ]);
  await sendPushAll(env, env.SITE_URL || "https://sololeveling.waseemwhack.workers.dev");
}

async function handlePush(req, env, path) {
  if (!env.VAPID_JWK) return json({ error: "VAPID_JWK secret is not set on the Worker" }, 501);
  const db = env.DB;
  await ensureSchema(db);
  if (path === "key") return json({ key: vapidPublicKey(env) });
  if (path === "message") {
    const row = await db.prepare("SELECT title, body FROM push_msg WHERE id = 1").first();
    return json(row || { title: "⏰ Study Quest", body: "Your timer has finished." });
  }
  // the rest needs the passphrase
  if (!(await sameSecret(req.headers.get("Authorization") || "", `Bearer ${env.APP_KEY}`))) return json({ error: "unauthorized" }, 401);
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  let body;
  try { body = await req.json(); } catch { return json({ error: "invalid JSON" }, 400); }
  if (path === "subscribe") {
    const sub = body?.subscription;
    if (!sub?.endpoint || !/^https:\/\//.test(sub.endpoint)) return json({ error: "bad subscription" }, 400);
    await db.prepare("INSERT INTO push_subs (endpoint, sub, created) VALUES (?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET sub = excluded.sub")
      .bind(sub.endpoint, JSON.stringify(sub), new Date().toISOString()).run();
    return json({ ok: true });
  }
  if (path === "unsubscribe") {
    await db.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(String(body?.endpoint || "")).run();
    return json({ ok: true });
  }
  return json({ error: "not found" }, 404);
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

// AI tests (see ai-test.mjs). Needs the passphrase like the save API, so nobody else can spend the API credit.
async function handleTestApi(req, env, path) {
  if (!env.APP_KEY) return json({ error: "APP_KEY secret is not set on the Worker" }, 500);
  if (!(await sameSecret(req.headers.get("Authorization") || "", `Bearer ${env.APP_KEY}`))) return json({ error: "unauthorized" }, 401);
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const text = await req.text();
  if (text.length > 100_000) return json({ error: "request too large" }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: "invalid JSON" }, 400); }
  const r = await handleTest(path, body, env);
  return json(r.body, r.status);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/api/state") return handleApi(req, env);
    const push = url.pathname.match(/^\/api\/push\/(key|message|subscribe|unsubscribe)$/);
    if (push) return handlePush(req, env, push[1]);
    const test = url.pathname.match(/^\/api\/test\/(new|grade)$/);
    if (test) return handleTestApi(req, env, test[1]);
    if (url.pathname.startsWith("/api/")) return json({ error: "not found" }, 404);
    return env.ASSETS.fetch(req);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(checkPomodoro(env));
  },
};
