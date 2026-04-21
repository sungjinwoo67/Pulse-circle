import { Router, type IRouter } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR  = path.resolve(__dirname, "../../data");
const DATA_FILE = path.join(DATA_DIR, "leaderboard.json");

interface Entry { name: string; score: number; ts: number; }

function loadEntries(): Entry[] {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(DATA_FILE)) return [];
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf-8")) as Entry[];
  } catch { return []; }
}

function saveEntries(entries: Entry[]): void {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(entries));
  } catch { /* ignore */ }
}

let entries: Entry[] = loadEntries();

const router: IRouter = Router();

router.get("/leaderboard", (_req, res) => {
  const top = [...entries]
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map(({ name, score }) => ({ name, score }));
  res.json(top);
});

router.post("/leaderboard", (req, res) => {
  const { name, score } = req.body as { name?: string; score?: number };
  if (typeof score !== "number" || score < 0 || score > 1_000_000) {
    return res.status(400).json({ error: "invalid score" });
  }
  const cleanName = String(name ?? "Player").replace(/[^\w\s#\-]/g, "").trim().slice(0, 20) || "Player";
  const entry: Entry = { name: cleanName, score, ts: Date.now() };
  entries.push(entry);
  entries.sort((a, b) => b.score - a.score);
  entries = entries.slice(0, 100);
  saveEntries(entries);
  const position = entries.findIndex(e => e === entry) + 1;
  res.json({ position });
});

export default router;
