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
};

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function saveState(body) {
  JSON.parse(body); // refuse to write invalid JSON
  const tmp = SAVE + ".tmp";
  fs.writeFileSync(tmp, body);
  fs.renameSync(tmp, SAVE);
  // one backup per day, keep the last 30
  const backup = path.join(BACKUPS, `save-${today()}.json`);
  fs.writeFileSync(backup, body);
  const files = fs.readdirSync(BACKUPS).filter((f) => f.startsWith("save-")).sort();
  while (files.length > 30) fs.unlinkSync(path.join(BACKUPS, files.shift()));
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  if (url.pathname === "/api/state") {
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": TYPES[".json"] });
      res.end(fs.existsSync(SAVE) ? fs.readFileSync(SAVE) : "null");
      return;
    }
    if (req.method === "PUT") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        try {
          saveState(body);
          res.writeHead(204).end();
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
