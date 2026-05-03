import { Router, type IRouter } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getSupabaseClient, isSupabaseAvailable, markSupabaseUnavailable, markSupabaseAvailable } from "../lib/supabase.js";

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
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, "utf-8")) as Entry[];
    // Deduplicate: keep best score per name, drop score=0
    return dedupeEntries(raw.filter(e => e.score > 0));
  } catch { return []; }
}

function dedupeEntries(entries: Entry[]): Entry[] {
  const best = new Map<string, Entry>();
  for (const e of entries) {
    const key = e.name.toLowerCase();
    const existing = best.get(key);
    if (!existing || e.score > existing.score) {
      best.set(key, e);
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score);
}

function saveEntries(entries: Entry[]): void {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(dedupeEntries(entries)));
  } catch { /* ignore */ }
}

let localEntries: Entry[] = loadEntries();

// ── Name sanitiser ─────────────────────────────────────────────────────────
function sanitiseName(raw: unknown): string {
  const s = String(raw ?? "").trim().slice(0, 20);
  return s || "Player";
}

// ── Supabase helpers ───────────────────────────────────────────────────────

/**
 * Find or create a player by name.
 * Uses select-first to avoid needing a unique constraint on name.
 * If existingId is a valid UUID, return it immediately (no DB round-trip).
 */
async function upsertPlayer(name: string, existingId?: string): Promise<string | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;

  // Short-circuit: caller already has a valid UUID
  if (existingId && /^[0-9a-f-]{36}$/i.test(existingId)) return existingId;

  // Try to find an existing player with this name first
  const { data: found, error: findErr } = await sb
    .from("players")
    .select("id")
    .ilike("name", name)
    .limit(1)
    .maybeSingle();

  if (findErr) {
    throw findErr;
  }

  if (found) {
    return (found as { id: string }).id;
  }

  // No existing player — insert new
  const { data: inserted, error: insertErr } = await sb
    .from("players")
    .insert({ name })
    .select("id")
    .single();

  if (insertErr || !inserted) return null;
  return (inserted as { id: string }).id;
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
    const { error: insertErr } = await sb
      .from("scores")
      .insert({ player_id: playerId, score, updated_at: new Date().toISOString() });
    if (insertErr) throw insertErr;
  } else if (score > existing.score) {
    const { error: updateErr } = await sb
      .from("scores")
      .update({ score, updated_at: new Date().toISOString() })
      .eq("id", existing.id);
    if (updateErr) throw updateErr;
  }
  // existing score >= new score → DO NOTHING
}

/**
 * Fetch top 10 scores from Supabase, score > 0 only.
 */
async function fetchTopScores(): Promise<{ name: string; score: number }[]> {
  const sb = getSupabaseClient();
  if (!sb) return [];

  const { data, error } = await sb
    .from("scores")
    .select("score, players!inner(name)")
    .gt("score", 0)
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

/** Check if an error is the Supabase "table not found in schema cache" error. */
function isTableMissingError(err: unknown): boolean {
  return (
    err != null &&
    typeof err === "object" &&
    (err as { code?: string }).code === "PGRST205"
  );
}

// POST /api/players — register or look up a player by name, return their UUID
router.post("/players", async (req, res) => {
  if (!isSupabaseAvailable()) {
    return res.status(503).json({ error: "database unavailable" });
  }
  const name = sanitiseName((req.body as { name?: unknown }).name);
  try {
    const playerId = await upsertPlayer(name);
    if (!playerId) return res.status(500).json({ error: "could not create player" });
    markSupabaseAvailable();
    return res.json({ player_id: playerId });
  } catch (err) {
    if (isTableMissingError(err)) {
      req.log.warn("Supabase tables missing — disabling Supabase for this session, using local JSON");
      markSupabaseUnavailable();
    } else {
      req.log.warn({ err }, "POST /api/players failed");
    }
    return res.status(500).json({ error: "internal error" });
  }
});

// GET /api/leaderboard
router.get("/leaderboard", async (req, res) => {
  if (isSupabaseAvailable()) {
    try {
      const top = await fetchTopScores();
      markSupabaseAvailable();
      if (top.length > 0) return res.json(top);
      // Supabase returned empty — fall through to local
    } catch (err) {
      if (isTableMissingError(err)) {
        req.log.warn("Supabase tables missing — disabling Supabase for this session, using local JSON");
        markSupabaseUnavailable();
      } else {
        req.log.warn({ err }, "Supabase leaderboard read failed — falling back to local");
      }
    }
  }

  // Fallback: local JSON, deduplicated, score > 0 only
  const top = dedupeEntries(localEntries.filter(e => e.score > 0))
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
        const position = top.findIndex(r => r.name.toLowerCase() === name.toLowerCase()) + 1;
        return res.json({ position: position > 0 ? position : null, player_id: playerId });
      }
    } catch (err) {
      if (isTableMissingError(err)) {
        req.log.warn("Supabase tables missing — disabling Supabase for this session, using local JSON");
        markSupabaseUnavailable();
      } else {
        req.log.warn({ err }, "Supabase score submission failed — falling back to local");
      }
    }
  }

  // ── JSON fallback (only if Supabase unavailable or errored) ────────────
  // Upsert: keep best score per name
  const existingIdx = localEntries.findIndex(
    e => e.name.toLowerCase() === name.toLowerCase()
  );
  if (existingIdx >= 0) {
    if (score > localEntries[existingIdx].score) {
      localEntries[existingIdx] = { name, score, ts: Date.now() };
    }
  } else {
    localEntries.push({ name, score, ts: Date.now() });
  }
  localEntries = dedupeEntries(localEntries).slice(0, 100);
  saveEntries(localEntries);
  const position = localEntries.findIndex(e => e.name.toLowerCase() === name.toLowerCase()) + 1;
  res.json({ position, player_id: null });
});

export default router;
