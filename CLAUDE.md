# UPSC Study Quest (repo: sololeveling)

A gamified UPSC CSE study tracker, styled as an RPG. The user (the developer) is building it for a friend (she/her). The site was handed over to her on 2026-12-02 (live database wiped for a fresh start), but she has not used it yet, so there is no real data yet. She is preparing for UPSC CSE, targeting **Prelims** next, and her optional subject is **Anthropology**. She uses it on a **laptop and a tablet**.

Live site: https://sololeveling.waseemwhack.workers.dev (Cloudflare Worker `sololeveling`, deployed from GitHub `waseemkhan403/sololeveling`, branch `main`).

## The original idea (do not drift from it)
These are the user's own decisions. Don't re-argue them or quietly change them. If a request seems to conflict with one, ask first.

- **Level 1 → 100 = the whole syllabus finished.** Level is driven only by **XP**.
- **XP comes from finishing subtopics** (plus a small share from checkpoints/bosses). Decided 2026-12-02:
  - **Each subject's max XP = its official exam marks** (1 mark = 10 XP). Prelims GS (200 marks) is split equally across its 7 subjects. Qualifying papers count their marks (CSAT 200, English 300).
  - **Prelims XP ×3**, because it's her first exam and the user wants her motivated. Finishing all of Prelims ≈ Lv 37.
  - **English Comprehension & Precis is its own world** (`m-eng`), separate from the Essay.
  - **Every topic in a subject is worth the same XP.** 10% of the subject's XP goes to its checkpoints (the boss counts double). The other 90% is split equally across its topics.
  - **Inside a topic**, finishing a subtopic locks in an equal share of the topic's *remaining* XP: (topic XP − XP already locked) ÷ unfinished subtopics.
  - **She can add her own subtopics.** They appear on the map, and only the remaining XP is re-split between unfinished subtopics.
  - **Two kinds of level:** the overall level (1–100) plus a **level per subject**, scaled by weightage (1 subject level per 100 XP of that subject).
  - **Revision and rust work per subtopic.**
- **Subtopics on the map:** topics are nodes on the road. Tapping a topic opens a branch below it with its subtopic nodes, and tapping again closes it.
- **Coins (🪙) are separate from XP** and are **spent in the Shop on entertainment** rewards. They're stored as `S.points`. The coin rules, decided 2026-12-02, are editable in Settings:
  - +25 for every full hour studied in a day.
  - +100 when a topic is finished (every subtopic done).
  - +20 per daily quest.
  - +20 per revision. Any subtopic can be revised, but the same subtopic pays only once a day.
  - −20 for each daily quest missed, charged the next day. Booked rest days are exempt, and coins never go below 0.
  - There is no daily-goal bonus any more.
  - Undoing anything (hours, a topic, a quest) takes its coins back.
- **"Study X hours" is a daily quest** (the user's preference). It is also the daily goal.
- **Several subjects at once** (changed 2026-12-02; it used to be one subject at a time on a single path). UPSC aspirants prepare Prelims, Mains and Optional in parallel.
  - The world map is a **3D globe** (decided 2026-12-03; it replaced the grid/maze maps, which the user didn't like). It's a fantasy planet she can rotate smoothly (drag), zoom (pinch/scroll), and it spins slowly when idle. It fills the screen below the top bar. Each world is a **destination**: a teleporter pad with a light beam in its exam colour (Prelims gold, Mains blue, Optional purple; gold when conquered, taller when current) and a small label (icon, name, P/M/O letter, Lv and %, ⚑ Current). World positions are **one fixed order** with Prelims/Mains/Optional mixed (`MAP_ORDER` in `app.js`), spread over the planet; the planet's land is generated from a fixed noise seed, so it looks the same on every device. New worlds go at the end. There are **no exam area outlines/tints and no saga heading banners** (the user removed both).
  - Tapping a destination flies the camera to it and shows a card (Subject Lv, progress, "Enter world"); a second tap or the button **enters with a game-style animation**: the camera dives in with warp streaks, a rune portal opens, the world page assembles out of it, and the world's name appears as a title card. "← World map" pulls back out to the globe.
  - **Teleporter** (decided 2026-12-03): every world page has a Teleporter button listing all other destinations. Choosing one collapses the page, a beam of light arcs across the globe to the destination with the camera following, then it dives in. There are no roads between worlds any more.
  - She can mark **any number of current worlds** (`S.activeWorlds`, an array; save v7 migrated the old single `activeWorld`). They show on the map (⚑ CURRENT) and the world page.
- **Top bar** (decided 2026-12-02): only level/title/XP bar, coins and a ⚙️ gear button for Settings. The Pomodoro button was removed from it (the timer lives on the Train page only). The tabs Map, Train, Shop, Titles stay left-aligned (right-aligned was tried and felt too empty). The "Quests" tab is now called **Train** (the route is still `#quests`). The user removed the current-worlds box, today's hours counter and the "● saved" status (removed completely, even save-failure warnings). The XP text under the bar shows XP **inside the current level** out of what the level needs (e.g. "37 / 328 XP", decided 2026-12-03), matching the bar; hovering shows the overall total.
- **Revision is a feature.** Topics go rusty on a spaced schedule and get revised.
- **Pomodoro timer**, decided 2026-12-02. It replaced the stopwatch:
  - Default lengths are 25-minute focus sessions, 5-minute breaks, and a 15-minute long break after every 4 focus sessions. All are editable in Settings.
  - Only focus time counts as study hours, including a session she stops early. Breaks never count.
  - When a phase ends, a chime plays and a pop-up appears. She taps to start the next phase, so nothing runs on its own.
  - There are no extra coins per session.
- **Background sound** (Pomodoro card), decided 2026-12-02:
  - "Rain" or "Stream", one at a time, with a volume slider. It loops until turned off.
  - It's a plain `<audio>` element, so it keeps playing in the background on Android.
  - The choice is per device: the volume is kept in localStorage under `sq-noise-vol`.
  - Files are `public/sounds/rain.wav` and `stream.wav`: 22 kHz mono loops, cross-faded so they repeat without a click.
  - Sources, both free to use without credit:
    - Wikimedia Commons "Rain against the window.ogg" by cori (public domain).
    - "433589 jackthemurray stream-river-water-up-close.wav" by jackthemurray (CC0).
- **Push alerts** when a focus session or break ends, decided 2026-12-02. She has an **Android tablet** (not an iPad) and a laptop.
  - **Alerts are always on.** There's no on/off toggle. The site asks for notification permission when it opens, or on her first tap if the browser requires that, then subscribes the device silently.
  - A cron trigger in the Worker runs every minute. If the saved `S.pomo` phase has ended, it sends an empty web push (VAPID) to every subscribed device.
  - `public/sw.js` then fetches the message text from `/api/push/message` and shows the notification.
  - Alerts arrive up to about 1 minute late. They work only on the live site.
- **Pomodoro card UI:**
  - The title is "Pomodoro Timer". There are no emoji on the title or on the Rain/Stream buttons.
  - "⚙ Timer settings" opens the length settings inline. They're also in Settings → Rules.
- **Daily quests**, decided 2026-12-02: Study 4 hours, Revise one subtopic, and Practice drawing.
- **Checkpoints** after every few topics, and a **final boss** per world. Passing needs a test score ≥ pass mark (**60%**, changed from 80% on 2026-12-02; editable in Settings → Rules). This applies to every AI test.
- **AI tests ("The System")**, decided 2026-12-02. Claude writes and grades every test. There is no hand-typed score any more.
  - Model: **Claude Haiku 5.5** (`claude-haiku-5-5`, effort `low`), chosen to make the $4.99 credit last (≈ 1–2 tenths of a cent per test).
  - Questions come from Claude's own knowledge of the official syllabus text, not from her PDFs.
  - **Finishing a subtopic** (official or her own): a pop-up says "A test has started. Please answer the questions to proceed further." 3 MCQ + 2 short written answers, each worth 20%. MCQs are marked in the browser; written answers are graded 0–10 by Claude with feedback. **Locked until passed**: a fail shows feedback, then a retest with fresh questions.
  - **Checkpoint**: 6 MCQ + 4 short on its topics. **Boss**: 9 MCQ + 6 short on the whole world, harder. Both locked until passed.
  - **Mains worlds** (Essay, English, GS I–IV, and both Anthropology papers), decided 2026-12-02: descriptive answers only, with **no word limit**. Subtopic tests and revisions have 2, checkpoints 3, and bosses 5. Claude is told to take reference from the **last 10 years of UPSC Mains PYQs** (framing, directive words, themes) without claiming a question is a real PYQ. The answer box says "Write your answer." The sizes above (MCQ + short, "Write 2–5 sentences") apply to **Prelims** only.
  - **Revision**: the same 3 + 2 test, but she can close it. The revision (and its coins) counts only on a pass.
  - Topics with several subtopics have **no "mark all complete"** button; each subtopic gets its own test.
  - The open test lives only in that tab: **reloading escapes it** (the user's choice).
  - **If the AI can't be reached** (no key, no credit, offline), the item is marked complete without a test (logged as score `null`, "no test").
  - Scores are kept on `S.nodes[subtopic].tests` (last 10) and `S.nodes[cp].attempts`.
- **Level-ups** show a full-screen celebration pop-up (`showLevelUp` in `app.js`), with no rotating light rays and no shake when the badge lands (both removed 2026-12-03). Reaching **level 2** also shows the user's "You have acquired the qualifications to be a Player" notification image (`public/img/level2.jpg`) with an "Accept" button.
- **Titles**: rank titles by level, one conquest title per world, and feat titles. One title can be equipped.
- **No streaks.** Missed quests cost coins instead (see above). Rest days can be booked (default 4 a month).
- **Map of all levels**, with an **RPG/fantasy look**: dark starry background, gold, Cinzel headings, the 3D globe, dashed roads inside worlds, dragon bosses. Keep new UI in this style.
- **Must work on a tablet** (touch targets ≥44px, bottom-sheet panel, 3 nodes per row at narrow widths) as well as a laptop.
- **Shop reward prices** were set by Claude as a starting point. The user may tune them later.

## Syllabus rule
`public/syllabus.js` is copied **word for word from the official UPSC CSE notification PDF**: Prelims (GS + CSAT), all of Mains (Essay/English, GS I–IV), and **Anthropology Paper I & II** only. No other optionals. Never paraphrase, invent, or "improve" syllabus text. Changes must come from the official notification.

- 3 sagas, 16 worlds, 145 topics, 392 subtopic nodes. Topic entries are `[officialText, subtopics]`. Each world has `marks` (and `qualifying` where relevant).
- **Subtopics use only the official words** (the user's choice). A topic line is split at commas/semicolons, never inside brackets. A piece that can't stand alone (it refers back with "their"/"its", or is only an example in a list) stays joined to its neighbour. Only trailing punctuation and a leading "and"/"-" are trimmed. An empty list means one node (most of Prelims). Never use coaching or NCERT breakdowns.
- **Progress is keyed by position**:
  - topic `<world>-t<n>`
  - official subtopic `<topic>-s<n>`
  - her own subtopic `<topic>~<random>`
  - checkpoint `<world>-cp<n>` and boss `<world>-boss`

  Inserting, removing or reordering topics or subtopics would put her saved progress on the wrong items. Only append, or add new worlds. Anything else needs a migration in `migrate()` in `app.js`. The save is currently `version: 7`. Older saves are migrated automatically.

## Architecture
- `public/`: static app, plain JS with no build step and no framework.
  - `index.html`
  - `style.css`: colour tokens in `:root`, tablet media queries at the end.
  - `syllabus.js`: `window.SYLLABUS`.
  - `app.js`: all logic. State is `S`. It renders innerHTML strings, and events are delegated through `data-action` / `data-bind` / `data-enter`. Views are routed by hash: `#map #quests` (the Train tab) `#shop #titles #settings #world/<id>`.
  - `globe.js`: the 3D world map (ES module, Three.js + GSAP). It lives in `#globe-stage` outside `#view`, so app re-renders never rebuild it. app.js calls `window.Globe` (`update`, `setVisible`, `enter`, `exit`, `teleport`) and the globe calls back through `window.QuestApp` (`openWorld`, `goMap`). Transition effects go in `#fx`. Without WebGL (or while it loads) the map is a plain list.
  - `fx.js`: small GSAP effects (decided 2026-12-03): coins and XP fly into the top bar and count up/down (`FX.hud`), world-page nodes burst when finished, spring in when unlocked, and roads draw in gold (`FX.world`), and AI test results count up with a PASSED/FAILED stamp, plus a "Boss Defeated" banner (`FX.testResult`). Each compares with the previous render, so plain re-renders animate nothing. Three.js stays on the map only (the user agreed more 3D would be overkill).
  - `vendor/`: Three.js r187 (`three.module.js` + `three.core.js`, OrbitControls in `vendor/addons/`, MIT) and GSAP 3.15 (free), copied in so nothing loads from a CDN. An import map in `index.html` maps `three`.
- Save API, the same in both backends:
  - `GET /api/state` returns `{rev, state}`.
  - `PUT /api/state` sends `{rev, state}` and gets back `200 {rev}`, or `409 {rev, state}` if another device saved first. The client then adopts the newer copy.
  - The client also reloads from the server when the window regains focus, and keeps a localStorage backup under `sq-backup`.
- `worker/index.js`: Cloudflare Worker. It serves `public/` through the ASSETS binding, stores the save in D1 (`DB` → `sololeveling-db`, tables `saves` and `backups`, with 30 daily backups), and creates the schema itself. Every `/api` call needs `Authorization: Bearer <APP_KEY>`. `APP_KEY` is a Worker secret (the password). The client asks for it once per device and stores it in localStorage under `sq-key`.
- `worker/ai-test.mjs`: the AI tests, shared by the Worker and `server.js`. It uses the official `@anthropic-ai/sdk` (bundled by wrangler).
  - `POST /api/test/new` and `POST /api/test/grade` need the password like the save API.
  - Mock mode (fake questions, no API spend): Worker var `AI_MOCK=1` (e.g. `npx wrangler@4 dev --var AI_MOCK:1`). `server.js` mocks automatically when `ANTHROPIC_API_KEY` isn't set in its environment.
- `server.js` plus `start.bat` (`npm start`): local Node server for testing at http://localhost:3000. It has no password and saves to `data/save.json` with backups in `data/backups/`.
- `wrangler.jsonc`: Worker config. Keep `name`, the D1 id, `"workers_dev": true`, and the every-minute cron trigger.
- Worker secrets:
  - `APP_KEY`: the password.
  - `ANTHROPIC_API_KEY`: the Claude API key for AI tests. The user sets it with `npx wrangler secret put ANTHROPIC_API_KEY`. It must never reach the browser or the chat.
  - `VAPID_JWK`: the push signing key, as a P-256 private JWK in JSON. Its local copy is in `.dev.vars`, wrapped in single quotes. Never commit it.
- D1 tables: `saves`, `backups`, `push_subs`, `push_sent`, `push_msg`.
- No Cloudflare Access or Zero Trust: the password is the login.

## Working rules
- **Pushing to `main` deploys to her live site.** Always test locally first. The site was handed over on 2026-12-02 (live database wiped). Ask the user before every push (agreed 2026-12-02), even before she has real data. Be extra careful with anything that could affect her saved progress (state fields, migrations, XP/coin rules, progress ids) and say so when asking.
- Never run anything against the live D1 database (`--remote`, dashboard console) without the user's explicit OK: it holds her real progress.
- `data/` holds the user's local save. Never delete or overwrite it. Test in a copy or in the scratchpad instead.
- Never break her saved data. New state fields need defaults in `defaultState()`. Removed or renamed fields need a migration.
- Never commit secrets (`.dev.vars`, `.env`). The real password lives only in Cloudflare.
- Local Worker test: `npx wrangler@4 dev` with `APP_KEY` set in `.dev.vars`.
- Check UI changes at both laptop (~1440px) and tablet (~820×1180) sizes.
- When the user's request is ambiguous, ask instead of deciding (the user asked for this explicitly).
- Keep this file updated whenever a design decision changes.
- Free tier only. The only planned paid item is the Claude API for AI tests, and the user cares about its cost.

## Roadmap
1. Maybe later: base AI tests on her uploaded study PDFs (much higher cost per test, so ask first).
2. Later tuning of the point economy by the user.
