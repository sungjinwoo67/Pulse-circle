import { Router, type IRouter } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getSupabaseClient, isSupabaseAvailable } from "../lib/supabase.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR   = path.resolve(__dirname, "../../data");
const DATA_FILE  = path.join(DATA_DIR, "leaderboard.json");

// ── Types ──────────────────────────────────────────────────────────────────
interface Entry { name: string; score: number; ts: number; }

interface PostBody {
  name?:      string;
  score?:     number;
  player_id?: string;
}

// ── JSON fallback helpers ──────────────────────────────────────────────────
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

let localEntries: Entry[] = loadEntries();

// ── Name sanitiser ─────────────────────────────────────────────────────────
function sanitiseName(raw: unknown): string {
  return String(raw ?? "Player").trim().slice(0, 20) || "Player";
}

// ── Supabase helpers ───────────────────────────────────────────────────────

async function upsertPlayer(name: string, existingId?: string): Promise<string | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;

  if (existingId && /^[0-9a-f-]{36}$/i.test(existingId)) return existingId;

  const { data, error } = await sb
    .from("players")
    .upsert({ name }, { onConflict: "name", ignoreDuplicates: false })
    .select("id")
    .single();

  if (error || !data) return null;
  return data.id as string;
}

/**
 * Store only the best score per player.
 * - If no row exists → INSERT
 * - If new score > existing score → UPDATE
 * - Otherwise → do nothing
 */
async function upsertBestScore(playerId: string, score: number): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) return;

  // limit(1) + order avoids the maybeSingle() crash when duplicate rows exist
  const { data: rows, error: fetchErr } = await sb
    .from("scores")
    .select("id, score")
    .eq("player_id", playerId)
    .order("score", { ascending: false })
    .limit(1);

  if (fetchErr) throw fetchErr;

  const existing = rows && rows.length > 0
    ? (rows[0] as { id: string; score: number })
    : null;

  if (!existing) {
    // No row for this player — INSERT
    const { error: insertErr } = await sb
      .from("scores")
      .insert({ player_id: playerId, score, updated_at: new Date().toISOString() });
    if (insertErr) throw insertErr;

  } else if (score > existing.score) {
    // New score is better — UPDATE
    const { error: updateErr } = await sb
      .from("scores")
      .update({ score, updated_at: new Date().toISOString() })
      .eq("id", existing.id);
    if (updateErr) throw updateErr;
  }
  // existing score >= new score → DO NOTHING
}

/**
 * Fetch top 10 scores from Supabase.
 * Joins scores → players. One row per player (enforced by UNIQUE player_id).
 * Ordered by score DESC, limited to 10.
 */
async function fetchTopScores(): Promise<{ name: string; score: number }[]> {
  const sb = getSupabaseClient();
  if (!sb) return [];

  const { data, error } = await sb
    .from("scores")
    .select("score, players!inner(name)")
    .order("score", { ascending: false })
    .limit(10);

  if (error || !data) return [];

  return (data as { score: number; players: { name: string } }[]).map(row => ({
    name:  row.players.name,
    score: row.score,
  }));
}

// ── Router ─────────────────────────────────────────────────────────────────
const router: IRouter = Router();

// POST /api/players — register or look up a player by name, return their UUID
router.post("/players", async (req, res) => {
  if (!isSupabaseAvailable()) {
    return res.status(503).json({ error: "database unavailable" });
  }
  const name = sanitiseName((req.body as { name?: unknown }).name);
  try {
    const playerId = await upsertPlayer(name);
    if (!playerId) return res.status(500).json({ error: "could not create player" });
    return res.json({ player_id: playerId });
  } catch (err) {
    req.log.warn({ err }, "POST /api/players failed");
    return res.status(500).json({ error: "internal error" });
  }
});

// GET /api/leaderboard
router.get("/leaderboard", async (req, res) => {
  if (isSupabaseAvailable()) {
    try {
      const top = await fetchTopScores();
      if (top.length > 0) return res.json(top);
      // Supabase returned empty — fall through to local
    } catch (err) {
      req.log.warn({ err }, "Supabase leaderboard read failed — falling back to local");
    }
  }

  // Fallback: local JSON entries (Supabase unavailable, errored, or empty)
  const top = [...localEntries]
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map(({ name, score }) => ({ name, score }));
  res.json(top);
});

// POST /api/leaderboard
router.post("/leaderboard", async (req, res) => {
  const body = req.body as PostBody;
  const { score, player_id: existingPlayerId } = body;
  const name = sanitiseName(body.name);

  if (typeof score !== "number" || score < 0 || score > 1_000_000) {
    return res.status(400).json({ error: "invalid score" });
  }
  if (score === 0) {
    return res.json({ position: null, player_id: null });
  }

  // ── Supabase path ──────────────────────────────────────────────────────
  if (isSupabaseAvailable()) {
    try {
      const playerId = await upsertPlayer(name, existingPlayerId ?? undefined);
      if (playerId) {
        await upsertBestScore(playerId, score);

        const top = await fetchTopScores();
        const position = top.findIndex(r => r.name === name) + 1;

        return res.json({ position: position > 0 ? position : null, player_id: playerId });
      }
    } catch (err) {
      req.log.warn({ err }, "Supabase score submission failed — falling back to local");
    }
  }

  // ── JSON fallback (only if Supabase unavailable or errored) ────────────
  const entry: Entry = { name, score, ts: Date.now() };
  localEntries.push(entry);
  localEntries.sort((a, b) => b.score - a.score);
  localEntries = localEntries.slice(0, 100);
  saveEntries(localEntries);
  const position = localEntries.findIndex(e => e === entry) + 1;
  res.json({ position, player_id: null });
});

export default router;
