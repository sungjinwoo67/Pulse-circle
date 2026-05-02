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
  level?:     number;
  streak?:    number;
  player_id?: string;   // cached UUID from a prior POST; used to skip name lookup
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

// ── Name sanitiser (shared) ────────────────────────────────────────────────
function sanitiseName(raw: unknown): string {
  return String(raw ?? "Player")
    .replace(/[^\w#\-]/g, "")
    .trim()
    .slice(0, 20) || "Player";
}

// ── Supabase helpers ───────────────────────────────────────────────────────

/**
 * Upsert a player by name and return their UUID.
 * If player_id is supplied and valid we skip the lookup entirely.
 */
async function upsertPlayer(name: string, existingId?: string): Promise<string | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;

  // Trust the cached id from the client if it looks like a UUID
  if (existingId && /^[0-9a-f-]{36}$/i.test(existingId)) {
    // Touch last_seen_at so the row stays warm
    await sb
      .from("players")
      .update({ last_seen_at: new Date().toISOString() })
      .eq("id", existingId);
    return existingId;
  }

  // Upsert by name — create if not present, update last_seen_at if already there
  const { data, error } = await sb
    .from("players")
    .upsert(
      { name, last_seen_at: new Date().toISOString() },
      { onConflict: "name", ignoreDuplicates: false }
    )
    .select("id")
    .single();

  if (error || !data) return null;
  return data.id as string;
}

async function insertScore(
  playerId: string,
  score: number,
  level: number,
  streak: number
): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) return;

  await sb.from("scores").insert({
    player_id: playerId,
    score,
    level,
    streak,
  });
  // The DB trigger update_player_aggregates() handles best_score / total_games automatically
}

async function fetchTopScores(limit = 10): Promise<{ name: string; score: number }[]> {
  const sb = getSupabaseClient();
  if (!sb) return [];

  const { data, error } = await sb
    .from("leaderboard_top")
    .select("name, score")
    .limit(limit);

  if (error || !data) return [];
  return data as { name: string; score: number }[];
}

// ── Router ─────────────────────────────────────────────────────────────────
const router: IRouter = Router();

// GET /api/leaderboard
router.get("/leaderboard", async (req, res) => {
  if (isSupabaseAvailable()) {
    try {
      const top = await fetchTopScores(10);
      if (top.length > 0) {
        return res.json(top);
      }
      // Fall through to local if Supabase returned nothing (e.g. empty table)
    } catch (err) {
      req.log.warn({ err }, "Supabase leaderboard read failed — falling back to local");
    }
  }

  // JSON fallback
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
  const name   = sanitiseName(body.name);
  const level  = typeof body.level  === "number" ? Math.max(1, Math.min(body.level,  999))     : 1;
  const streak = typeof body.streak === "number" ? Math.max(0, Math.min(body.streak, 100_000)) : 0;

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
        await insertScore(playerId, score, level, streak);

        // Return position from the view
        const { data: posData } = await getSupabaseClient()!
          .from("leaderboard_top")
          .select("name")
          .order("score", { ascending: false });

        const names = (posData ?? []).map((r: { name: string }) => r.name);
        const position = names.indexOf(name) + 1;

        return res.json({ position: position > 0 ? position : null, player_id: playerId });
      }
    } catch (err) {
      req.log.warn({ err }, "Supabase score submission failed — falling back to local");
    }
  }

  // ── JSON fallback ──────────────────────────────────────────────────────
  const entry: Entry = { name, score, ts: Date.now() };
  localEntries.push(entry);
  localEntries.sort((a, b) => b.score - a.score);
  localEntries = localEntries.slice(0, 100);
  saveEntries(localEntries);
  const position = localEntries.findIndex(e => e === entry) + 1;
  res.json({ position, player_id: null });
});

export default router;
