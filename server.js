// Tiny local server: serves the app and saves your progress to data/save.json.
// Run with:  node server.js   (or double-click start.bat)
const http = require("http");
const fs = require("fs");
const path = require("path");
const { exec } = require("child_process");

const PORT = 3000;
const PUBLIC = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, "data");
const SAVE = path.join(DATA_DIR, "save.json");
const BACKUPS = path.join(DATA_DIR, "backups");

fs.mkdirSync(BACKUPS, { recursive: true });

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".wav": "audio/wav",
};

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// save.json holds { rev, state }. rev goes up by one on every save, so a device
// working from an old copy gets a 409 instead of overwriting newer progress.
function readSave() {
  if (!fs.existsSync(SAVE)) return { rev: 0, state: null };
  const d = JSON.parse(fs.readFileSync(SAVE, "utf8"));
  return d && "rev" in d && "state" in d ? d : { rev: 1, state: d }; // older plain-state saves
}

function saveState(body) {
  const { rev, state } = JSON.parse(body);
  if (!state || typeof state !== "object" || !state.nodes || !state.days) throw new Error("not a save");
  const cur = readSave();
  if (rev !== cur.rev) return { conflict: true, ...cur };
  const next = { rev: cur.rev + 1, state };
  const tmp = SAVE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(next));
  fs.renameSync(tmp, SAVE);
  // one backup per day, keep the last 30
  fs.mkdirSync(BACKUPS, { recursive: true });
  fs.writeFileSync(path.join(BACKUPS, `save-${today()}.json`), JSON.stringify(state));
  const files = fs.readdirSync(BACKUPS).filter((f) => f.startsWith("save-")).sort();
  while (files.length > 30) fs.unlinkSync(path.join(BACKUPS, files.shift()));
  return { rev: next.rev };
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  // AI tests: real Claude calls if ANTHROPIC_API_KEY is set in the environment, otherwise mock questions.
  const test = url.pathname.match(/^\/api\/test\/(new|grade)$/);
  if (test && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      let out;
      try {
        const { handleTest } = await import("./worker/ai-test.mjs");
        const key = process.env.ANTHROPIC_API_KEY;
        out = await handleTest(test[1], JSON.parse(body), { ANTHROPIC_API_KEY: key, AI_MOCK: key ? process.env.AI_MOCK : "1" });
      } catch (e) { out = { status: 400, body: { error: String(e.message) } }; }
      res.writeHead(out.status, { "Content-Type": TYPES[".json"], "Cache-Control": "no-store" });
      res.end(JSON.stringify(out.body));
    });
    return;
  }

  if (url.pathname === "/api/state") {
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": TYPES[".json"], "Cache-Control": "no-store" });
      res.end(JSON.stringify(readSave()));
      return;
    }
    if (req.method === "PUT") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        try {
          const r = saveState(body);
          if (r.conflict) {
            res.writeHead(409, { "Content-Type": TYPES[".json"] });
            res.end(JSON.stringify({ rev: r.rev, state: r.state }));
          } else {
            res.writeHead(200, { "Content-Type": TYPES[".json"] });
            res.end(JSON.stringify(r));
          }
        } catch (e) {
          res.writeHead(400).end(String(e.message));
        }
      });
      return;
    }
    res.writeHead(405).end();
    return;
  }

  let file = path.normalize(path.join(PUBLIC, url.pathname === "/" ? "index.html" : url.pathname));
  if (!file.startsWith(PUBLIC)) return res.writeHead(403).end();
  fs.readFile(file, (err, data) => {
    if (err) return res.writeHead(404).end("Not found");
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
});

server.listen(PORT, "127.0.0.1", () => {
  const link = `http://localhost:${PORT}`;
  console.log(`\n  Study Quest is running at ${link}\n  Keep this window open while you use it. Ctrl+C to stop.\n`);
  if (!process.argv.includes("--no-open")) {
    const cmd = process.platform === "win32" ? `start "" "${link}"` : process.platform === "darwin" ? `open ${link}` : `xdg-open ${link}`;
    exec(cmd);
  }
});
