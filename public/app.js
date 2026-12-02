"use strict";
/* ============================================================
   UPSC Study Quest
   XP  -> from finishing subtopics + passing checkpoints (drives level 1-100)
          Each subject's max XP comes from its exam marks (see syllabus.js).
   Coins  -> from study hours, finished topics, daily quests and revisions (spent in the shop)
   ============================================================ */

const CP_EVERY = 4;                      // a checkpoint after every 4 topics
const RUST_DAYS = [7, 21, 45, 90, 180];  // revision intervals (days) after each revision
const RUST_KEEP = 0.75;                  // rusty subtopics keep 75% of their XP until revised
const XP_PER_MARK = 10;                  // 1 exam mark = 10 XP
const PRELIMS_BOOST = 3;                 // Prelims XP x3: it's her first exam, so it should feel rewarding
const CP_SHARE = 0.1;                    // 10% of a subject's XP goes to its checkpoints (the boss counts double)
const XP_PER_SUBJECT_LEVEL = 100;        // subject levels: 1 level per 100 XP of that subject

const RANKS = [
  [1, "Wandering Aspirant"], [5, "Ink-Stained Novice"], [10, "Scroll Seeker"],
  [20, "Apprentice Scholar"], [30, "Keeper of Records"], [40, "Knight of the Realm"],
  [50, "Sage of the Middle Path"], [60, "Warden of the Republic"], [70, "High Strategist"],
  [80, "Grand Archivist"], [90, "Lord of the Syllabus"], [100, "The Sovereign Scholar"],
];

/* ---------------- dates ---------------- */
const pad = (n) => String(n).padStart(2, "0");
const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => fmt(new Date());
const parseD = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseD(s); d.setDate(d.getDate() + n); return fmt(d); };
const diffDays = (a, b) => {
  const [y1, m1, d1] = a.split("-").map(Number), [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 864e5);
};
const niceDate = (s) => parseD(s).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const hrs = (h) => (Math.round(h * 10) / 10).toFixed(1);
const uid = () => Math.random().toString(36).slice(2, 9);
// first line of a topic, cut to n characters
const short = (text, n) => { const s = text.split("\n")[0]; return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const fmtXP = (x) => Math.round(x).toLocaleString();

/* ---------------- world model from syllabus ----------------
   ids: topic  <world>-t<n>      official subtopic  <topic>-s<n>
        custom subtopic <topic>~<random>   checkpoint <world>-cp<n>   boss <world>-boss
   A topic with no official subtopics has one part: the topic itself (<topic>-s1). */
const WORLDS = [];
const WORLD_BY_ID = {};
const NODE_BY_ID = {};
const PART_BY_ID = {};
for (const saga of window.SYLLABUS) {
  for (const w of saga.worlds) {
    const xp = w.marks * XP_PER_MARK * (saga.id === "prelims" ? PRELIMS_BOOST : 1);
    const topics = w.topics.map(([text, subs], i) => {
      const id = `${w.id}-t${i + 1}`;
      const parts = (subs.length ? subs : [text]).map((s, j) => ({ id: `${id}-s${j + 1}`, num: j + 1, text: s, topicId: id }));
      return { id, kind: "topic", num: i + 1, text, parts, single: !subs.length };
    });
    const segCount = topics.length <= 5 ? 1 : Math.ceil(topics.length / CP_EVERY);
    const cpUnit = (xp * CP_SHARE) / (segCount + 1); // each checkpoint 1 unit, boss 2 units
    topics.forEach((t) => (t.xp = (xp * (1 - CP_SHARE)) / topics.length));
    const nodes = [];
    for (let s = 0; s < segCount; s++) {
      const chunk = segCount === 1 ? topics : topics.slice(s * CP_EVERY, (s + 1) * CP_EVERY);
      chunk.forEach((t) => { t.seg = s; nodes.push(t); });
      const last = s === segCount - 1;
      nodes.push({
        id: last ? `${w.id}-boss` : `${w.id}-cp${s + 1}`,
        kind: last ? "boss" : "checkpoint", seg: s,
        text: last ? `Final Boss of ${w.name}` : `Checkpoint ${s + 1}`,
        xp: last ? cpUnit * 2 : cpUnit,
      });
    }
    const world = { ...w, sagaId: saga.id, sagaName: saga.name, nodes, xp, maxLevel: Math.max(1, Math.round(xp / XP_PER_SUBJECT_LEVEL)), boost: saga.id === "prelims" ? PRELIMS_BOOST : 1 };
    WORLDS.push(world);
    WORLD_BY_ID[w.id] = world;
    nodes.forEach((n) => (NODE_BY_ID[n.id] = { node: n, world }));
    topics.forEach((t) => t.parts.forEach((p) => (PART_BY_ID[p.id] = { part: p, topic: t, world })));
  }
}
const TOTAL_XP = WORLDS.reduce((a, w) => a + w.xp, 0);

/* ---------------- state ---------------- */
function defaultState() {
  const t = todayStr();
  return {
    version: 7,
    created: t,
    lastProcessed: addDays(t, -1),
    points: 0,
    lifetimePoints: 0,
    totalRevisions: 0,
    ledger: [],
    purchases: [],
    nodes: {},
    days: {},
    activeWorlds: ["p-polity"], // the worlds she's working on now (any number, any exam)
    pomo: { phase: "focus", running: false, done: 0 }, // Pomodoro timer (see "study timer" below)
    equippedTitle: null,
    seenTitles: null,
    lastLevel: null,
    quests: [
      { id: "q-hours", name: "Study 4 hours", type: "hours", target: 4 },
      { id: "q-rev", name: "Revise one subtopic", type: "revise", target: 1 },
      { id: "q-draw", name: "Practice drawing", type: "check" },
    ],
    rewards: [
      { id: "r1", icon: "📺", name: "1 hour of YouTube / gaming", cost: 100 },
      { id: "r2", icon: "🎬", name: "A movie or a long show session", cost: 200 },
      { id: "r3", icon: "🍕", name: "Treat yourself / eat out", cost: 250 },
      { id: "r4", icon: "🏖️", name: "A full day off", cost: 600 },
    ],
    settings: { passMark: 60, restPerMonth: 4, focusMin: 25, shortMin: 5, longMin: 15, longEvery: 4, coinsPerHour: 25, coinsPerTopic: 100, coinsPerQuest: 20, coinsPerRevision: 20, missedQuestPenalty: 20 },
  };
}

let S = null;
let ui = { view: "map", world: null, node: null, open: null }; // open = topic whose subtopics are shown
let saveTimer = null;

/* ---------------- sync with the server ----------------
   The server keeps a revision number. Each save sends the revision it is based on;
   if another device saved in between, the server answers 409 with its newer copy. */
let rev = 0, saving = false, dirty = false, memKey = "";
const KEY_LS = "sq-key";

function getKey() {
  try { return localStorage.getItem(KEY_LS) || memKey; } catch { return memKey; }
}
function setKey(k) {
  memKey = k;
  try { localStorage.setItem(KEY_LS, k); } catch { /* remembered for this visit only */ }
}
function authHeaders(extra = {}) {
  const k = getKey();
  return k ? { ...extra, Authorization: `Bearer ${k}` } : extra;
}
function adopt(data) {
  S = Object.assign(defaultState(), data || {});
  if (data && !data.version) S.version = 1;
  S.settings = Object.assign(defaultState().settings, S.settings);
  migrate();
}

// v1 -> v2: topics became subtopics (parts). A finished topic marks all its parts finished;
// her own v1 sub-points become custom subtopics. English moved from Scribe's Hall to its own world.
function migrate() {
  if (S.version < 2) migrateV1();
  if (S.version < 3) {
    // v2 -> v3: points became coins with new rules. Drop the old penalty/bonus settings.
    delete S.settings.penaltyPct; delete S.settings.dailyBonus;
    S.quests.forEach((q) => delete q.points);
    // hours already logged and topics already finished count as paid, so nothing is paid twice
    for (const dy of Object.values(S.days)) dy.hourCoins = Math.floor((dy.hours || 0) + 1e-9);
    for (const w of WORLDS) for (const t of w.nodes) if (t.kind === "topic" && topicDone(t)) ns(t.id).coins = S.settings.coinsPerTopic;
    S.version = 3;
  }
  if (S.version < 4) {
    // v3 -> v4: Pomodoro replaces the stopwatch (a running stopwatch is logged), pass mark 60% -> 80%.
    if (S.timer?.start) logTime(S.timer.start, Date.now());
    delete S.timer;
    if (S.settings.passMark === 60) S.settings.passMark = 80;
    S.version = 4;
  }
  if (S.version < 5) {
    // v4 -> v5: daily quests are now study hours, revise one subtopic, practice drawing
    S.quests = S.quests.filter((q) => q.id !== "q-ca" && q.id !== "q-pyq");
    if (!S.quests.some((q) => q.id === "q-draw")) S.quests.push({ id: "q-draw", name: "Practice drawing", type: "check" });
    S.version = 5;
  }
  if (S.version < 6) {
    // v5 -> v6: test pass mark 80% -> 60% (a custom value is kept)
    if (S.settings.passMark === 80) S.settings.passMark = 60;
    S.version = 6;
  }
  if (S.version < 7) {
    // v6 -> v7: several current worlds instead of one (her one current world carries over)
    S.activeWorlds = S.activeWorld && WORLD_BY_ID[S.activeWorld] ? [S.activeWorld] : [];
    delete S.activeWorld;
    S.version = 7;
  }
  S.activeWorlds = (S.activeWorlds || []).filter((id) => WORLD_BY_ID[id]);
}
function migrateV1() {
  const N = S.nodes;
  if (N["m-essay-t2"]) { N["m-eng-t1"] = N["m-essay-t2"]; delete N["m-essay-t2"]; }
  for (const w of WORLDS) for (const t of w.nodes) {
    if (t.kind !== "topic" || !N[t.id]) continue;
    const old = N[t.id];
    const oldSubs = old.subs || [];
    N[t.id] = { custom: oldSubs.map((s) => ({ id: `${t.id}~${s.id}`, name: s.name })) };
    const wasDone = new Set(oldSubs.filter((s) => s.done).map((s) => `${t.id}~${s.id}`));
    for (const p of topicParts(t)) {
      if (!old.done && !wasDone.has(p.id)) continue;
      completePart(t, p, old.doneDate || todayStr());
      if (old.done) Object.assign(N[p.id], { revs: old.revs || 0, lastRev: old.lastRev || null });
    }
  }
  S.version = 2;
}
async function fetchState() {
  const r = await fetch("/api/state", { headers: authHeaders(), cache: "no-store" });
  if (r.status === 401) return { locked: true };
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json(); // { rev, state }
}

function askKey(wrong) {
  return new Promise((resolve) => {
    document.body.classList.add("locked");
    document.getElementById("hud").innerHTML = "";
    document.getElementById("view").innerHTML = `
      <div class="card login">
        <h2>⚔️ Enter the Realm</h2>
        <p class="muted">${wrong ? "That passphrase didn't work. Try again." : "Type your passphrase. This device will remember it."}</p>
        <form id="login-form">
          <input id="login-key" type="password" autocomplete="current-password" placeholder="Passphrase" required>
          <button class="primary wide">Enter</button>
        </form>
      </div>`;
    const input = document.getElementById("login-key");
    input.focus();
    document.getElementById("login-form").addEventListener("submit", (e) => {
      e.preventDefault();
      setKey(input.value.trim());
      document.body.classList.remove("locked");
      resolve();
    });
  });
}

async function load() {
  let res = null;
  try { res = await fetchState(); } catch { /* server unreachable */ }
  if (res?.locked) { await askKey(!!getKey()); return load(); }
  let data = null;
  if (res) { rev = res.rev; data = res.state; }
  else {
    try { data = JSON.parse(localStorage.getItem("sq-backup") || "null"); } catch { /* ignore */ }
    setSync(false);
  }
  adopt(data);
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 250);
}
async function flush() {
  saveTimer = null;
  if (saving) { dirty = true; return; }
  saving = true;
  try { localStorage.setItem("sq-backup", JSON.stringify(S)); } catch { /* ignore */ }
  try {
    const r = await fetch("/api/state", {
      method: "PUT",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ rev, state: S }),
    });
    if (r.ok) { rev = (await r.json()).rev; setSync(true); }
    else if (r.status === 409) {
      const d = await r.json();
      rev = d.rev;
      adopt(d.state);
      render();
      toast("Your other device saved newer progress, so this screen was updated. Redo your last step if it's missing.", "", 7000);
      setSync(true);
    } else if (r.status === 401) setSync(false, "● not saved: wrong passphrase, reload the page");
    else setSync(false);
  } catch { setSync(false); }
  saving = false;
  if (dirty) { dirty = false; flush(); }
}
function setSync(ok, msg) {
  const el = document.getElementById("sync");
  if (el) { el.textContent = ok ? "● saved" : msg || "● not saved: check the connection"; el.className = ok ? "sync ok" : "sync bad"; }
}

// When she switches back to this tab/device, pick up anything saved elsewhere.
async function refreshFromServer() {
  if (!S || saveTimer || saving) return;
  try {
    const res = await fetchState();
    if (res.locked || res.rev <= rev) return;
    rev = res.rev;
    adopt(res.state);
    processMissedDays();
    commit();
  } catch { /* offline: keep what we have */ }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshFromServer(); });
window.addEventListener("focus", refreshFromServer);

/* ---------------- core helpers ---------------- */
const ns = (id) => (S.nodes[id] ||= {});
const day = (d) => (S.days[d] ||= { hours: 0, quests: {}, bonus: false, rest: false });

function addPoints(n, reason) {
  if (!n) return;
  S.points += n;
  if (n > 0) S.lifetimePoints += n;
  S.ledger.unshift({ ts: Date.now(), n, reason });
  if (S.ledger.length > 400) S.ledger.length = 400;
}

function dueDate(id) {
  const st = S.nodes[id];
  if (!st?.done) return null;
  return addDays(st.lastRev || st.doneDate, RUST_DAYS[Math.min(st.revs || 0, RUST_DAYS.length - 1)]);
}
const isRusty = (id) => { const d = dueDate(id); return !!d && d <= todayStr(); };

/* ---- subtopics (parts) ----
   Every topic in a subject is worth the same XP. When a part is finished it locks in an equal share of
   whatever XP the topic still has left: (topic XP - XP already locked) / (parts not yet finished).
   So adding her own subtopic re-splits only the remaining XP. */
function topicParts(t) {
  const custom = (S.nodes[t.id]?.custom || []).map((c) => ({ id: c.id, text: c.name, topicId: t.id, custom: true }));
  return [...t.parts, ...custom];
}
function findPart(id) {
  if (PART_BY_ID[id]) return PART_BY_ID[id];
  if (!id.includes("~")) return null;
  const hit = NODE_BY_ID[id.split("~")[0]];
  const part = hit && topicParts(hit.node).find((p) => p.id === id);
  return part ? { part, topic: hit.node, world: hit.world } : null;
}
const partDone = (id) => !!S.nodes[id]?.done;
const topicDone = (t) => topicParts(t).every((p) => partDone(p.id));
function partWorth(t, p) {
  if (partDone(p.id)) return S.nodes[p.id].xp || 0;
  const parts = topicParts(t);
  const locked = parts.reduce((a, x) => a + (partDone(x.id) ? S.nodes[x.id].xp || 0 : 0), 0);
  return Math.max(0, t.xp - locked) / parts.filter((x) => !partDone(x.id)).length;
}
function completePart(t, p, date = todayStr()) {
  const xp = partWorth(t, p);
  Object.assign(ns(p.id), { done: true, doneDate: date, lastRev: null, revs: 0, xp });
  return xp;
}
function uncompletePart(p) {
  const st = S.nodes[p.id];
  if (st) { st.done = false; delete st.xp; }
}

function segUnlocked(world, seg) {
  if (seg === 0) return true;
  const cp = world.nodes.find((n) => n.kind !== "topic" && n.seg === seg - 1);
  return !!S.nodes[cp.id]?.passed;
}
// topic: locked | open | done | rusty      checkpoint/boss: locked | sealed | open | done
function nodeStatus(world, node) {
  if (!segUnlocked(world, node.seg)) return "locked";
  if (node.kind === "topic") {
    const parts = topicParts(node);
    if (!parts.every((p) => partDone(p.id))) return "open";
    return parts.some((p) => isRusty(p.id)) ? "rusty" : "done";
  }
  if (S.nodes[node.id]?.passed) return "done";
  const ready = world.nodes.every((n) => n.kind !== "topic" || n.seg !== node.seg || topicDone(n));
  return ready ? "open" : "sealed";
}
// part: locked | open | done | rusty
function partStatus(world, topic, p) {
  if (!segUnlocked(world, topic.seg)) return "locked";
  return partDone(p.id) ? (isRusty(p.id) ? "rusty" : "done") : "open";
}

function earnedXP(node) {
  if (node.kind !== "topic") return S.nodes[node.id]?.passed ? node.xp : 0;
  return topicParts(node).reduce((a, p) => {
    if (!partDone(p.id)) return a;
    const xp = S.nodes[p.id].xp || 0;
    return a + (isRusty(p.id) ? xp * RUST_KEEP : xp);
  }, 0);
}

function progress() {
  let earned = 0;
  for (const w of WORLDS) for (const n of w.nodes) earned += earnedXP(n);
  earned = Math.min(earned, TOTAL_XP);
  const level = earned >= TOTAL_XP - 1e-6 ? 100 : 1 + Math.floor((99 * earned) / TOTAL_XP);
  const per = TOTAL_XP / 99;
  const into = level === 100 ? 1 : (earned - (level - 1) * per) / per;
  return { earned, total: TOTAL_XP, level, into };
}
const worldEarned = (w) => w.nodes.reduce((a, n) => a + earnedXP(n), 0);
const worldProgress = (w) => Math.min(1, worldEarned(w) / w.xp);
const worldComplete = (w) => w.nodes.every((n) => (n.kind === "topic" ? topicDone(n) : S.nodes[n.id]?.passed));
// subject level: 1 .. w.maxLevel, scaled by the subject's XP
const worldLevel = (w) => (worldComplete(w) ? w.maxLevel : Math.min(w.maxLevel - 1, 1 + Math.floor((w.maxLevel - 1) * worldProgress(w))) || 1);
const rankFor = (lvl) => RANKS.filter(([l]) => lvl >= l).pop()[1];

/* ---------------- quests & coins ----------------
   Coins (stored as S.points): +coinsPerHour for every full hour studied in a day, +coinsPerTopic when every
   subtopic of a topic is done, +coinsPerQuest per daily quest, +coinsPerRevision per revision
   (once per subtopic per day). Each daily quest missed costs missedQuestPenalty the next day (never below 0). */
const hoursQuest = () => S.quests.find((q) => q.type === "hours");

function setQuest(q, done, d = todayStr()) {
  const dy = day(d);
  if (!!dy.quests[q.id] === done) return;
  if (done) {
    const c = S.settings.coinsPerQuest;
    dy.quests[q.id] = c; // remember what was paid, so undoing takes back the same amount
    addPoints(c, `Quest: ${q.name}`);
    toast(`Quest complete: ${q.name} (+${c} 🪙)`, "gold");
  } else {
    const paid = typeof dy.quests[q.id] === "number" ? dy.quests[q.id] : S.settings.coinsPerQuest;
    delete dy.quests[q.id];
    addPoints(-paid, `Quest undone: ${q.name}`);
  }
}

function syncAutoQuests() {
  const dy = S.days[todayStr()] || { hours: 0 };
  for (const q of S.quests) {
    if (q.type === "hours") setQuest(q, (dy.hours || 0) >= q.target - 1e-9);
    if (q.type === "revise") setQuest(q, (dy.revised || 0) >= (q.target || 1));
  }
}

// Full hours studied -> coins. Kept in step with the day's hours, so removing time takes coins back.
function syncHourCoins() {
  for (const [d, dy] of Object.entries(S.days)) {
    const whole = Math.floor((dy.hours || 0) + 1e-9), paid = dy.hourCoins || 0;
    if (whole === paid) continue;
    addPoints((whole - paid) * S.settings.coinsPerHour, whole > paid ? `Studied ${whole} h on ${niceDate(d)}` : `Study time removed (${niceDate(d)})`);
    if (whole > paid && d === todayStr()) toast(`⏳ ${whole} hour${whole > 1 ? "s" : ""} studied today! +${(whole - paid) * S.settings.coinsPerHour} 🪙`, "gold");
    dy.hourCoins = whole;
  }
}

// A finished topic (every subtopic done) pays once; if it becomes unfinished again, the coins go back.
function syncTopicCoins() {
  for (const w of WORLDS) for (const t of w.nodes) {
    if (t.kind !== "topic") continue;
    const done = topicDone(t), st = S.nodes[t.id];
    if (done && !st?.coins) {
      const c = S.settings.coinsPerTopic;
      ns(t.id).coins = c;
      addPoints(c, `Topic finished: ${short(t.text, 50)}`);
      toast(`Topic finished! +${c} 🪙`, "gold");
    } else if (!done && st?.coins) {
      addPoints(-st.coins, `Topic no longer finished: ${short(t.text, 50)}`);
      delete st.coins;
    }
  }
}

// After a day ends: every daily quest not completed that day costs coins, unless it was a booked rest day.
function processMissedDays() {
  const yesterday = addDays(todayStr(), -1);
  const missed = [];
  for (let d = addDays(S.lastProcessed, 1); d <= yesterday; d = addDays(d, 1)) {
    if (d < S.created) continue;
    const dy = S.days[d];
    if (dy?.rest) continue;
    const n = S.quests.filter((q) => !dy?.quests?.[q.id]).length;
    if (!n) continue;
    const pen = Math.min(Math.max(0, S.points), n * S.settings.missedQuestPenalty);
    addPoints(-pen, `Missed ${n} quest${n > 1 ? "s" : ""} on ${niceDate(d)}`);
    day(d).penalty = pen;
    missed.push(`${niceDate(d)}: ${n} missed, -${pen}`);
  }
  if (S.lastProcessed < yesterday) S.lastProcessed = yesterday;
  if (missed.length) toast(`Missed quests cost you coins. ${missed.join("; ")}`, "bad", 9000);
}

/* ---------------- study timer ---------------- */
function logTime(start, end) {
  let t = start;
  while (t < end) {
    const d = new Date(t);
    const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
    const stop = Math.min(end, next);
    day(fmt(d)).hours += (stop - t) / 36e5;
    t = stop;
  }
}
/* Pomodoro: focus (default 25 min) -> short break (5) -> focus ... a long break (15) after every 4th focus.
   Only focus time counts as study hours, including a focus session she stops early. When a phase ends a
   chime plays and she taps to start the next one; nothing runs on its own. */
const POMO = {
  focus: { label: "Focus", icon: "👒" },
  short: { label: "Short break", icon: "☕" },
  long: { label: "Long break", icon: "🌙" },
};
const pomoLen = (phase) => S.settings[{ focus: "focusMin", short: "shortMin", long: "longMin" }[phase]] * 60000;
const pomoLeft = () => (S.pomo.running ? Math.max(0, S.pomo.start + S.pomo.dur - Date.now()) : pomoLen(S.pomo.phase));
const fmtClock = (ms) => { const s = Math.ceil(ms / 1000); return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`; };
const breakMins = (phase) => S.settings[phase === "long" ? "longMin" : "shortMin"];

function pomoStart() {
  unlockAudio();
  Object.assign(S.pomo, { running: true, start: Date.now(), dur: pomoLen(S.pomo.phase) });
}
// focus stopped early: the minutes so far still count. A break stopped early just ends.
function pomoStop() {
  const p = S.pomo;
  if (p.phase === "focus") logTime(p.start, Date.now());
  S.pomo = { phase: "focus", running: false, done: p.phase === "long" ? 0 : p.done || 0 };
}
// the phase ran out (also catches a phase that ended while the app was closed)
function pomoFinish() {
  const p = S.pomo, mins = Math.round(p.dur / 60000);
  if (p.phase === "focus") {
    logTime(p.start, p.start + p.dur);
    const dy = day(fmt(new Date(p.start + p.dur)));
    dy.pomos = (dy.pomos || 0) + 1;
    const done = (p.done || 0) + 1;
    const next = done >= S.settings.longEvery ? "long" : "short";
    S.pomo = { phase: next, running: false, done };
    pomoAlert("👒 Focus session complete!", `${mins} minutes logged. Time for a ${breakMins(next)}-minute ${next === "long" ? "long break. You earned it" : "break"}.`, next);
  } else {
    S.pomo = { phase: "focus", running: false, done: p.phase === "long" ? 0 : p.done || 0 };
    pomoAlert(`${POMO[p.phase].icon} Break's over`, `Ready for the next ${S.settings.focusMin}-minute focus session?`, "focus");
  }
}

let audioCtx = null;
function unlockAudio() {
  try { audioCtx ||= new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume(); } catch { /* no sound */ }
}
function chime() {
  if (!audioCtx) return;
  const t0 = audioCtx.currentTime;
  [659.25, 783.99, 1046.5].forEach((f, i) => {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain(), t = t0 + i * 0.18;
    o.type = "sine"; o.frequency.value = f;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.25, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
    o.connect(g).connect(audioCtx.destination);
    o.start(t); o.stop(t + 1);
  });
}
function pomoAlert(title, text, next) {
  chime();
  document.querySelector(".pomo-alert")?.remove();
  const el = document.createElement("div");
  el.className = "pomo-alert";
  const startLabel = next === "focus" ? `▶ Start focus (${S.settings.focusMin} min)` : `${POMO[next].icon} Start ${POMO[next].label.toLowerCase()} (${breakMins(next)} min)`;
  el.innerHTML = `<div class="pa-card"><h2>${title}</h2><p>${esc(text)}</p>
    <div class="pa-btns"><button class="primary" data-pa="start">${startLabel}</button>
    ${next !== "focus" ? `<button class="ghost" data-pa="skip">Skip break</button>` : ""}<button class="ghost" data-pa="later">Later</button></div></div>`;
  document.body.appendChild(el);
  el.addEventListener("click", (e) => {
    const a = e.target.dataset?.pa;
    if (!a && e.target !== el) return;
    el.remove();
    if (a === "start") { pomoStart(); commit(); }
    if (a === "skip") actions["pomo-skip"]();
  });
}

/* ---------------- background sound (rain / stream) ----------------
   One sound at a time, looping until she turns it off. Per-device choice (volume kept in localStorage).
   A plain <audio> element, so Android keeps playing it with the screen off or in another app. */
const SOUNDS = {
  rain: { label: "Rain", src: "sounds/rain.wav" },
  stream: { label: "Stream", src: "sounds/stream.wav" },
};
const noise = { on: null, last: "rain", vol: 0.5, cache: {} };
try { const v = localStorage.getItem("sq-noise-vol"); if (v !== null) noise.vol = Math.min(1, Math.max(0, Number(v))); } catch { /* default volume */ }
function setNoise(kind) {
  for (const a of Object.values(noise.cache)) a.pause();
  if (!kind || noise.on === kind) { noise.on = null; return; }
  const a = (noise.cache[kind] ||= Object.assign(new Audio(SOUNDS[kind].src), { loop: true, preload: "auto" }));
  a.volume = noise.vol;
  a.play().catch(() => { noise.on = null; toast("Couldn't start the sound. Tap it again.", "bad"); render(); });
  noise.on = noise.last = kind;
  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: `${SOUNDS[kind].label} sounds`, artist: "UPSC Study Quest" });
      navigator.mediaSession.setActionHandler("pause", () => { setNoise(null); render(); });
      navigator.mediaSession.setActionHandler("play", () => { setNoise(noise.last); render(); });
    } catch { /* media controls not supported */ }
  }
}
document.addEventListener("input", (e) => {
  if (e.target.id !== "noise-vol") return;
  noise.vol = Number(e.target.value);
  for (const a of Object.values(noise.cache)) a.volume = noise.vol;
  try { localStorage.setItem("sq-noise-vol", String(noise.vol)); } catch { /* not remembered */ }
});

/* ---------------- push alerts (Pomodoro end) ----------------
   Always on: when the site opens it asks for notification permission (or, if the browser only allows
   asking after a tap, on her first tap), then subscribes this device. The Worker checks every minute; if a
   focus session or break has ended it pushes to every subscribed device and public/sw.js shows the
   notification. Works on the live site only. */
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const keyBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64.length + 3) % 4)), (c) => c.charCodeAt(0));
let pushBusy = false;
async function ensurePush() {
  if (!pushSupported() || pushBusy) return;
  pushBusy = true;
  try {
    let perm = Notification.permission;
    if (perm === "default") perm = await Notification.requestPermission();
    if (perm !== "granted") return;
    const kr = await fetch("/api/push/key", { cache: "no-store" });
    if (!kr.ok) return; // local test server: no push
    const { key } = await kr.json();
    const reg = await navigator.serviceWorker.register("sw.js");
    await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
    await fetch("/api/push/subscribe", { method: "POST", headers: authHeaders({ "Content-Type": "application/json" }), body: JSON.stringify({ subscription: sub }) });
  } catch { /* try again next time the site opens */ } finally {
    pushBusy = false;
    if (ui.view === "quests") render();
  }
}
// some browsers only show the permission prompt after a tap
document.addEventListener("pointerdown", () => { if (pushSupported() && Notification.permission === "default") ensurePush(); });

/* ---------------- AI tests ("The System") ----------------
   Finishing a subtopic, revising one, and clearing a checkpoint or the boss all need a test, which
   Claude (Haiku) writes and grades on the server (worker/ai-test.mjs). Pass mark: S.settings.passMark.
   - subtopic: 3 MCQ + 2 short. Locked until passed; a fail starts a retest with fresh questions.
   - revision: the same test, but she can close it (the subtopic stays rusty).
   - checkpoint: 6 MCQ + 4 short on its topics; boss: 9 MCQ + 6 short on the whole world, harder. Both locked.
   The open test lives only in this tab, so reloading the page drops it (the user's choice).
   If the AI can't be reached (no key, no credit, offline) the item is marked complete without a test. */
// [MCQs, written answers]. Mains worlds (GS, Essay, English, Anthropology) get descriptive answers only.
const TEST_SIZE = {
  prelims: { sub: [3, 2], rev: [3, 2], cp: [6, 4], boss: [9, 6] },
  mains: { sub: [0, 2], rev: [0, 2], cp: [0, 3], boss: [0, 5] },
};
const examOf = (w) => (w.sagaId === "prelims" ? "prelims" : "mains");
const testCount = (w, kind) => TEST_SIZE[examOf(w)][kind].reduce((a, b) => a + b, 0);
let activeTest = null;

async function testApi(path, body) {
  const r = await fetch(`/api/test/${path}`, { method: "POST", headers: authHeaders({ "Content-Type": "application/json" }), body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}

// syllabus text for a test: the subtopic with its topic, or every topic (with subtopics) a checkpoint covers
function partTestItems(t, p) {
  if (t.single && !p.custom) return [t.text];
  return [`Topic: ${t.text}\n  ${p.custom ? "Her own subtopic" : "Subtopic"}: ${p.text}`];
}
function topicsTestItems(topics) {
  return topics.map((t) => {
    const parts = topicParts(t).filter((p) => !(t.single && !p.custom && p.text === t.text));
    return `Topic ${t.num}: ${t.text}${parts.length ? `\n  Subtopics: ${parts.map((p) => p.text).join("; ")}` : ""}`;
  });
}

function startTest(opts) {
  if (activeTest) return;
  const el = document.createElement("div");
  el.className = "sys-test";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  document.body.appendChild(el);
  activeTest = { ...opts, el, attempt: 0, seen: [] };
  el.addEventListener("click", onTestClick);
  el.addEventListener("input", onTestInput);
  newAttempt();
}

function newAttempt() {
  const T = activeTest;
  T.attempt++;
  Object.assign(T, { phase: "intro", questions: null, answers: {}, results: null, error: null, ready: false });
  drawTest();
  T.loading = testApi("new", { kind: T.kind, exam: T.exam, subject: T.subject, items: T.items, avoid: T.seen })
    .then((d) => {
      if (activeTest !== T) return;
      T.questions = d.questions; T.mock = !!d.mock; T.ready = true;
      T.seen.push(...d.questions.map((q) => q.q));
      if (T.phase === "loading") { T.phase = "questions"; drawTest(); } // still on the intro: "Accept" shows them
    })
    .catch((e) => { if (activeTest === T) { T.phase = "error"; T.error = e.message; drawTest(); } });
}

function closeTest() {
  activeTest?.el.remove();
  activeTest = null;
}

// she answered: MCQs are marked here; written answers go to Claude
async function submitTest() {
  const T = activeTest, qs = T.questions;
  const missing = qs.findIndex((q, i) => q.type === "mcq" && T.answers[i] == null);
  if (missing >= 0) return toast(`Question ${missing + 1} needs an answer.`, "bad");
  const blank = qs.filter((q, i) => q.type === "short" && !String(T.answers[i] || "").trim()).length;
  if (blank && !confirm(`${blank} written answer${blank > 1 ? "s are" : " is"} blank and will score 0. Submit anyway?`)) return;
  T.phase = "grading"; drawTest();
  const results = qs.map((q, i) => (q.type === "mcq" ? { score: Number(T.answers[i]) === q.answer ? 10 : 0 } : null));
  const toGrade = qs.map((q, i) => ({ q, i })).filter(({ q, i }) => q.type === "short" && String(T.answers[i] || "").trim());
  qs.forEach((q, i) => { if (q.type === "short" && !results[i] && !toGrade.some((g) => g.i === i)) results[i] = { score: 0, feedback: "No answer was written." }; });
  try {
    if (toGrade.length) {
      const d = await testApi("grade", { exam: T.exam, subject: T.subject, items: toGrade.map(({ q, i }) => ({ q: q.q, keyPoints: q.keyPoints, answer: T.answers[i] })) });
      toGrade.forEach(({ i }, k) => (results[i] = d.results[k]));
    }
  } catch (e) {
    if (activeTest !== T) return;
    T.phase = "error"; T.error = e.message; drawTest();
    return;
  }
  if (activeTest !== T) return;
  T.results = results;
  T.score = Math.round((results.reduce((a, r) => a + r.score, 0) / (qs.length * 10)) * 100);
  T.passed = T.score >= S.settings.passMark;
  T.phase = "result";
  T.onAttempt?.(T.score);
  drawTest();
}

function onTestInput(e) {
  const i = e.target.dataset?.tq;
  if (i != null && activeTest) activeTest.answers[i] = e.target.value;
}
function onTestClick(e) {
  const a = e.target.closest("[data-t]")?.dataset.t, T = activeTest;
  if (!a || !T) return;
  if (a === "begin") { T.phase = T.ready ? "questions" : "loading"; drawTest(); }
  if (a === "submit") submitTest();
  if (a === "retest") newAttempt();
  if (a === "close") closeTest();
  if (a === "pass") { const fn = T.onPass, score = T.score; closeTest(); fn(score); }
  if (a === "skip") { const fn = T.onPass; closeTest(); fn(null); } // AI unreachable: complete without a test
}

function drawTest() {
  const T = activeTest, [nm, nsh] = TEST_SIZE[T.exam][T.kind], mains = T.exam === "mains";
  const head = `<div class="st-kicker">${T.kind === "boss" ? "⚠ Boss Battle" : T.kind === "cp" ? "⚠ Trial" : T.kind === "rev" ? "Revision Quiz" : "⚠ Quest"}${T.attempt > 1 ? ` · Attempt ${T.attempt}` : ""}${T.mock ? ` <span class="pill">mock</span>` : ""}</div>
    <div class="st-for">${esc(T.title)}</div>`;
  const closeX = T.locked ? "" : `<button class="x" data-t="close" aria-label="Close">✕</button>`;
  let body = "";
  if (T.phase === "intro" || T.phase === "loading") {
    body = `<h2 class="st-msg">${T.attempt > 1 ? "A retest has started." : "A test has started."}<br>Please answer the questions to proceed further.</h2>
      <p class="muted">${mains ? `${nsh} descriptive Mains questions, no word limit.` : `${nm + nsh} questions: ${nm} multiple choice and ${nsh} short written answers.`} You need <b>${S.settings.passMark}%</b> to pass.${T.locked ? " This window stays open until you pass." : ""}</p>
      ${T.phase === "loading" ? `<p class="st-wait"><span class="st-spin"></span>Summoning questions…</p>` : `<button class="primary st-go" data-t="begin">Accept</button>`}
      ${T.locked ? "" : `<p><button class="link" data-t="close">Not now</button></p>`}`;
  } else if (T.phase === "questions") {
    body = T.questions.map((q, i) => `<div class="st-q">
      <div class="st-qhead"><b>Q${i + 1}</b><span class="pill ${q.type === "mcq" ? "blue" : "gold"}">${q.type === "mcq" ? "Multiple choice" : mains ? "Descriptive" : "Short answer"}</span></div>
      <p class="st-qtext">${esc(q.q)}</p>
      ${q.type === "mcq"
        ? `<div class="st-opts">${q.options.map((o, k) => `<label class="st-opt"><input type="radio" name="tq${i}" value="${k}" data-tq="${i}" ${String(T.answers[i]) === String(k) ? "checked" : ""}><span><b>(${"abcd"[k]})</b> ${esc(o)}</span></label>`).join("")}</div>`
        : `<textarea data-tq="${i}" rows="${mains ? 12 : 5}" placeholder="${mains ? "Write your answer." : "Write 2–5 sentences"}">${esc(T.answers[i] || "")}</textarea>`}
    </div>`).join("") + `<button class="primary wide" data-t="submit">Submit answers</button>`;
  } else if (T.phase === "grading") {
    body = `<p class="st-wait"><span class="st-spin"></span>The System is grading your answers…</p>`;
  } else if (T.phase === "result") {
    const btn = T.passed
      ? `<button class="primary st-go" data-t="pass">${T.kind === "boss" ? "Claim victory" : T.kind === "cp" ? "Break the seal" : T.kind === "rev" ? "Count the revision" : "Complete the subtopic"}</button>`
      : `<button class="primary st-go" data-t="retest">Begin retest</button>${T.locked ? "" : ` <button class="ghost" data-t="close">Close</button>`}`;
    body = `<div class="st-score ${T.passed ? "good" : "bad"}"><b>${T.score}%</b><span>${T.passed ? "Test cleared" : `Not enough. You need ${S.settings.passMark}%`}</span></div>
      ${T.passed ? "" : `<p class="muted center">${T.locked ? "Read the feedback below, then take the retest. It has new questions." : "Read the feedback, then retry or come back later. The subtopic stays rusty until you pass."}</p>`}
      <div class="center">${btn}</div>
      ${T.questions.map((q, i) => {
        const r = T.results[i];
        if (q.type === "mcq") {
          const pick = Number(T.answers[i]), ok = pick === q.answer;
          return `<div class="st-q ${ok ? "ok" : "no"}"><div class="st-qhead"><b>Q${i + 1}</b><span class="pill ${ok ? "green" : "rust"}">${ok ? "✓ Correct" : "✗ Wrong"}</span></div>
            <p class="st-qtext">${esc(q.q)}</p>
            <ul class="st-res-opts">${q.options.map((o, k) => `<li class="${k === q.answer ? "right" : k === pick ? "wrong" : ""}"><b>(${"abcd"[k]})</b> ${esc(o)}${k === pick ? " <small>(your answer)</small>" : ""}</li>`).join("")}</ul>
            <p class="st-fb">${esc(q.explain)}</p></div>`;
        }
        return `<div class="st-q ${r.score >= 8 ? "ok" : r.score >= 5 ? "mid" : "no"}"><div class="st-qhead"><b>Q${i + 1}</b><span class="pill ${r.score >= 8 ? "green" : r.score >= 5 ? "gold" : "rust"}">${r.score}/10</span></div>
          <p class="st-qtext">${esc(q.q)}</p>
          <p class="st-yours"><small>Your answer</small>${esc(String(T.answers[i] || "").trim() || "(blank)")}</p>
          <p class="st-fb">${esc(r.feedback || "")}</p>
          ${q.keyPoints?.length ? `<details><summary>What a full answer covers</summary><ul>${q.keyPoints.map((k) => `<li>${esc(k)}</li>`).join("")}</ul></details>` : ""}</div>`;
      }).join("")}
      <div class="center">${btn}</div>`;
  } else if (T.phase === "error") {
    body = `<h2 class="st-msg">The System is unreachable.</h2>
      <p class="muted">${esc(T.error || "")}</p>
      <p>${T.kind === "rev" ? "Your revision will count without a quiz this time." : "This one will be marked complete without a test."}</p>
      <button class="primary st-go" data-t="skip">OK</button>`;
  }
  // the card is created once (so its pop-in animation plays once); each phase just swaps its contents
  let card = T.el.querySelector(".st-card");
  if (!card) { card = document.createElement("div"); card.className = "st-card"; T.el.appendChild(card); }
  card.innerHTML = `${closeX}${head}${body}`;
  card.scrollTop = 0;
}

/* ---------------- titles ---------------- */
function stats() {
  let topicsDone = 0, cpPassed = 0;
  for (const w of WORLDS) for (const n of w.nodes) {
    if (n.kind === "topic" && topicDone(n)) topicsDone++;
    if (n.kind !== "topic" && S.nodes[n.id]?.passed) cpPassed++;
  }
  const hq = hoursQuest();
  let hours = 0, goalDays = 0;
  for (const dy of Object.values(S.days)) {
    hours += dy.hours || 0;
    if (hq && dy.hours >= hq.target - 1e-9) goalDays++;
  }
  return { topicsDone, cpPassed, hours, goalDays, revisions: S.totalRevisions, lifetime: S.lifetimePoints };
}

function allTitles() {
  const p = progress(), st = stats();
  const list = RANKS.map(([lvl, name]) => ({ id: `rank-${lvl}`, name, group: "Ranks", desc: `Reach level ${lvl}`, earned: p.level >= lvl, prog: Math.min(1, p.level / lvl) }));
  for (const w of WORLDS) list.push({ id: `world-${w.id}`, name: w.title, group: "Conquests", icon: w.icon, desc: `Conquer ${w.name}: every topic and checkpoint`, earned: worldComplete(w), prog: worldProgress(w) });
  const ach = [
    ["first-topic", "First Step", "Complete your first topic", st.topicsDone, 1],
    ["first-cp", "Gatekeeper", "Pass your first checkpoint", st.cpPassed, 1],
    ["cp10", "Siege Breaker", "Pass 10 checkpoints", st.cpPassed, 10],
    ["h100", "Centurion of Hours", "Log 100 study hours", st.hours, 100],
    ["h500", "Iron Will", "Log 500 study hours", st.hours, 500],
    ["h1000", "The Unbroken", "Log 1,000 study hours", st.hours, 1000],
    ["g30", "Disciplined", "Hit your hours goal on 30 days", st.goalDays, 30],
    ["g100", "Ascetic", "Hit your hours goal on 100 days", st.goalDays, 100],
    ["rev50", "Revisionist", "Do 50 revisions", st.revisions, 50],
    ["rev200", "Memory Palace", "Do 200 revisions", st.revisions, 200],
    ["pts5k", "Treasure Hoarder", "Earn 5,000 coins in total", st.lifetime, 5000],
  ];
  for (const [id, name, desc, have, need] of ach) list.push({ id, name, group: "Feats", desc, earned: have >= need, prog: Math.min(1, have / need), progText: `${Math.floor(Math.min(have, need))}/${need}` });
  return list;
}

function checkUnlocks() {
  const p = progress();
  const earned = allTitles().filter((t) => t.earned).map((t) => t.id);
  if (S.seenTitles === null) { S.seenTitles = earned; S.lastLevel = p.level; return; }
  for (const id of earned) if (!S.seenTitles.includes(id)) {
    const t = allTitles().find((x) => x.id === id);
    toast(`🏆 New title unlocked: “${t.name}”`, "gold", 6000);
    S.seenTitles.push(id);
  }
  if (p.level > S.lastLevel) showLevelUp(S.lastLevel, p.level);
  S.lastLevel = p.level;
}

/* ---- level-up celebration: full-screen pop-up. Reaching level 2 also shows the "Player" notification image. ---- */
function showLevelUp(from, to) {
  document.querySelector(".lvlup")?.remove();
  const special = from < 2 && to >= 2;
  const newRank = rankFor(from) !== rankFor(to);
  const sparks = Array.from({ length: 28 }, (_, i) => {
    const a = (i / 28) * Math.PI * 2, r = 180 + Math.random() * 220;
    return `<i style="--x:${Math.cos(a) * r}px;--y:${Math.sin(a) * r}px;--d:${(Math.random() * 0.35).toFixed(2)}s"></i>`;
  }).join("");
  const el = document.createElement("div");
  el.className = `lvlup ${special ? "special" : ""}`;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", `Level up: level ${to}`);
  el.innerHTML = `
    <div class="lu-rays"></div>
    <div class="lu-sparks">${sparks}</div>
    <div class="lu-card">
      ${special ? `<img class="lu-img" src="img/level2.jpg" alt="Notification: You have acquired the qualifications to be a Player. Will you accept?">` : ""}
      <div class="lu-kicker">Level Up!</div>
      <div class="lu-badge"><span>LV</span><b class="lu-num">${from}</b></div>
      ${to - from > 1 ? `<div class="lu-jump">+${to - from} levels at once!</div>` : ""}
      <div class="lu-rank">${newRank ? `New rank unlocked<b>${esc(rankFor(to))}</b>` : `<b>${esc(rankFor(to))}</b>`}</div>
      <button class="primary lu-btn">${special ? "Accept" : "Onward ⚔"}</button>
    </div>`;
  document.body.appendChild(el);
  // count the number up from the old level to the new one
  const num = el.querySelector(".lu-num"), start = performance.now() + 450, dur = Math.min(1200, 250 * (to - from));
  const step = (now) => {
    const t = Math.max(0, Math.min(1, (now - start) / dur));
    num.textContent = Math.round(from + (to - from) * t);
    if (t < 1) requestAnimationFrame(step); else el.classList.add("landed");
  };
  requestAnimationFrame(step);
  const close = () => { el.classList.add("out"); setTimeout(() => el.remove(), 350); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape" || e.key === "Enter") close(); };
  document.addEventListener("keydown", onKey);
  el.querySelector(".lu-btn").addEventListener("click", close);
  el.addEventListener("click", (e) => { if (e.target === el) close(); });
  el.querySelector(".lu-btn").focus();
}

/* ---------------- actions ---------------- */
function commit() { syncAutoQuests(); syncHourCoins(); syncTopicCoins(); checkUnlocks(); save(); render(); }

// keep the last few test scores on a subtopic (null = completed without a test because the AI was unreachable)
function logTest(id, kind, score) {
  const st = ns(id);
  (st.tests ||= []).push({ date: todayStr(), kind, score });
  if (st.tests.length > 10) st.tests.splice(0, st.tests.length - 10);
  save();
}

// finishing a subtopic: a locked test, and it's completed only once she passes
function partTest(id) {
  const hit = findPart(id);
  if (!hit || partDone(id)) return;
  startTest({
    kind: "sub", exam: examOf(hit.world), locked: true, subject: hit.world.source, items: partTestItems(hit.topic, hit.part),
    title: hit.topic.single && !hit.part.custom ? `Topic ${hit.topic.num}: ${short(hit.topic.text, 80)}` : short(hit.part.text, 90),
    onAttempt: (score) => logTest(id, "sub", score),
    onPass: (score) => {
      const h = findPart(id); // look it up again: another device may have saved meanwhile
      if (!h || partDone(id) || partStatus(h.world, h.topic, h.part) === "locked") return;
      if (score == null) logTest(id, "sub", null);
      const xp = completePart(h.topic, h.part), t = h.topic;
      if (topicDone(t)) toast(`Subtopic done (+${fmtXP(xp)} XP). Topic ${t.num} conquered! ⚔`, "xp", 5000);
      else toast(`Subtopic done! +${fmtXP(xp)} XP`, "xp");
      commit();
    },
  });
}

function doRevise(id) {
  const st = ns(id);
  if (!st.done) return;
  const again = st.lastRev === todayStr();
  st.lastRev = todayStr();
  st.revs = (st.revs || 0) + 1;
  S.totalRevisions++;
  const dy = day(todayStr());
  dy.revised = (dy.revised || 0) + 1;
  const c = again ? 0 : S.settings.coinsPerRevision;
  if (c) addPoints(c, `Revised: ${short(findPart(id)?.part.text || "subtopic", 50)}`);
  toast(`Revised!${c ? ` +${c} 🪙.` : " (Already revised today, so no coins.)"} Next revision in ${RUST_DAYS[Math.min(st.revs, RUST_DAYS.length - 1)]} days.`, "xp");
  commit();
}

const actions = {
  nav: (el) => { ui.view = el.dataset.view; ui.node = null; ui.open = null; render(); window.scrollTo(0, 0); },
  "open-world": (el) => { ui.view = "world"; ui.world = el.dataset.id; ui.node = null; ui.open = null; render(); window.scrollTo(0, 0); },
  // several worlds can be current at once (she studies Prelims, Mains and Optional side by side)
  "toggle-active": (el) => {
    const id = el.dataset.id, name = WORLD_BY_ID[id].name;
    if (S.activeWorlds.includes(id)) { S.activeWorlds = S.activeWorlds.filter((x) => x !== id); toast(`${name} is no longer a current world`); }
    else { S.activeWorlds.push(id); toast(`${name} is now one of your current worlds`); }
    commit();
  },
  // tapping a topic opens its subtopics on the map; tapping it again closes them
  "select-node": (el) => {
    const id = el.dataset.id;
    const hit = NODE_BY_ID[id];
    if (hit?.node.kind === "topic") {
      if (ui.node === id && ui.open === id) { ui.node = null; ui.open = null; }
      else { ui.node = id; ui.open = id; }
    } else {
      ui.node = id;
      const part = findPart(id);
      if (part) ui.open = part.topic.id;
    }
    render();
  },
  "close-panel": () => { ui.node = null; ui.open = null; render(); },

  // a topic with one part: finishing it means passing that part's test
  "complete-topic": (el) => {
    const { node: t, world: w } = NODE_BY_ID[el.dataset.id];
    if (nodeStatus(w, t) === "locked") return toast("This topic is still locked.", "bad");
    const parts = topicParts(t).filter((p) => !partDone(p.id));
    if (parts.length === 1) partTest(parts[0].id);
  },
  "undo-topic": (el) => {
    if (!confirm("Mark every subtopic of this topic as not done? Their XP will be removed.")) return;
    topicParts(NODE_BY_ID[el.dataset.id].node).forEach(uncompletePart);
    commit();
  },
  "toggle-part": (el) => {
    const hit = findPart(el.dataset.id);
    if (!hit) return;
    const { part: p, topic: t, world: w } = hit;
    if (partStatus(w, t, p) === "locked") return toast("Clear the earlier checkpoint first.", "bad");
    if (partDone(p.id)) { uncompletePart(p); commit(); }
    else partTest(p.id);
  },
  // revising needs a passed quiz too (she can close it; the subtopic then stays as it was)
  revise: (el) => {
    const id = el.dataset.id, hit = findPart(id);
    if (!hit || !partDone(id)) return;
    startTest({
      kind: "rev", exam: examOf(hit.world), locked: false, subject: hit.world.source, items: partTestItems(hit.topic, hit.part),
      title: `Revise: ${short(hit.part.text, 80)}`,
      onAttempt: (score) => logTest(id, "rev", score),
      onPass: () => doRevise(id),
    });
  },
  "add-sub": (el) => {
    const input = document.getElementById("sub-input");
    const name = input.value.trim();
    if (!name) return;
    const tid = el.dataset.id;
    (ns(tid).custom ||= []).push({ id: `${tid}~${uid()}`, name });
    ui.open = tid;
    toast("Subtopic added. The topic's remaining XP is now shared with it.");
    commit();
    document.getElementById("sub-input")?.focus();
  },
  "del-sub": (el) => {
    const hit = findPart(el.dataset.id);
    if (!hit?.part.custom) return;
    if (partDone(hit.part.id) && !confirm("This subtopic is done. Remove it and its XP?")) return;
    const st = S.nodes[hit.topic.id];
    st.custom = st.custom.filter((c) => c.id !== hit.part.id);
    delete S.nodes[hit.part.id];
    if (ui.node === hit.part.id) ui.node = hit.topic.id;
    commit();
  },
  // checkpoint (6 MCQ + 4 short on its topics) or boss (9 + 6 on the whole world). Locked until passed.
  "start-trial": (el) => {
    const id = el.dataset.id, { node: n, world: w } = NODE_BY_ID[id];
    if (nodeStatus(w, n) !== "open") return;
    const topics = w.nodes.filter((x) => x.kind === "topic" && (n.kind === "boss" || x.seg === n.seg));
    startTest({
      kind: n.kind === "boss" ? "boss" : "cp", exam: examOf(w), locked: true, subject: w.source, items: topicsTestItems(topics),
      title: n.kind === "boss" ? `Final Boss of ${w.name}` : `${n.text} of ${w.name}`,
      onAttempt: (score) => { (ns(id).attempts ||= []).push({ date: todayStr(), score }); save(); },
      onPass: (score) => {
        const st = ns(id);
        if (st.passed) return;
        st.passed = true; st.score = score;
        if (score == null) st.attempts = [...(st.attempts || []), { date: todayStr(), score: null }];
        toast(n.kind === "boss" ? `🐉 BOSS DEFEATED${score != null ? ` with ${score}%` : ""}! +${fmtXP(n.xp)} XP` : `🛡️ Checkpoint cleared${score != null ? ` with ${score}%` : ""}! +${fmtXP(n.xp)} XP. New topics unlocked.`, "xp", 6000);
        commit();
      },
    });
  },

  "pomo-main": () => {
    const p = S.pomo;
    if (!p.running) pomoStart();
    else if (p.phase === "focus") {
      const mins = Math.floor((Date.now() - p.start) / 60000);
      pomoStop();
      toast(`Focus stopped. ${mins} min logged.`);
    } else pomoStop(); // end the break early
    commit();
  },
  noise: (el) => { setNoise(el.dataset.kind); render(); },
  "pomo-settings": () => { ui.pomoSettings = !ui.pomoSettings; render(); },
  "pomo-skip": () => {
    if (S.pomo.running || S.pomo.phase === "focus") return;
    S.pomo = { phase: "focus", running: false, done: S.pomo.phase === "long" ? 0 : S.pomo.done };
    commit();
  },
  "add-hours": (el) => {
    const dy = day(todayStr());
    dy.hours = Math.max(0, dy.hours + Number(el.dataset.h));
    commit();
  },
  "add-hours-custom": () => {
    const v = Number(prompt("How many hours to add for today? (use a minus sign to remove)", "1"));
    if (!v) return;
    const dy = day(todayStr());
    dy.hours = Math.max(0, dy.hours + v);
    commit();
  },
  "toggle-quest": (el) => {
    const q = S.quests.find((x) => x.id === el.dataset.id);
    if (q.type !== "check") return toast("This quest completes automatically.");
    setQuest(q, !S.days[todayStr()]?.quests?.[q.id]);
    commit();
  },
  "book-rest": () => {
    const d = document.getElementById("rest-date").value;
    if (!d) return;
    if (d < todayStr()) return toast("You can only book today or a future day.", "bad");
    const used = Object.entries(S.days).filter(([k, v]) => v.rest && k.slice(0, 7) === d.slice(0, 7)).length;
    if (used >= S.settings.restPerMonth) return toast(`You've used all ${S.settings.restPerMonth} rest days for that month.`, "bad");
    day(d).rest = true;
    toast(`Rest day booked for ${niceDate(d)}. Missed quests cost nothing that day.`);
    commit();
  },
  "cancel-rest": (el) => { day(el.dataset.d).rest = false; commit(); },

  buy: (el) => {
    const r = S.rewards.find((x) => x.id === el.dataset.id);
    if (S.points < r.cost) return toast("Not enough coins. Back to the books!", "bad");
    if (!confirm(`Spend ${r.cost} coins on “${r.name}”?`)) return;
    addPoints(-r.cost, `Bought: ${r.name}`);
    S.purchases.unshift({ ts: Date.now(), name: r.name, icon: r.icon, cost: r.cost });
    toast(`Enjoy: ${r.icon} ${r.name}`, "gold");
    commit();
  },
  "add-reward": () => {
    const name = document.getElementById("rw-name").value.trim();
    const cost = Math.round(Number(document.getElementById("rw-cost").value));
    const icon = document.getElementById("rw-icon").value.trim() || "🎁";
    if (!name || !(cost > 0)) return toast("Give the reward a name and a cost.", "bad");
    S.rewards.push({ id: uid(), icon, name, cost });
    commit();
  },
  "del-reward": (el) => { if (confirm("Remove this reward?")) { S.rewards = S.rewards.filter((r) => r.id !== el.dataset.id); commit(); } },

  equip: (el) => { S.equippedTitle = el.dataset.id === S.equippedTitle ? null : el.dataset.id; commit(); },

  "add-quest": () => { S.quests.push({ id: uid(), name: "New quest", type: "check" }); commit(); },
  "del-quest": (el) => { if (confirm("Delete this quest?")) { S.quests = S.quests.filter((q) => q.id !== el.dataset.id); commit(); } },
  export: () => {
    const blob = new Blob([JSON.stringify(S, null, 2)], { type: "application/json" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `study-quest-save-${todayStr()}.json` });
    a.click();
  },
  import: () => document.getElementById("import-file").click(),
  reset: () => {
    if (prompt('This erases ALL progress. Type RESET to confirm.') !== "RESET") return;
    S = defaultState();
    commit();
  },
};

/* ---------------- rendering ---------------- */
function render() {
  const hash = ui.view === "world" ? `#world/${ui.world}` : `#${ui.view}`;
  if (location.hash !== hash) history.replaceState(null, "", hash);
  document.getElementById("hud").innerHTML = renderHUD();
  const views = { map: renderMap, world: renderWorld, quests: renderQuests, shop: renderShop, titles: renderTitles, settings: renderSettings };
  document.getElementById("view").innerHTML = views[ui.view]();
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t.dataset.view === ui.view || (ui.view === "world" && t.dataset.view === "map")));
  tick();
}

function renderHUD() {
  const p = progress();
  const title = S.equippedTitle ? allTitles().find((t) => t.id === S.equippedTitle)?.name : rankFor(p.level);
  const dy = S.days[todayStr()] || { hours: 0 };
  const hq = hoursQuest();
  const aws = S.activeWorlds.map((id) => WORLD_BY_ID[id]).filter(Boolean);
  // current worlds: one shows its name; several show a row of icons, each opening its world
  const cur = !aws.length
    ? `<button class="hud-world" data-action="nav" data-view="map" title="Pick the worlds you're studying"><span class="hw-icon">⚑</span><span><small>Current worlds</small>Choose on the map</span></button>`
    : aws.length === 1
      ? `<button class="hud-world" data-action="open-world" data-id="${aws[0].id}" title="Open your current world"><span class="hw-icon">${aws[0].icon}</span><span><small>Current world</small>${esc(aws[0].name)}</span></button>`
      : `<div class="hud-world multi"><small>Current worlds</small><div class="hw-list">${aws.map((w) => `<button class="hw-btn" data-action="open-world" data-id="${w.id}" title="${esc(w.name)}" aria-label="Open ${esc(w.name)}">${w.icon}</button>`).join("")}</div></div>`;
  return `
  <div class="hud-left">
    <div class="lvl"><span>LV</span><b>${p.level}</b></div>
    <div class="hud-xp">
      <div class="hud-title">${esc(title)}</div>
      <div class="xpbar"><i style="width:${(p.into * 100).toFixed(1)}%"></i></div>
      <div class="hud-sub">${fmtXP(p.earned)} / ${fmtXP(p.total)} XP</div>
    </div>
  </div>
  ${cur}
  <div class="hud-right">
    <div class="stat" title="Coins: spend them in the shop"><span class="coin">🪙</span><b>${S.points.toLocaleString()}</b></div>
    <div class="stat" title="Study hours today"><span>⏳</span><b>${hrs(dy.hours || 0)}${hq ? `<small>/${hq.target}h</small>` : "h"}</b></div>
    <button class="timer-btn ${S.pomo.running ? `running ${S.pomo.phase}` : ""} ${S.pomo.phase !== "focus" ? "brk" : ""}" data-action="${S.pomo.running ? "nav" : "pomo-main"}" data-view="quests" title="Pomodoro timer">
      ${S.pomo.running ? `${POMO[S.pomo.phase].icon} <span class="clock">${fmtClock(pomoLeft())}</span>` : S.pomo.phase === "focus" ? `▶ Focus ${S.settings.focusMin}:00` : `${POMO[S.pomo.phase].icon} Start break`}
    </button>
  </div>`;
}

/* ---- overworld map ---- */
function curve(p, q, bulge = 140, mid = 500) {
  if (Math.abs(p.y - q.y) < 1) { const mx = (p.x + q.x) / 2; return `M${p.x},${p.y} C${mx},${p.y - 70} ${mx},${q.y + 70} ${q.x},${q.y}`; }
  if (Math.abs(p.x - q.x) < 1) { const dir = p.x > mid ? 1 : -1; return `M${p.x},${p.y} C${p.x + dir * bulge},${p.y} ${q.x + dir * bulge},${q.y} ${q.x},${q.y}`; }
  const my = (p.y + q.y) / 2;
  return `M${p.x},${p.y} C${p.x},${my} ${q.x},${my} ${q.x},${q.y}`;
}

/* The world map is a labyrinth: a 4-wide grid of worlds in saga order (Prelims, then Mains, then Optional).
   Each medallion carries a small P / M / O badge for its exam. Roads join every world to its grid neighbours
   (plus a few diagonal shortcuts), so there's no single path: she studies any worlds at once. A road is lit
   when a world at either end has progress or is current, and solid gold when both ends are conquered. */
const MAP = { cols: 4, cellW: 250, rowH: 290, top: 20, inset: 8 };
const EXAM_BADGE = {
  prelims: { letter: "P", name: "Prelims", fill: "#2a210c", color: "#e3b04b" },
  mains: { letter: "M", name: "Mains", fill: "#0f1d3c", color: "#74a9ff" },
  optional: { letter: "O", name: "Optional", fill: "#22163d", color: "#b48cff" },
};
function renderMap() {
  const { cols, cellW, rowH, top, inset: d } = MAP;
  const cells = WORLDS.map((w, i) => {
    const row = Math.floor(i / cols), col = i % cols, x0 = col * cellW, y0 = top + row * rowH;
    return { w, row, col, x0, y0, x: x0 + cellW / 2, y: y0 + 145, zone: w.sagaId };
  });
  const rows = Math.ceil(cells.length / cols);
  const at = (r, c) => (r >= 0 && c >= 0 && c < cols ? cells[r * cols + c] : null);
  const same = (cell, r, c) => at(r, c)?.zone === cell.zone;
  const H = top + rows * rowH + 10;

  // each exam's area: a faint tint plus a dashed outline in its colour (gold / blue / purple), no headings.
  // The outline is drawn just inside the area's edge, so it also works for the L-shaped Mains area.
  let zones = "";
  const sides = [ // the neighbour across each side, the side's two corners, and the directions toward its two ends
    { n: [-1, 0], a: [0, 0], b: [1, 0], along: [0, -1, 0, 1] }, // top
    { n: [0, 1], a: [1, 0], b: [1, 1], along: [-1, 0, 1, 0] },  // right
    { n: [1, 0], a: [1, 1], b: [0, 1], along: [0, 1, 0, -1] },  // bottom
    { n: [0, -1], a: [0, 1], b: [0, 0], along: [1, 0, -1, 0] }, // left
  ];
  for (const cell of cells) {
    const col = EXAM_BADGE[cell.zone]?.color || "#e3b04b";
    zones += `<rect class="zone-fill" x="${cell.x0}" y="${cell.y0}" width="${cellW}" height="${rowH}" fill="${col}" fill-opacity="0.04"/>`;
    for (const s of sides) {
      if (same(cell, cell.row + s.n[0], cell.col + s.n[1])) continue;
      // shorten the line at outer corners and extend it at inner ones, so the inset outline joins up
      const end = (k) => {
        const [dr, dc] = k ? [s.along[2], s.along[3]] : [s.along[0], s.along[1]];
        if (!same(cell, cell.row + dr, cell.col + dc)) return d;
        return same(cell, cell.row + dr + s.n[0], cell.col + dc + s.n[1]) ? -d : 0;
      };
      const P = (corner) => [cell.x0 + corner[0] * cellW, cell.y0 + corner[1] * rowH];
      const [ax, ay] = P(s.a), [bx, by] = P(s.b);
      const ux = Math.sign(bx - ax), uy = Math.sign(by - ay), nx = -s.n[1], ny = -s.n[0];
      const e0 = end(0), e1 = end(1);
      zones += `<line class="zone-line" x1="${ax + ux * e0 + nx * d}" y1="${ay + uy * e0 + ny * d}" x2="${bx - ux * e1 + nx * d}" y2="${by - uy * e1 + ny * d}" stroke="${col}" stroke-opacity="0.4"/>`;
    }
  }

  // roads: grid neighbours, plus a diagonal shortcut in some squares of four
  const links = [];
  for (const c of cells) {
    if (at(c.row, c.col + 1)) links.push([c, at(c.row, c.col + 1)]);
    if (at(c.row + 1, c.col)) links.push([c, at(c.row + 1, c.col)]);
    if ((c.row + 2 * c.col) % 3 === 0 && at(c.row + 1, c.col + 1) && at(c.row, c.col + 1)) {
      links.push((c.row + c.col) % 2 ? [at(c.row, c.col + 1), at(c.row + 1, c.col)] : [c, at(c.row + 1, c.col + 1)]);
    }
  }
  const paths = links.map(([p, q], i) => {
    const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2, len = Math.hypot(q.x - p.x, q.y - p.y), k = (i % 2 ? 1 : -1) * 38;
    const cx = mx - ((q.y - p.y) / len) * k, cy = my + ((q.x - p.x) / len) * k; // bend sideways a little
    const done = worldComplete(p.w) && worldComplete(q.w);
    const lit = [p.w, q.w].some((w) => worldEarned(w) > 0 || S.activeWorlds.includes(w.id));
    return `<path class="road ${done ? "done" : lit ? "lit" : ""}" d="M${p.x},${p.y} Q${cx.toFixed(1)},${cy.toFixed(1)} ${q.x},${q.y}"/>`;
  }).join("");

  const r = 56, C = 2 * Math.PI * (r + 8);
  // exam badge on the medallion's top-right (colours are attributes too, so it never falls back to black)
  const badge = (w) => {
    const e = EXAM_BADGE[w.sagaId];
    return e ? `<g class="exam-badge ${w.sagaId}" transform="translate(46,-46)"><title>${e.name}</title>
      <circle r="17" fill="${e.fill}" stroke="${e.color}" stroke-width="2"/><text y="6" text-anchor="middle" fill="${e.color}">${e.letter}</text></g>` : "";
  };
  const worlds = cells.map(({ w, x, y }) => {
    const pr = worldProgress(w), active = S.activeWorlds.includes(w.id), done = worldComplete(w);
    return `<g class="world ${active ? "active" : ""} ${done ? "complete" : ""}" data-action="open-world" data-id="${w.id}" transform="translate(${x},${y})">
      <circle class="halo" r="${r + 20}"/>
      <circle class="ring-bg" r="${r + 8}"/>
      <circle class="ring" r="${r + 8}" stroke-dasharray="${(C * pr).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90)"/>
      <circle class="disc" r="${r}"/>
      <text class="icon" y="15" text-anchor="middle">${w.icon}</text>
      <text class="wname" y="${r + 38}" text-anchor="middle">${esc(w.name)}</text>
      <text class="wpct" y="${r + 58}" text-anchor="middle">${done ? `✦ CONQUERED ✦ Lv ${w.maxLevel}` : `Lv ${worldLevel(w)}/${w.maxLevel} · ${Math.floor(pr * 100)}%`}</text>
      ${active ? `<text class="flag" y="${-r - 26}" text-anchor="middle">⚑ CURRENT</text>` : ""}
      ${badge(w)}
    </g>`;
  }).join("");
  return `<section class="map-wrap">
    <p class="lede">Your journey from Level 1 to 100. Every road is open: study any worlds you like, in any order. Tap a world to enter it, and mark the ones you're working on as current. <b>P</b> = Prelims, <b>M</b> = Mains, <b>O</b> = Optional.</p>
    <svg class="map" viewBox="0 0 ${cols * cellW} ${H}" role="img" aria-label="World map">${zones}${paths}${worlds}</svg>
  </section>`;
}

/* ---- world view ---- */
// Fewer nodes per row on narrower screens (tablet portrait) so labels stay readable.
const nodesPerRow = () => (window.innerWidth < 1000 ? 3 : 5);
let lastPerRow = null;
window.addEventListener("resize", () => {
  if (ui.view === "world" && nodesPerRow() !== lastPerRow) render();
});
function renderWorld() {
  const w = WORLD_BY_ID[ui.world];
  const perRow = nodesPerRow(), VW = perRow === 5 ? 1000 : 660;
  const colX = (c) => ((c + 0.5) * VW) / perRow, rowH = perRow === 5 ? 175 : 165;
  const maxLabel = perRow === 5 ? 26 : 24;
  lastPerRow = perRow;

  // the opened topic gets a branch (band) under its row showing its subtopics
  const openHit = ui.open && NODE_BY_ID[ui.open]?.world === w ? NODE_BY_ID[ui.open].node : null;
  const openParts = openHit ? topicParts(openHit) : [];
  const branch = openHit && openParts.length > 1 ? openHit : null;
  const PPR = perRow === 5 ? 7 : 4, partRowH = 92;
  const bandH = branch ? 40 + Math.ceil(openParts.length / PPR) * partRowH : 0;
  const bandX = colX(0) - 30;

  const pts = [];
  let band = null, y = 80;
  for (let r = 0; r * perRow < w.nodes.length; r++) {
    const rowNodes = w.nodes.slice(r * perRow, (r + 1) * perRow);
    rowNodes.forEach((n, k) => pts.push({ n, x: colX(r % 2 ? perRow - 1 - k : k), y }));
    if (branch && rowNodes.includes(branch)) {
      band = { top: y + 74, x: pts.find((p) => p.n === branch).x, y };
      y += bandH + 20;
    }
    y += rowH;
  }
  const H = y - rowH + 100;

  let paths = "";
  for (let i = 0; i < pts.length - 1; i++) {
    const s = nodeStatus(w, pts[i].n);
    paths += `<path class="road small ${s === "done" || s === "rusty" ? "done" : ""}" d="${curve(pts[i], pts[i + 1], 80, VW / 2)}"/>`;
  }

  let branchSvg = "";
  if (band) {
    const t = branch, doneN = openParts.filter((p) => partDone(p.id)).length;
    const inner = VW - 2 * bandX, cell = inner / PPR;
    const pxy = (j) => ({ x: bandX + cell * (j % PPR) + cell / 2, y: band.top + 64 + 26 + Math.floor(j / PPR) * partRowH - 26 });
    let links = "";
    for (let j = 0; j < openParts.length - 1; j++) {
      if (Math.floor(j / PPR) !== Math.floor((j + 1) / PPR)) continue;
      const a = pxy(j), b = pxy(j + 1);
      links += `<line class="plink ${partDone(openParts[j].id) ? "done" : ""}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`;
    }
    const partNodes = openParts.map((p, j) => {
      const s = partStatus(w, t, p), sel = ui.node === p.id, { x, y: py } = pxy(j);
      const inner2 = s === "locked" ? "🔒" : s === "done" ? "✓" : s === "rusty" ? "⟳" : p.custom ? "★" : j + 1;
      const lab = p.text.length > 17 ? p.text.slice(0, 16) + "…" : p.text;
      return `<g class="node part st-${s} ${p.custom ? "custom" : ""} ${sel ? "sel" : ""}" data-action="select-node" data-id="${p.id}" transform="translate(${x},${py})">
        <title>${esc(p.text)}</title><circle class="glow" r="26"/><circle class="shape" r="18"/>
        <text class="inner" y="${typeof inner2 === "number" ? 6 : 6}" text-anchor="middle">${inner2}</text>
        <text class="nlabel" y="38" text-anchor="middle">${esc(lab)}</text></g>`;
    }).join("");
    branchSvg = `<g class="branch">
      <line class="stem" x1="${band.x}" y1="${band.y + 38}" x2="${band.x}" y2="${band.top}"/>
      <rect class="band" x="${bandX}" y="${band.top}" width="${inner}" height="${bandH}" rx="14"/>
      <text class="band-title" x="${bandX + 18}" y="${band.top + 28}">Topic ${t.num} · subtopics</text>
      <text class="band-count" x="${bandX + inner - 18}" y="${band.top + 28}" text-anchor="end">${doneN}/${openParts.length} done</text>
      ${links}${partNodes}</g>`;
  }

  const nodes = pts.map(({ n, x, y }) => {
    const s = nodeStatus(w, n), sel = ui.node === n.id || (n.kind === "topic" && ui.open === n.id);
    const first = n.text.split("\n")[0];
    const label = n.kind === "topic" ? (first.length > maxLabel ? first.slice(0, maxLabel - 1) + "…" : first) : n.kind === "boss" ? "FINAL BOSS" : n.text;
    let shape, inner;
    if (n.kind === "topic") {
      const parts = topicParts(n), dn = parts.filter((p) => partDone(p.id)).length, C = 2 * Math.PI * 37;
      shape = `<circle class="shape" r="30"/>${parts.length > 1 ? `<circle class="tring-bg" r="37"/><circle class="tring" r="37" stroke-dasharray="${((C * dn) / parts.length).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90)"/>` : ""}`;
      inner = s === "locked" ? "🔒" : s === "done" ? "✓" : s === "rusty" ? "⟳" : n.num;
    } else if (n.kind === "checkpoint") {
      shape = `<rect class="shape" x="-27" y="-27" width="54" height="54" rx="6" transform="rotate(45)"/>`;
      inner = s === "locked" || s === "sealed" ? "🔒" : s === "done" ? "✓" : "🛡️";
    } else {
      shape = `<circle class="shape" r="40"/>`;
      inner = s === "done" ? "👑" : "🐉";
    }
    return `<g class="node ${n.kind} st-${s} ${sel ? "sel" : ""}" data-action="select-node" data-id="${n.id}" transform="translate(${x},${y})">
      <circle class="glow" r="${n.kind === "boss" ? 52 : 42}"/>${shape}
      <text class="inner" y="${typeof inner === "number" ? 7 : 8}" text-anchor="middle">${inner}</text>
      <text class="nlabel" y="${n.kind === "boss" ? 64 : 56}" text-anchor="middle">${esc(label)}</text></g>`;
  }).join("");
  const pr = worldProgress(w), active = S.activeWorlds.includes(w.id);
  const done = w.nodes.filter((n) => n.kind === "topic" && topicDone(n)).length, tot = w.nodes.filter((n) => n.kind === "topic").length;
  const sel = ui.node && (NODE_BY_ID[ui.node] || findPart(ui.node));
  return `<section class="world-view ${sel ? "with-panel" : ""}">
    <div class="world-main">
      <div class="world-head">
        <button class="ghost" data-action="nav" data-view="map">← World map</button>
        <div class="wh-title"><span class="wh-icon">${w.icon}</span><div><h1>${esc(w.name)}</h1><p>${esc(w.source)}</p></div></div>
        <div class="wh-side">
          <div class="wh-lvl" title="Subject level"><small>Subject Lv</small><b>${worldLevel(w)}</b><small>of ${w.maxLevel}</small></div>
          <div class="wh-prog"><b>${Math.floor(pr * 100)}%</b><small>${fmtXP(worldEarned(w))} / ${fmtXP(w.xp)} XP</small><small>${done}/${tot} topics</small></div>
          ${active ? `<button class="cur-on" data-action="toggle-active" data-id="${w.id}" title="Stop marking this as a current world">⚑ Current world <span aria-hidden="true">✕</span></button>` : `<button data-action="toggle-active" data-id="${w.id}">⚑ Mark as a current world</button>`}
        </div>
      </div>
      <p class="hint">Tap a topic to open its subtopics. Every subtopic you finish gives XP. Conquering this world earns the title <b>“${esc(w.title)}”</b>.</p>
      <svg class="worldmap" viewBox="0 0 ${VW} ${H}">${paths}${branchSvg}${nodes}</svg>
    </div>
    ${sel ? `<aside class="panel">${sel.part ? renderPartPanel(sel.world, sel.topic, sel.part) : renderPanel(w, sel.node)}</aside>` : ""}
  </section>`;
}

const statusChipFor = (s, kind) => ({
  locked: `<span class="pill">🔒 Locked</span>`, sealed: `<span class="pill">🔒 Sealed</span>`,
  open: `<span class="pill blue">⚔ Available</span>`,
  done: `<span class="pill green">✓ ${kind === "checkpoint" ? "Cleared" : "Conquered"}</span>`,
  rusty: `<span class="pill rust">⟳ Rusty: needs revision</span>`,
}[s]);
const closeBtn = `<button class="x" data-action="close-panel" aria-label="Close">✕</button>`;

function revisionInfo(id, s) {
  const st = S.nodes[id] || {}, due = dueDate(id);
  if (!st.done) return "";
  return `<div class="kv"><span>Completed</span><b>${niceDate(st.doneDate)}</b><span>Revisions</span><b>${st.revs || 0}</b><span>Next revision</span><b>${niceDate(due)}${s === "rusty" ? " (overdue)" : ` (in ${diffDays(todayStr(), due)} days)`}</b></div>`;
}

function testInfo(id) {
  const tests = S.nodes[id]?.tests || [];
  if (!tests.length) return "";
  const pm = S.settings.passMark;
  return `<h3>Tests</h3><ul class="attempts">${tests.slice().reverse().slice(0, 5).map((a) => `<li><span>${niceDate(a.date)} · ${a.kind === "rev" ? "revision" : "completion"}</span><b class="${a.score == null || a.score >= pm ? "good" : "bad"}">${a.score == null ? "no test" : `${a.score}%`}</b></li>`).join("")}</ul>`;
}

function renderPartPanel(w, t, p) {
  const s = partStatus(w, t, p), worth = partWorth(t, p);
  const prevCp = w.nodes.find((x) => x.kind !== "topic" && x.seg === t.seg - 1);
  return `${closeBtn}
    <div class="p-kicker">${p.custom ? "Your own subtopic" : `Subtopic ${p.num}`} of Topic ${t.num} · ${partDone(p.id) ? "" : "worth "}${fmtXP(worth)} XP</div>
    <h2 class="p-title">${esc(p.text)}</h2>
    <p class="parent"><button class="link" data-action="select-node" data-id="${t.id}">← Topic ${t.num}: ${esc(short(t.text, 70))}</button></p>
    ${statusChipFor(s, "part")}
    ${s === "locked" ? `<p class="muted">Clear <b>${esc(prevCp.text)}</b> to unlock this topic.</p>` : ""}
    ${s === "rusty" ? `<p class="warn">This subtopic has gone rusty. It only gives ${RUST_KEEP * 100}% of its XP until you revise it.</p>` : ""}
    ${revisionInfo(p.id, s)}
    <div class="p-actions">
      ${s === "open" ? `<button class="primary" data-action="toggle-part" data-id="${p.id}">⚔ Take the test to complete (+${fmtXP(worth)} XP)</button>` : ""}
      ${partDone(p.id) ? `<button class="primary" data-action="revise" data-id="${p.id}">📖 Revise: take a quiz</button>` : ""}
    </div>
    ${s === "open" ? `<p class="muted small">${testCount(w, "sub")} questions written and graded by AI. You need ${S.settings.passMark}% to pass.</p>` : ""}
    ${testInfo(p.id)}
    <p class="undo">${partDone(p.id) ? `<button class="link" data-action="toggle-part" data-id="${p.id}">Undo completion</button>` : ""}
      ${p.custom ? `<button class="link" data-action="del-sub" data-id="${p.id}">Remove this subtopic</button>` : ""}</p>`;
}

function renderPanel(w, n) {
  const s = nodeStatus(w, n), st = S.nodes[n.id] || {};
  const statusChip = statusChipFor(s, n.kind === "topic" ? "topic" : "checkpoint");

  if (n.kind === "topic") {
    const parts = topicParts(n), doneN = parts.filter((p) => partDone(p.id)).length;
    const prevCp = w.nodes.find((x) => x.kind !== "topic" && x.seg === n.seg - 1);
    const remaining = parts.filter((p) => !partDone(p.id)).reduce((a, p) => a + partWorth(n, p), 0);
    const single = parts.length === 1;
    const rustyN = parts.filter((p) => isRusty(p.id)).length;
    const addRow = s !== "locked" ? `<div class="row"><input id="sub-input" placeholder="Add your own subtopic" data-enter="add-sub" data-id="${n.id}"><button data-action="add-sub" data-id="${n.id}">Add</button></div>` : "";
    return `${closeBtn}
      <div class="p-kicker">Topic ${n.num} · ${fmtXP(n.xp)} XP${single ? "" : ` · ${doneN}/${parts.length} subtopics`}</div>
      <h2 class="p-title">${esc(n.text)}</h2>
      ${statusChip}
      ${s === "locked" ? `<p class="muted">Clear <b>${esc(prevCp.text)}</b> to unlock this topic.</p>` : ""}
      ${rustyN ? `<p class="warn">${single ? "This topic has" : `${rustyN} subtopic(s) have`} gone rusty. Rusty parts only give ${RUST_KEEP * 100}% of their XP until revised.</p>` : ""}
      ${single ? revisionInfo(parts[0].id, partStatus(w, n, parts[0])) : ""}
      <div class="p-actions">
        ${s === "open" && single ? `<button class="primary" data-action="complete-topic" data-id="${n.id}">⚔ Take the test to complete (+${fmtXP(remaining)} XP)</button>` : ""}
        ${single && partDone(parts[0].id) ? `<button class="primary" data-action="revise" data-id="${parts[0].id}">📖 Revise: take a quiz</button>` : ""}
      </div>
      ${s === "open" && single ? `<p class="muted small">${testCount(w, "sub")} questions written and graded by AI. You need ${S.settings.passMark}% to pass.</p>` : ""}
      ${s === "open" && !single ? `<p class="muted small">Tap a subtopic to finish it. Each one has its own ${testCount(w, "sub")}-question test.</p>` : ""}
      ${single ? testInfo(parts[0].id) : ""}
      ${single ? `${s !== "locked" ? `<h3>Split it up</h3><p class="muted small">Add your own subtopics. The topic's remaining XP is shared equally between everything not yet done.</p>${addRow}` : ""}` : `
      <h3>Subtopics</h3>
      <p class="muted small">Each subtopic locks in an equal share of the topic's remaining XP when you finish it. Adding your own re-splits only what's left.</p>
      <ul class="subs">${parts.map((p) => {
        const ps = partStatus(w, n, p);
        return `<li class="${partDone(p.id) ? "done" : ""} ${ps === "rusty" ? "rusty" : ""}">
          <button class="chk" data-action="toggle-part" data-id="${p.id}" ${ps === "locked" ? "disabled" : ""}>${partDone(p.id) ? "✓" : ""}</button>
          <span data-action="select-node" data-id="${p.id}" class="sub-name">${p.custom ? "★ " : ""}${esc(p.text)}</span>
          <small class="sub-xp">${ps === "rusty" ? `<button class="mini-btn" data-action="revise" data-id="${p.id}">Revise</button>` : `${fmtXP(partWorth(n, p))} XP`}</small>
          ${p.custom ? `<button class="icon-btn" data-action="del-sub" data-id="${p.id}" title="Remove">✕</button>` : ""}</li>`;
      }).join("")}</ul>
      ${addRow}`}
      ${doneN ? `<p class="undo"><button class="link" data-action="undo-topic" data-id="${n.id}">Undo ${single ? "completion" : "all subtopics"}</button></p>` : ""}`;
  }

  const covered = w.nodes.filter((x) => x.kind === "topic" && x.seg === n.seg);
  const attempts = st.attempts || [];
  return `${closeBtn}
    <div class="p-kicker">${n.kind === "boss" ? "Final Boss" : "Checkpoint"} · ${fmtXP(n.xp)} XP</div>
    <h2 class="p-title">${n.kind === "boss" ? "🐉 " : "🛡️ "}${esc(n.text)}</h2>
    ${statusChip}
    <h3>Covers</h3>
    <ul class="covers">${covered.map((x) => `<li class="${topicDone(x) ? "done" : ""}">${topicDone(x) ? "✓" : "○"} ${esc(short(x.text, 90))}</li>`).join("")}</ul>
    ${s === "locked" ? `<p class="muted">Clear the earlier checkpoint first.</p>` : ""}
    ${s === "sealed" ? `<p class="muted">Finish every topic above to break the seal.</p>` : ""}
    ${s === "open" ? `<p>${n.kind === "boss" ? `Face the boss: <b>${testCount(w, "boss")} hard questions</b> on the whole world` : `A trial of <b>${testCount(w, "cp")} questions</b> on the topics above`}, written and graded by AI. You need <b>${S.settings.passMark}%</b> to pass, and the test stays open until you do.</p>
      <button class="primary" data-action="start-trial" data-id="${n.id}">${n.kind === "boss" ? "🐉 Challenge the boss" : "🛡️ Begin the trial"}</button>` : ""}
    ${st.passed ? `<p class="good">${st.score != null ? `Cleared with ${st.score}%.` : "Cleared."}</p>` : ""}
    ${attempts.length ? `<h3>Attempts</h3><ul class="attempts">${attempts.map((a) => `<li><span>${niceDate(a.date)}</span><b class="${a.score == null || a.score >= S.settings.passMark ? "good" : "bad"}">${a.score == null ? "no test" : `${a.score}%`}</b></li>`).join("")}</ul>` : ""}`;
}

/* ---- quests ---- */
function renderQuests() {
  const t = todayStr(), dy = S.days[t] || { hours: 0, quests: {} };
  const hq = hoursQuest();
  const pct = hq ? Math.min(1, (dy.hours || 0) / hq.target) : 0;
  const quests = S.quests.map((q) => {
    const done = !!dy.quests?.[q.id];
    const sub = q.type === "hours" ? `${hrs(dy.hours || 0)} / ${q.target} h · completes automatically` : q.type === "revise" ? "Completes when you revise a subtopic" : "Tick it off when done";
    return `<li class="quest ${done ? "done" : ""}" data-action="toggle-quest" data-id="${q.id}">
      <span class="qchk">${done ? "✓" : ""}</span>
      <span class="qtext"><b>${esc(q.name)}</b><small>${sub}</small></span>
      <span class="qpts">+${S.settings.coinsPerQuest} 🪙</span></li>`;
  }).join("");
  const allDone = S.quests.length && S.quests.every((q) => dy.quests?.[q.id]);

  // last 14 days strip
  let strip = "";
  for (let i = 13; i >= 0; i--) {
    const d = addDays(t, -i), x = S.days[d];
    const met = hq && x && x.hours >= hq.target - 1e-9;
    const cls = d < S.created ? "pre" : x?.rest ? "rest" : met ? "met" : i === 0 ? "today" : "miss";
    strip += `<div class="dcell ${cls}" title="${niceDate(d)}: ${hrs(x?.hours || 0)} h${x?.rest ? " (rest day)" : ""}${x?.penalty ? `, penalty -${x.penalty}` : ""}">
      <i style="height:${Math.min(100, ((x?.hours || 0) / (hq?.target || 4)) * 100)}%"></i><span>${parseD(d).getDate()}</span></div>`;
  }

  // revision queue
  const queue = [];
  for (const w of WORLDS) for (const n of w.nodes) {
    if (n.kind !== "topic") continue;
    for (const p of topicParts(n)) if (partDone(p.id)) queue.push({ n, p, w, due: dueDate(p.id) });
  }
  queue.sort((a, b) => (a.due < b.due ? -1 : 1));
  const rusty = queue.filter((q) => q.due <= t), soon = queue.filter((q) => q.due > t).slice(0, 5);
  const qItem = ({ n, p, w, due }) => `<li><span class="qi-icon">${w.icon}</span><span class="qi-text">${esc(short(p.text, 60))}<small>${n.parts.length === 1 && !p.custom && p.text === n.text ? "" : `Topic ${n.num} · `}${due <= t ? `overdue since ${niceDate(due)}` : `due ${niceDate(due)}`}</small></span>${due <= t ? `<button data-action="revise" data-id="${p.id}">Revise</button>` : ""}</li>`;

  const restDays = Object.entries(S.days).filter(([k, v]) => v.rest && k >= t).sort();

  return `<section class="grid2">
    <div class="card">
      <div class="card-head"><h2>Pomodoro Timer</h2><button class="link" data-action="pomo-settings" aria-expanded="${!!ui.pomoSettings}">${ui.pomoSettings ? "Done" : "⚙ Timer settings"}</button></div>
      ${ui.pomoSettings ? `<div class="form pomo-form">
        <label>Focus (minutes)<input type="number" min="1" max="180" data-bind="set:focusMin" value="${S.settings.focusMin}"></label>
        <label>Short break (minutes)<input type="number" min="1" max="60" data-bind="set:shortMin" value="${S.settings.shortMin}"></label>
        <label>Long break (minutes)<input type="number" min="1" max="120" data-bind="set:longMin" value="${S.settings.longMin}"></label>
        <label>Long break after every … focus sessions<input type="number" min="1" max="12" data-bind="set:longEvery" value="${S.settings.longEvery}"></label>
        <p class="muted small">Changes apply from the next session.</p>
      </div>` : ""}
      <div class="pomo-phase ${S.pomo.phase}">${POMO[S.pomo.phase].icon} ${POMO[S.pomo.phase].label}${S.pomo.running ? "" : " · ready"}</div>
      <div class="big-clock ${S.pomo.running ? "running" : ""} ${S.pomo.phase}"><span class="clock">${fmtClock(pomoLeft())}</span></div>
      <div class="pomo-dots" title="Focus sessions before the long break">${Array.from({ length: S.settings.longEvery }, (_, i) => `<i class="${i < (S.pomo.done || 0) ? "on" : ""}"></i>`).join("")}</div>
      <button class="primary wide ${S.pomo.running && S.pomo.phase === "focus" ? "stop" : ""}" data-action="pomo-main">${S.pomo.running
        ? (S.pomo.phase === "focus" ? "■ Stop focus (time so far still counts)" : "⏭ End break now")
        : (S.pomo.phase === "focus" ? `▶ Start focus (${S.settings.focusMin} min)` : `${POMO[S.pomo.phase].icon} Start ${POMO[S.pomo.phase].label.toLowerCase()} (${breakMins(S.pomo.phase)} min)`)}</button>
      ${!S.pomo.running && S.pomo.phase !== "focus" ? `<p class="center"><button class="link" data-action="pomo-skip">Skip break</button></p>` : ""}
      <div class="noise-row">
        <span class="muted small">🎧 Background sound</span>
        <div class="noise-btns">${Object.entries(SOUNDS).map(([k, x]) => `<button class="chip ${noise.on === k ? "on" : ""}" data-action="noise" data-kind="${k}" aria-pressed="${noise.on === k}">${x.label}</button>`).join("")}</div>
        <input type="range" id="noise-vol" min="0" max="1" step="0.05" value="${noise.vol}" aria-label="Background sound volume">
      </div>
      ${pushSupported() && Notification.permission === "denied" ? `<p class="center muted small">Notifications are blocked on this device. Allow them in the browser's site settings to get an alert when a session ends.</p>` : ""}
      <div class="progress"><i style="width:${pct * 100}%"></i></div>
      <p class="center muted">Today: <b>${hrs(dy.hours || 0)} h</b>${hq ? ` of ${hq.target} h` : ""} · <b>${dy.pomos || 0}</b> 🍅 session${dy.pomos === 1 ? "" : "s"}</p>
      <div class="row center"><span class="muted small">Forgot the timer?</span>
        <button class="ghost" data-action="add-hours" data-h="0.5">+30 min</button>
        <button class="ghost" data-action="add-hours" data-h="1">+1 h</button>
        <button class="ghost" data-action="add-hours" data-h="-0.5">−30 min</button>
        <button class="ghost" data-action="add-hours-custom">Custom…</button></div>
      <h3>Last 14 days</h3>
      <div class="strip">${strip}</div>
      <p class="legend"><span class="lg met"></span>goal met <span class="lg miss"></span>missed <span class="lg rest"></span>rest day</p>
    </div>
    <div class="card">
      <h2>📜 Daily quests</h2>
      <ul class="quests">${quests}</ul>
      <div class="bonus ${allDone ? "done" : ""}">${allDone ? `✦ Every quest done today ✦` : `Earn 🪙: <b>${S.settings.coinsPerHour}</b> per hour studied · <b>${S.settings.coinsPerTopic}</b> per topic finished · <b>${S.settings.coinsPerQuest}</b> per quest · <b>${S.settings.coinsPerRevision}</b> per revision`}</div>
      <p class="muted small">⚠ Each quest you don't finish today costs <b>${S.settings.missedQuestPenalty} 🪙</b> tomorrow. Your coins never drop below 0. Book a rest day in advance to skip it.</p>
      <h3>🏕️ Rest days <small class="muted">(${S.settings.restPerMonth} per month)</small></h3>
      <div class="row"><input type="date" id="rest-date" min="${t}"><button data-action="book-rest">Book</button></div>
      <ul class="plain">${restDays.map(([d]) => `<li>${niceDate(d)} <button class="link" data-action="cancel-rest" data-d="${d}">cancel</button></li>`).join("") || `<li class="muted small">None booked.</li>`}</ul>
    </div>
    <div class="card">
      <h2>⟳ Revision queue</h2>
      ${rusty.length ? `<p class="warn small">${rusty.length} rusty subtopic(s) are losing ${100 - RUST_KEEP * 100}% of their XP.</p><ul class="rq">${rusty.map(qItem).join("")}</ul>` : `<p class="muted">Nothing rusty. Your memory is sharp.</p>`}
      ${soon.length ? `<h3>Coming up</h3><ul class="rq">${soon.map(qItem).join("")}</ul>` : ""}
      <p class="muted small">Each finished subtopic comes due for revision after ${RUST_DAYS.join(", ")} days (the gap grows with each revision).</p>
    </div>
    <div class="card">
      <h2>🪙 Treasury log</h2>
      <ul class="ledger">${S.ledger.slice(0, 25).map((l) => `<li><span>${esc(l.reason)}<small>${new Date(l.ts).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small></span><b class="${l.n >= 0 ? "good" : "bad"}">${l.n >= 0 ? "+" : ""}${l.n}</b></li>`).join("") || `<li class="muted">No transactions yet.</li>`}</ul>
    </div>
  </section>`;
}

/* ---- shop ---- */
function renderShop() {
  return `<section>
    <div class="shop-head"><h1>🏪 Entertainment District </h1><div class="purse">🪙 <b>${S.points.toLocaleString()}</b> coins</div></div>
    <p class="lede">Spend what you earned. Entertainment is only fun when it's earned.</p>
    <div class="shop">${S.rewards.map((r) => `<div class="reward ${S.points >= r.cost ? "" : "poor"}">
      <button class="icon-btn del" data-action="del-reward" data-id="${r.id}" title="Remove reward">✕</button>
      <div class="r-icon">${esc(r.icon)}</div><div class="r-name">${esc(r.name)}</div>
      <button class="primary" data-action="buy" data-id="${r.id}">${r.cost} 🪙</button></div>`).join("")}
      <div class="reward add">
        <input id="rw-icon" placeholder="🎁" maxlength="4" class="r-icon-in">
        <input id="rw-name" placeholder="New reward">
        <input id="rw-cost" type="number" min="1" placeholder="Cost">
        <button data-action="add-reward">Add reward</button>
      </div>
    </div>
    <div class="card"><h2>Recent purchases</h2>
      <ul class="ledger">${S.purchases.slice(0, 20).map((p) => `<li><span>${esc(p.icon)} ${esc(p.name)}<small>${new Date(p.ts).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small></span><b class="bad">−${p.cost}</b></li>`).join("") || `<li class="muted">Nothing bought yet.</li>`}</ul>
    </div>
  </section>`;
}

/* ---- titles ---- */
function renderTitles() {
  const p = progress(), list = allTitles();
  const groups = ["Ranks", "Conquests", "Feats"];
  const equipped = S.equippedTitle;
  return `<section>
    <h1>🏆 Hall of Titles</h1>
    <p class="lede">Your displayed title: <b class="gold-text">${esc(equipped ? list.find((t) => t.id === equipped)?.name : rankFor(p.level))}</b>${equipped ? "" : " (your current rank)"}. Click an earned title to show it.</p>
    ${groups.map((g) => `<h2>${g}</h2><div class="titles">${list.filter((t) => t.group === g).map((t) => `
      <div class="title-card ${t.earned ? "earned" : "locked"} ${equipped === t.id ? "equipped" : ""}" ${t.earned ? `data-action="equip" data-id="${t.id}"` : ""}>
        <div class="t-icon">${t.icon || (t.earned ? "🏆" : "🔒")}</div>
        <div class="t-name">${esc(t.name)}</div>
        <div class="t-desc">${esc(t.desc)}</div>
        ${t.earned ? (equipped === t.id ? `<span class="pill gold">Displayed</span>` : "") : `<div class="mini"><i style="width:${(t.prog * 100).toFixed(0)}%"></i></div>${t.progText ? `<small class="muted">${t.progText}</small>` : ""}`}
      </div>`).join("")}</div>`).join("")}
  </section>`;
}

/* ---- settings ---- */
function renderSettings() {
  const s = S.settings;
  return `<section class="settings">
    <h1>⚙️ Settings</h1>
    <div class="card"><h2>Daily quests</h2>
      <table class="qtable"><thead><tr><th>Quest</th><th>Type</th><th>Target</th><th></th></tr></thead><tbody>
      ${S.quests.map((q) => `<tr>
        <td><input data-bind="quest:${q.id}:name" value="${esc(q.name)}"></td>
        <td><select data-bind="quest:${q.id}:type">${["check", "hours", "revise"].map((t) => `<option value="${t}" ${q.type === t ? "selected" : ""}>${{ check: "Tick manually", hours: "Study hours", revise: "Revisions" }[t]}</option>`).join("")}</select></td>
        <td>${q.type === "check" ? "–" : `<input type="number" step="0.5" min="0.5" data-bind="quest:${q.id}:target" value="${q.target ?? 1}">`}</td>
        <td><button class="icon-btn" data-action="del-quest" data-id="${q.id}" title="Delete">✕</button></td></tr>`).join("")}
      </tbody></table>
      <button data-action="add-quest">+ Add quest</button>
      <p class="muted small">Only one quest should be the “Study hours” type. It decides whether a day counts as missed.</p>
    </div>
    <div class="card"><h2>Rules</h2>
      <div class="form">
        <label>Coins per full hour studied<input type="number" min="0" data-bind="set:coinsPerHour" value="${s.coinsPerHour}"></label>
        <label>Coins per topic finished<input type="number" min="0" data-bind="set:coinsPerTopic" value="${s.coinsPerTopic}"></label>
        <label>Coins per daily quest<input type="number" min="0" data-bind="set:coinsPerQuest" value="${s.coinsPerQuest}"></label>
        <label>Coins per revision<input type="number" min="0" data-bind="set:coinsPerRevision" value="${s.coinsPerRevision}"></label>
        <label>Coins lost per missed quest<input type="number" min="0" data-bind="set:missedQuestPenalty" value="${s.missedQuestPenalty}"></label>
        <label>Focus session (minutes)<input type="number" min="1" max="180" data-bind="set:focusMin" value="${s.focusMin}"></label>
        <label>Short break (minutes)<input type="number" min="1" max="60" data-bind="set:shortMin" value="${s.shortMin}"></label>
        <label>Long break (minutes)<input type="number" min="1" max="120" data-bind="set:longMin" value="${s.longMin}"></label>
        <label>Long break after every … focus sessions<input type="number" min="1" max="12" data-bind="set:longEvery" value="${s.longEvery}"></label>
        <label>Test pass mark (%)<input type="number" min="0" max="100" data-bind="set:passMark" value="${s.passMark}"></label>
        <label>Rest days per month<input type="number" min="0" max="31" data-bind="set:restPerMonth" value="${s.restPerMonth}"></label>
      </div>
    </div>
    <div class="card"><h2>How XP works</h2>
      <p class="muted small">Each subject's XP comes from its official exam marks (1 mark = ${XP_PER_MARK} XP). Prelims counts ×${PRELIMS_BOOST}, since it's the first exam.
        Every topic in a subject is worth the same; finishing a subtopic locks in an equal share of its topic's remaining XP.
        ${CP_SHARE * 100}% of each subject's XP sits in its checkpoints and boss. Subject levels go up by 1 for every ${XP_PER_SUBJECT_LEVEL} XP of the subject.</p>
      <table class="xptable"><thead><tr><th>Subject</th><th>Marks</th><th>Max XP</th><th>Max Lv</th></tr></thead><tbody>
      ${WORLDS.map((w) => `<tr><td>${w.icon} ${esc(w.name)}${w.qualifying ? ` <small class="muted">(qualifying)</small>` : ""}</td><td>${Math.round(w.marks * 10) / 10}${w.boost > 1 ? ` ×${w.boost}` : ""}</td><td>${fmtXP(w.xp)}</td><td>${w.maxLevel}</td></tr>`).join("")}
      </tbody></table>
      <p class="muted small">Total: ${fmtXP(TOTAL_XP)} XP = Level 100.</p>
    </div>
    <div class="card"><h2>Save file</h2>
      <p class="muted small">Progress saves automatically, with a daily backup kept for 30 days.</p>
      <div class="row"><button data-action="export">⬇ Export save</button><button data-action="import">⬆ Import save</button><input type="file" id="import-file" accept=".json" hidden>
      <button class="danger" data-action="reset">Reset all progress</button></div>
    </div>
  </section>`;
}

/* ---------------- toasts & ticking ---------------- */
function toast(msg, kind = "", ms = 4000) {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = msg;
  document.getElementById("toasts").appendChild(el);
  setTimeout(() => el.classList.add("out"), ms);
  setTimeout(() => el.remove(), ms + 400);
}

let lastDay = null;
function tick() {
  if (S.pomo.running) {
    if (Date.now() >= S.pomo.start + S.pomo.dur) { pomoFinish(); commit(); }
    else {
      const left = fmtClock(pomoLeft());
      document.querySelectorAll(".clock").forEach((c) => (c.textContent = left));
      document.title = `${POMO[S.pomo.phase].icon} ${left} · UPSC Study Quest`;
    }
  } else if (document.title !== "UPSC Study Quest") document.title = "UPSC Study Quest";
  const t = todayStr();
  if (lastDay && lastDay !== t) { lastDay = t; processMissedDays(); commit(); return; }
  lastDay = t;
}

/* ---------------- events ---------------- */
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const fn = actions[el.dataset.action];
  if (fn) fn(el);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.dataset?.enter) actions[e.target.dataset.enter](e.target);
  if (e.key === "Escape" && ui.node) actions["close-panel"]();
});
document.addEventListener("change", (e) => {
  const b = e.target.dataset?.bind;
  if (e.target.id === "import-file") {
    const f = e.target.files[0];
    if (!f) return;
    f.text().then((txt) => {
      try {
        const data = JSON.parse(txt);
        if (!data.nodes || !data.days) throw new Error("not a save file");
        adopt(data);
        toast("Save imported.");
        commit();
      } catch { toast("That file isn't a valid save.", "bad"); }
    });
    return;
  }
  if (!b) return;
  const parts = b.split(":");
  const num = e.target.type === "number";
  const val = num ? Number(e.target.value) : e.target.value;
  if (parts[0] === "set") S.settings[parts[1]] = val;
  if (parts[0] === "quest") {
    const q = S.quests.find((x) => x.id === parts[1]);
    q[parts[2]] = val;
    if (parts[2] === "type" && val !== "check" && !q.target) q.target = val === "hours" ? 4 : 1;
  }
  commit();
});

/* ---------------- boot ---------------- */
(async function boot() {
  await load();
  const [view, wid] = location.hash.slice(1).split("/");
  if (view === "world" && WORLD_BY_ID[wid]) ui = { view, world: wid, node: null, open: null };
  else if (["map", "quests", "shop", "titles", "settings"].includes(view)) ui.view = view;
  processMissedDays();
  syncAutoQuests();
  syncHourCoins();
  syncTopicCoins();
  checkUnlocks();
  save();
  render();
  ensurePush();
  setInterval(tick, 1000);
})();
