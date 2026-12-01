"use strict";
/* ============================================================
   UPSC Study Quest
   XP  -> from finishing topics + passing checkpoints (drives level 1-100)
   Points -> from daily quests + daily goal bonus (spent in the shop)
   ============================================================ */

const CP_EVERY = 4;                      // a checkpoint after every 4 topics
const RUST_DAYS = [7, 21, 45, 90, 180];  // revision intervals (days) after each revision
const RUST_KEEP = 0.75;                  // rusty topics keep 75% of their XP until revised
const CP_XP = 150, BOSS_XP = 300;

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

/* ---------------- world model from syllabus ---------------- */
const WORLDS = [];
const WORLD_BY_ID = {};
const NODE_BY_ID = {};
for (const saga of window.SYLLABUS) {
  for (const w of saga.worlds) {
    const topics = w.topics.map(([text, weight], i) => ({ id: `${w.id}-t${i + 1}`, kind: "topic", num: i + 1, text, weight, xp: weight * 100 }));
    const segCount = topics.length <= 5 ? 1 : Math.ceil(topics.length / CP_EVERY);
    const nodes = [];
    for (let s = 0; s < segCount; s++) {
      const chunk = segCount === 1 ? topics : topics.slice(s * CP_EVERY, (s + 1) * CP_EVERY);
      chunk.forEach((t) => { t.seg = s; nodes.push(t); });
      const last = s === segCount - 1;
      nodes.push({
        id: last ? `${w.id}-boss` : `${w.id}-cp${s + 1}`,
        kind: last ? "boss" : "checkpoint", seg: s,
        text: last ? `Final Boss of ${w.name}` : `Checkpoint ${s + 1}`,
        xp: last ? BOSS_XP : CP_XP,
      });
    }
    const world = { ...w, sagaId: saga.id, sagaName: saga.name, nodes };
    WORLDS.push(world);
    WORLD_BY_ID[w.id] = world;
    nodes.forEach((n) => (NODE_BY_ID[n.id] = { node: n, world }));
  }
}
const TOTAL_XP = WORLDS.reduce((a, w) => a + w.nodes.reduce((b, n) => b + n.xp, 0), 0);

/* ---------------- state ---------------- */
function defaultState() {
  const t = todayStr();
  return {
    version: 1,
    created: t,
    lastProcessed: addDays(t, -1),
    points: 0,
    lifetimePoints: 0,
    totalRevisions: 0,
    ledger: [],
    purchases: [],
    nodes: {},
    days: {},
    activeWorld: "p-polity",
    timer: null,
    equippedTitle: null,
    seenTitles: null,
    lastLevel: null,
    quests: [
      { id: "q-hours", name: "Study 4 hours", type: "hours", target: 4, points: 100 },
      { id: "q-ca", name: "Read the newspaper / current affairs", type: "check", points: 30 },
      { id: "q-pyq", name: "Solve 20 PYQs", type: "check", points: 30 },
      { id: "q-rev", name: "Revise one topic", type: "revise", target: 1, points: 20 },
    ],
    rewards: [
      { id: "r1", icon: "📺", name: "1 hour of YouTube / gaming", cost: 100 },
      { id: "r2", icon: "🎬", name: "A movie or a long show session", cost: 200 },
      { id: "r3", icon: "🍕", name: "Treat yourself / eat out", cost: 250 },
      { id: "r4", icon: "🏖️", name: "A full day off", cost: 600 },
    ],
    settings: { penaltyPct: 20, passMark: 60, dailyBonus: 50, restPerMonth: 4 },
  };
}

let S = null;
let ui = { view: "map", world: null, node: null };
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
  S.settings = Object.assign(defaultState().settings, S.settings);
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

function segUnlocked(world, seg) {
  if (seg === 0) return true;
  const cp = world.nodes.find((n) => n.kind !== "topic" && n.seg === seg - 1);
  return !!S.nodes[cp.id]?.passed;
}
// topic: locked | open | done | rusty      checkpoint/boss: locked | sealed | open | done
function nodeStatus(world, node) {
  if (!segUnlocked(world, node.seg)) return "locked";
  const st = S.nodes[node.id] || {};
  if (node.kind === "topic") return st.done ? (isRusty(node.id) ? "rusty" : "done") : "open";
  if (st.passed) return "done";
  const ready = world.nodes.every((n) => n.kind !== "topic" || n.seg !== node.seg || S.nodes[n.id]?.done);
  return ready ? "open" : "sealed";
}

function earnedXP(node) {
  const st = S.nodes[node.id];
  if (!st) return 0;
  if (node.kind !== "topic") return st.passed ? node.xp : 0;
  if (st.done) return isRusty(node.id) ? Math.round(node.xp * RUST_KEEP) : node.xp;
  const subs = st.subs || [];
  return subs.length ? Math.floor((node.xp * subs.filter((s) => s.done).length) / subs.length) : 0;
}

function progress() {
  let earned = 0;
  for (const w of WORLDS) for (const n of w.nodes) earned += earnedXP(n);
  const level = earned >= TOTAL_XP ? 100 : 1 + Math.floor((99 * earned) / TOTAL_XP);
  const per = TOTAL_XP / 99;
  const into = level === 100 ? 1 : (earned - (level - 1) * per) / per;
  return { earned, total: TOTAL_XP, level, into };
}
function worldProgress(w) {
  const tot = w.nodes.reduce((a, n) => a + n.xp, 0);
  return w.nodes.reduce((a, n) => a + earnedXP(n), 0) / tot;
}
const worldComplete = (w) => w.nodes.every((n) => (n.kind === "topic" ? S.nodes[n.id]?.done : S.nodes[n.id]?.passed));
const rankFor = (lvl) => RANKS.filter(([l]) => lvl >= l).pop()[1];

/* ---------------- quests & points ---------------- */
const hoursQuest = () => S.quests.find((q) => q.type === "hours");

function setQuest(q, done, d = todayStr()) {
  const dy = day(d);
  if (!!dy.quests[q.id] === done) return;
  if (done) { dy.quests[q.id] = true; addPoints(q.points, `Quest: ${q.name}`); toast(`Quest complete: ${q.name} (+${q.points} 🪙)`, "gold"); }
  else { delete dy.quests[q.id]; addPoints(-q.points, `Quest undone: ${q.name}`); }
  const all = S.quests.length > 0 && S.quests.every((x) => dy.quests[x.id]);
  if (all && !dy.bonus) { dy.bonus = true; addPoints(S.settings.dailyBonus, "Daily goal complete: bonus"); toast(`Daily goal complete! Bonus +${S.settings.dailyBonus} 🪙`, "gold"); }
  else if (!all && dy.bonus) { dy.bonus = false; addPoints(-S.settings.dailyBonus, "Daily bonus revoked"); }
}

function syncAutoQuests() {
  const dy = S.days[todayStr()] || { hours: 0 };
  for (const q of S.quests) {
    if (q.type === "hours") setQuest(q, (dy.hours || 0) >= q.target - 1e-9);
    if (q.type === "revise") setQuest(q, (dy.revised || 0) >= (q.target || 1));
  }
}

// A missed day = the study-hours quest was not completed and it was not a booked rest day.
function processMissedDays() {
  const yesterday = addDays(todayStr(), -1);
  const hq = hoursQuest();
  const missed = [];
  for (let d = addDays(S.lastProcessed, 1); d <= yesterday; d = addDays(d, 1)) {
    if (d < S.created) continue;
    const dy = S.days[d];
    const met = !hq || (dy && dy.hours >= hq.target - 1e-9);
    if (met || dy?.rest) continue;
    const pen = Math.floor((Math.max(0, S.points) * S.settings.penaltyPct) / 100);
    addPoints(-pen, `Missed day (${niceDate(d)}): -${S.settings.penaltyPct}%`);
    day(d).penalty = pen;
    missed.push(`${niceDate(d)}: -${pen}`);
  }
  if (S.lastProcessed < yesterday) S.lastProcessed = yesterday;
  if (missed.length) toast(`You missed ${missed.length} day(s). Points lost. ${missed.join(", ")}`, "bad", 9000);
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
function timerElapsed() { return S.timer ? Date.now() - S.timer.start : 0; }
function fmtClock(ms) {
  const s = Math.floor(ms / 1000);
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/* ---------------- titles ---------------- */
function stats() {
  let topicsDone = 0, cpPassed = 0;
  for (const w of WORLDS) for (const n of w.nodes) {
    if (n.kind === "topic" && S.nodes[n.id]?.done) topicsDone++;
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
    ["pts5k", "Treasure Hoarder", "Earn 5,000 points in total", st.lifetime, 5000],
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
  if (p.level > S.lastLevel) toast(`⬆️ LEVEL UP! You are now level ${p.level}`, "level", 6000);
  S.lastLevel = p.level;
}

/* ---------------- actions ---------------- */
function commit() { syncAutoQuests(); checkUnlocks(); save(); render(); }

const actions = {
  nav: (el) => { ui.view = el.dataset.view; ui.node = null; render(); window.scrollTo(0, 0); },
  "open-world": (el) => { ui.view = "world"; ui.world = el.dataset.id; ui.node = null; render(); window.scrollTo(0, 0); },
  "open-active": () => actions["open-world"]({ dataset: { id: S.activeWorld } }),
  "set-active": (el) => { S.activeWorld = el.dataset.id; toast(`Your current world is now ${WORLD_BY_ID[el.dataset.id].name}`); commit(); },
  "select-node": (el) => { ui.node = el.dataset.id; render(); },
  "close-panel": () => { ui.node = null; render(); },

  "complete-topic": (el) => {
    const st = ns(el.dataset.id);
    Object.assign(st, { done: true, doneDate: todayStr(), lastRev: null, revs: 0 });
    (st.subs || []).forEach((s) => (s.done = true));
    toast(`Topic conquered! +${NODE_BY_ID[el.dataset.id].node.xp} XP`, "xp");
    commit();
  },
  "undo-topic": (el) => {
    if (!confirm("Mark this topic as not done? Its XP will be removed.")) return;
    const st = ns(el.dataset.id);
    st.done = false;
    (st.subs || []).forEach((s) => (s.done = false));
    commit();
  },
  revise: (el) => {
    const st = ns(el.dataset.id);
    st.lastRev = todayStr();
    st.revs = (st.revs || 0) + 1;
    S.totalRevisions++;
    const dy = day(todayStr());
    dy.revised = (dy.revised || 0) + 1;
    toast(`Revised! Next revision in ${RUST_DAYS[Math.min(st.revs, RUST_DAYS.length - 1)]} days.`, "xp");
    commit();
  },
  "add-sub": (el) => {
    const input = document.getElementById("sub-input");
    const name = input.value.trim();
    if (!name) return;
    const st = ns(el.dataset.id);
    (st.subs ||= []).push({ id: uid(), name, done: false });
    if (st.done) st.done = false;
    commit();
    document.getElementById("sub-input")?.focus();
  },
  "toggle-sub": (el) => {
    const st = ns(el.dataset.id);
    const sub = st.subs.find((s) => s.id === el.dataset.sub);
    sub.done = !sub.done;
    const all = st.subs.every((s) => s.done);
    if (all && !st.done) { Object.assign(st, { done: true, doneDate: todayStr(), lastRev: null, revs: 0 }); toast(`All subtopics done. Topic conquered! +${NODE_BY_ID[el.dataset.id].node.xp} XP`, "xp"); }
    if (!all && st.done) st.done = false;
    commit();
  },
  "del-sub": (el) => {
    const st = ns(el.dataset.id);
    st.subs = st.subs.filter((s) => s.id !== el.dataset.sub);
    commit();
  },
  "submit-score": (el) => {
    const v = Number(document.getElementById("score-input").value);
    if (!(v >= 0 && v <= 100)) return toast("Enter a score between 0 and 100.", "bad");
    const st = ns(el.dataset.id);
    (st.attempts ||= []).push({ date: todayStr(), score: v });
    if (v >= S.settings.passMark) {
      st.passed = true; st.score = v;
      const n = NODE_BY_ID[el.dataset.id].node;
      toast(n.kind === "boss" ? `🐉 BOSS DEFEATED with ${v}%! +${n.xp} XP` : `🛡️ Checkpoint cleared with ${v}%! +${n.xp} XP. New topics unlocked.`, "xp", 6000);
    } else toast(`${v}%. Not enough this time (need ${S.settings.passMark}%). Revise and try again.`, "bad");
    commit();
  },

  "timer-toggle": () => {
    if (S.timer) {
      const start = S.timer.start, end = Date.now();
      const h = (end - start) / 36e5;
      if (h > 10 && !confirm(`The timer ran for ${hrs(h)} hours. Log all of it?\n(Cancel to discard this session.)`)) { S.timer = null; commit(); return; }
      S.timer = null;
      logTime(start, end);
      toast(`Logged ${hrs(h)} h of study.`);
    } else S.timer = { start: Date.now() };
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
    toast(`Rest day booked for ${niceDate(d)}. No penalty that day.`);
    commit();
  },
  "cancel-rest": (el) => { day(el.dataset.d).rest = false; commit(); },

  buy: (el) => {
    const r = S.rewards.find((x) => x.id === el.dataset.id);
    if (S.points < r.cost) return toast("Not enough points. Back to the books!", "bad");
    if (!confirm(`Spend ${r.cost} points on “${r.name}”?`)) return;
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

  "add-quest": () => { S.quests.push({ id: uid(), name: "New quest", type: "check", points: 20 }); commit(); },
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
  const aw = WORLD_BY_ID[S.activeWorld];
  return `
  <div class="hud-left">
    <div class="lvl"><span>LV</span><b>${p.level}</b></div>
    <div class="hud-xp">
      <div class="hud-title">${esc(title)}</div>
      <div class="xpbar"><i style="width:${(p.into * 100).toFixed(1)}%"></i></div>
      <div class="hud-sub">${p.earned.toLocaleString()} / ${p.total.toLocaleString()} XP · ${((p.earned / p.total) * 100).toFixed(1)}% of the syllabus</div>
    </div>
  </div>
  <button class="hud-world" data-action="open-active" title="Open your current world">
    <span class="hw-icon">${aw.icon}</span><span><small>Current world</small>${esc(aw.name)}</span>
  </button>
  <div class="hud-right">
    <div class="stat" title="Points: spend them in the shop"><span class="coin">🪙</span><b>${S.points.toLocaleString()}</b></div>
    <div class="stat" title="Study hours today"><span>⏳</span><b>${hrs(dy.hours || 0)}${hq ? `<small>/${hq.target}h</small>` : "h"}</b></div>
    <button class="timer-btn ${S.timer ? "running" : ""}" data-action="timer-toggle">
      ${S.timer ? `■ <span class="clock">${fmtClock(timerElapsed())}</span>` : "▶ Start studying"}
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

function renderMap() {
  const colX = [140, 380, 620, 860];
  let y = 30;
  const pts = [], banners = [];
  for (const saga of window.SYLLABUS) {
    banners.push({ y: y + 30, name: saga.name });
    y += 90;
    saga.worlds.forEach((w, i) => {
      const row = Math.floor(i / 4);
      let col = i % 4;
      if (row % 2) col = 3 - col;
      pts.push({ w: WORLD_BY_ID[w.id], x: colX[col], y: y + row * 210 + 70 });
    });
    y += Math.ceil(saga.worlds.length / 4) * 210 + 20;
  }
  let paths = "";
  for (let i = 0; i < pts.length - 1; i++) {
    const done = worldComplete(pts[i].w);
    paths += `<path class="road ${done ? "done" : ""}" d="${curve(pts[i], pts[i + 1])}"/>`;
  }
  const r = 56, C = 2 * Math.PI * (r + 8);
  const worlds = pts.map(({ w, x, y }) => {
    const pr = worldProgress(w), active = w.id === S.activeWorld, done = worldComplete(w);
    return `<g class="world ${active ? "active" : ""} ${done ? "complete" : ""}" data-action="open-world" data-id="${w.id}" transform="translate(${x},${y})">
      <circle class="halo" r="${r + 20}"/>
      <circle class="ring-bg" r="${r + 8}"/>
      <circle class="ring" r="${r + 8}" stroke-dasharray="${(C * pr).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90)"/>
      <circle class="disc" r="${r}"/>
      <text class="icon" y="15" text-anchor="middle">${w.icon}</text>
      <text class="wname" y="${r + 38}" text-anchor="middle">${esc(w.name)}</text>
      <text class="wpct" y="${r + 58}" text-anchor="middle">${done ? "✦ CONQUERED ✦" : Math.round(pr * 100) + "%"}</text>
      ${active ? `<text class="flag" y="${-r - 26}" text-anchor="middle">⚑ CURRENT</text>` : ""}
    </g>`;
  }).join("");
  const bannerSvg = banners.map((b) => `<g class="banner" transform="translate(500,${b.y})">
      <rect x="${-Math.max(190, b.name.length * 9.5 + 30)}" y="-26" width="${2 * Math.max(190, b.name.length * 9.5 + 30)}" height="44" rx="6"/>
      <text y="4" text-anchor="middle">${esc(b.name)}</text></g>`).join("");
  return `<section class="map-wrap">
    <p class="lede">Your journey from Level 1 to 100. Study one world at a time. Click a world to enter it.</p>
    <svg class="map" viewBox="0 0 1000 ${y}" role="img" aria-label="World map">${paths}${bannerSvg}${worlds}</svg>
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
  const pts = w.nodes.map((n, i) => {
    const row = Math.floor(i / perRow);
    let col = i % perRow;
    if (row % 2) col = perRow - 1 - col;
    return { n, x: colX(col), y: 80 + row * rowH };
  });
  lastPerRow = perRow;
  const H = 80 + Math.ceil(w.nodes.length / perRow) * rowH - 40;
  let paths = "";
  for (let i = 0; i < pts.length - 1; i++) {
    const s = nodeStatus(w, pts[i].n);
    paths += `<path class="road small ${s === "done" || s === "rusty" ? "done" : ""}" d="${curve(pts[i], pts[i + 1], 80, VW / 2)}"/>`;
  }
  const nodes = pts.map(({ n, x, y }) => {
    const s = nodeStatus(w, n), sel = ui.node === n.id;
    const first = n.text.split("\n")[0];
    const label = n.kind === "topic" ? (first.length > maxLabel ? first.slice(0, maxLabel - 1) + "…" : first) : n.kind === "boss" ? "FINAL BOSS" : n.text;
    let shape, inner;
    if (n.kind === "topic") {
      shape = `<circle class="shape" r="30"/>`;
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
  const pr = worldProgress(w), active = w.id === S.activeWorld;
  const done = w.nodes.filter((n) => n.kind === "topic" && S.nodes[n.id]?.done).length, tot = w.nodes.filter((n) => n.kind === "topic").length;
  return `<section class="world-view ${ui.node ? "with-panel" : ""}">
    <div class="world-main">
      <div class="world-head">
        <button class="ghost" data-action="nav" data-view="map">← World map</button>
        <div class="wh-title"><span class="wh-icon">${w.icon}</span><div><h1>${esc(w.name)}</h1><p>${esc(w.source)}</p></div></div>
        <div class="wh-side">
          <div class="wh-prog"><b>${Math.round(pr * 100)}%</b><small>${done}/${tot} topics</small></div>
          ${active ? `<span class="pill gold">⚑ Current world</span>` : `<button data-action="set-active" data-id="${w.id}">⚑ Make this my current world</button>`}
        </div>
      </div>
      <p class="hint">Conquering this world earns the title <b>“${esc(w.title)}”</b>. Big topic? Click it and split it into subtopics.</p>
      <svg class="worldmap" viewBox="0 0 ${VW} ${H}">${paths}${nodes}</svg>
    </div>
    ${ui.node ? `<aside class="panel">${renderPanel(w, NODE_BY_ID[ui.node].node)}</aside>` : ""}
  </section>`;
}

function renderPanel(w, n) {
  const s = nodeStatus(w, n), st = S.nodes[n.id] || {};
  const close = `<button class="x" data-action="close-panel" aria-label="Close">✕</button>`;
  const statusChip = { locked: `<span class="pill">🔒 Locked</span>`, sealed: `<span class="pill">🔒 Sealed</span>`, open: `<span class="pill blue">⚔ Available</span>`, done: `<span class="pill green">✓ ${n.kind === "topic" ? "Conquered" : "Cleared"}</span>`, rusty: `<span class="pill rust">⟳ Rusty: needs revision</span>` }[s];

  if (n.kind === "topic") {
    const subs = st.subs || [];
    const due = dueDate(n.id);
    const prevCp = w.nodes.find((x) => x.kind !== "topic" && x.seg === n.seg - 1);
    return `${close}
      <div class="p-kicker">Topic ${n.num} · ${n.xp} XP</div>
      <h2 class="p-title">${esc(n.text)}</h2>
      ${statusChip}
      ${s === "locked" ? `<p class="muted">Clear <b>${esc(prevCp.text)}</b> to unlock this topic.</p>` : ""}
      ${s === "rusty" ? `<p class="warn">This topic has gone rusty. It only gives ${RUST_KEEP * 100}% of its XP until you revise it.</p>` : ""}
      ${st.done ? `<div class="kv"><span>Completed</span><b>${niceDate(st.doneDate)}</b><span>Revisions</span><b>${st.revs || 0}</b><span>Next revision</span><b>${niceDate(due)}${s === "rusty" ? " (overdue)" : ` (in ${diffDays(todayStr(), due)} days)`}</b></div>` : ""}
      <div class="p-actions">
        ${s === "open" ? `<button class="primary" data-action="complete-topic" data-id="${n.id}">⚔ Mark topic complete (+${n.xp} XP)</button>` : ""}
        ${st.done ? `<button class="primary" data-action="revise" data-id="${n.id}">📖 I revised this today</button>` : ""}
      </div>
      ${s !== "locked" ? `<h3>Subtopics</h3>
      <p class="muted small">Split big topics into parts you can finish. Each part gives its share of the XP, and the topic completes when every part is done.</p>
      <ul class="subs">${subs.map((x) => `<li class="${x.done ? "done" : ""}">
          <button class="chk" data-action="toggle-sub" data-id="${n.id}" data-sub="${x.id}">${x.done ? "✓" : ""}</button>
          <span>${esc(x.name)}</span>
          <button class="icon-btn" data-action="del-sub" data-id="${n.id}" data-sub="${x.id}" title="Remove">✕</button></li>`).join("")}
      </ul>
      <div class="row"><input id="sub-input" placeholder="e.g. Fundamental Rights" data-enter="add-sub" data-id="${n.id}"><button data-action="add-sub" data-id="${n.id}">Add</button></div>` : ""}
      ${st.done ? `<p class="undo"><button class="link" data-action="undo-topic" data-id="${n.id}">Undo completion</button></p>` : ""}`;
  }

  const covered = w.nodes.filter((x) => x.kind === "topic" && x.seg === n.seg);
  const attempts = st.attempts || [];
  return `${close}
    <div class="p-kicker">${n.kind === "boss" ? "Final Boss" : "Checkpoint"} · ${n.xp} XP</div>
    <h2 class="p-title">${n.kind === "boss" ? "🐉 " : "🛡️ "}${esc(n.text)}</h2>
    ${statusChip}
    <h3>Covers</h3>
    <ul class="covers">${covered.map((x) => `<li class="${S.nodes[x.id]?.done ? "done" : ""}">${S.nodes[x.id]?.done ? "✓" : "○"} ${esc(short(x.text, 90))}</li>`).join("")}</ul>
    ${s === "locked" ? `<p class="muted">Clear the earlier checkpoint first.</p>` : ""}
    ${s === "sealed" ? `<p class="muted">Finish every topic above to break the seal.</p>` : ""}
    ${s === "open" ? `<p>Take a test on these topics, using PYQs or a sectional mock. Enter your score below. You need <b>${S.settings.passMark}%</b> to pass.</p>
      <p class="muted small">AI-generated tests from your PDFs are coming in the next version.</p>
      <div class="row"><input id="score-input" type="number" min="0" max="100" placeholder="Score %" data-enter="submit-score" data-id="${n.id}"><button class="primary" data-action="submit-score" data-id="${n.id}">Submit score</button></div>` : ""}
    ${st.passed ? `<p class="good">Cleared with ${st.score}%.</p>` : ""}
    ${attempts.length ? `<h3>Attempts</h3><ul class="attempts">${attempts.map((a) => `<li><span>${niceDate(a.date)}</span><b class="${a.score >= S.settings.passMark ? "good" : "bad"}">${a.score}%</b></li>`).join("")}</ul>` : ""}`;
}

/* ---- quests ---- */
function renderQuests() {
  const t = todayStr(), dy = S.days[t] || { hours: 0, quests: {} };
  const hq = hoursQuest();
  const pct = hq ? Math.min(1, (dy.hours || 0) / hq.target) : 0;
  const quests = S.quests.map((q) => {
    const done = !!dy.quests?.[q.id];
    const sub = q.type === "hours" ? `${hrs(dy.hours || 0)} / ${q.target} h · completes automatically` : q.type === "revise" ? "Completes when you revise a topic" : "Tick it off when done";
    return `<li class="quest ${done ? "done" : ""}" data-action="toggle-quest" data-id="${q.id}">
      <span class="qchk">${done ? "✓" : ""}</span>
      <span class="qtext"><b>${esc(q.name)}</b><small>${sub}</small></span>
      <span class="qpts">+${q.points} 🪙</span></li>`;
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
    if (n.kind !== "topic" || !S.nodes[n.id]?.done) continue;
    queue.push({ n, w, due: dueDate(n.id) });
  }
  queue.sort((a, b) => (a.due < b.due ? -1 : 1));
  const rusty = queue.filter((q) => q.due <= t), soon = queue.filter((q) => q.due > t).slice(0, 5);
  const qItem = ({ n, w, due }) => `<li><span class="qi-icon">${w.icon}</span><span class="qi-text">${esc(short(n.text, 60))}<small>${due <= t ? `overdue since ${niceDate(due)}` : `due ${niceDate(due)}`}</small></span>${due <= t ? `<button data-action="revise" data-id="${n.id}">Revise</button>` : ""}</li>`;

  const restDays = Object.entries(S.days).filter(([k, v]) => v.rest && k >= t).sort();

  return `<section class="grid2">
    <div class="card">
      <h2>⏳ Study timer</h2>
      <div class="big-clock ${S.timer ? "running" : ""}"><span class="clock">${S.timer ? fmtClock(timerElapsed()) : "00:00:00"}</span></div>
      <button class="primary wide" data-action="timer-toggle">${S.timer ? "■ Stop and log this session" : "▶ Start studying"}</button>
      <div class="progress"><i style="width:${pct * 100}%"></i></div>
      <p class="center muted">Today: <b>${hrs(dy.hours || 0)} h</b>${hq ? ` of ${hq.target} h` : ""}</p>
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
      <div class="bonus ${allDone ? "done" : ""}">${allDone ? `✦ Daily goal complete. +${S.settings.dailyBonus} 🪙 bonus earned ✦` : `Finish every quest for a <b>+${S.settings.dailyBonus} 🪙</b> daily-goal bonus`}</div>
      <p class="muted small">⚠ Missing your hours goal costs <b>${S.settings.penaltyPct}%</b> of your points the next day. Your points never drop below 0. Book a rest day in advance to skip the penalty.</p>
      <h3>🏕️ Rest days <small class="muted">(${S.settings.restPerMonth} per month)</small></h3>
      <div class="row"><input type="date" id="rest-date" min="${t}"><button data-action="book-rest">Book</button></div>
      <ul class="plain">${restDays.map(([d]) => `<li>${niceDate(d)} <button class="link" data-action="cancel-rest" data-d="${d}">cancel</button></li>`).join("") || `<li class="muted small">None booked.</li>`}</ul>
    </div>
    <div class="card">
      <h2>⟳ Revision queue</h2>
      ${rusty.length ? `<p class="warn small">${rusty.length} rusty topic(s) are losing ${100 - RUST_KEEP * 100}% of their XP.</p><ul class="rq">${rusty.map(qItem).join("")}</ul>` : `<p class="muted">Nothing rusty. Your memory is sharp.</p>`}
      ${soon.length ? `<h3>Coming up</h3><ul class="rq">${soon.map(qItem).join("")}</ul>` : ""}
      <p class="muted small">Topics come due for revision after ${RUST_DAYS.join(", ")} days (the gap grows with each revision).</p>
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
    <div class="shop-head"><h1>🏪 The Tavern</h1><div class="purse">🪙 <b>${S.points.toLocaleString()}</b> points</div></div>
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
      <table class="qtable"><thead><tr><th>Quest</th><th>Type</th><th>Target</th><th>Points</th><th></th></tr></thead><tbody>
      ${S.quests.map((q) => `<tr>
        <td><input data-bind="quest:${q.id}:name" value="${esc(q.name)}"></td>
        <td><select data-bind="quest:${q.id}:type">${["check", "hours", "revise"].map((t) => `<option value="${t}" ${q.type === t ? "selected" : ""}>${{ check: "Tick manually", hours: "Study hours", revise: "Revisions" }[t]}</option>`).join("")}</select></td>
        <td>${q.type === "check" ? "–" : `<input type="number" step="0.5" min="0.5" data-bind="quest:${q.id}:target" value="${q.target ?? 1}">`}</td>
        <td><input type="number" min="0" data-bind="quest:${q.id}:points" value="${q.points}"></td>
        <td><button class="icon-btn" data-action="del-quest" data-id="${q.id}" title="Delete">✕</button></td></tr>`).join("")}
      </tbody></table>
      <button data-action="add-quest">+ Add quest</button>
      <p class="muted small">Only one quest should be the “Study hours” type. It decides whether a day counts as missed.</p>
    </div>
    <div class="card"><h2>Rules</h2>
      <div class="form">
        <label>Missed-day penalty (% of points)<input type="number" min="0" max="100" data-bind="set:penaltyPct" value="${s.penaltyPct}"></label>
        <label>Daily-goal bonus (points)<input type="number" min="0" data-bind="set:dailyBonus" value="${s.dailyBonus}"></label>
        <label>Checkpoint pass mark (%)<input type="number" min="0" max="100" data-bind="set:passMark" value="${s.passMark}"></label>
        <label>Rest days per month<input type="number" min="0" max="31" data-bind="set:restPerMonth" value="${s.restPerMonth}"></label>
      </div>
    </div>
    <div class="card"><h2>Save file</h2>
      <p class="muted small">Progress is saved automatically in <code>data/save.json</code>, with daily backups in <code>data/backups/</code>.</p>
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
  if (S.timer) document.querySelectorAll(".clock").forEach((c) => (c.textContent = fmtClock(timerElapsed())));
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
        S = Object.assign(defaultState(), data);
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
  if (view === "world" && WORLD_BY_ID[wid]) ui = { view, world: wid, node: null };
  else if (["map", "quests", "shop", "titles", "settings"].includes(view)) ui.view = view;
  processMissedDays();
  syncAutoQuests();
  checkUnlocks();
  save();
  render();
  setInterval(tick, 1000);
})();
