import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { logger } from "./logger.js";

let _client: SupabaseClient | null = null;
let _tablesVerified = false;
let _tablesAvailable = false;

export function getSupabaseClient(): SupabaseClient | null {
  if (_client) return _client;

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    logger.warn("SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not set — leaderboard will use local JSON fallback");
    return null;
  }

  _client = createClient(url, key, {
    auth: { persistSession: false },
  });

  return _client;
}

export function isSupabaseAvailable(): boolean {
  // If we've already verified tables exist, return cached result
  if (_tablesVerified) return _tablesAvailable;
  // Haven't checked yet — env vars must be present to even try
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

/**
 * Mark Supabase tables as unavailable for this session.
 * Called when PGRST205 (table not found) is detected.
 */
export function markSupabaseUnavailable(): void {
  _tablesVerified = true;
  _tablesAvailable = false;
}

/**
 * Mark Supabase tables as verified and available.
 */
export function markSupabaseAvailable(): void {
  _tablesVerified = true;
  _tablesAvailable = true;
}

/**
 * Probe Supabase on startup to verify the required tables exist.
 * If they don't, Supabase is silently disabled and local JSON takes over.
 */
export async function probeSupabase(): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) {
    _tablesVerified = true;
    _tablesAvailable = false;
    return;
  }

  try {
    const { error } = await sb.from("players").select("id").limit(1);
    if (error && (error as { code?: string }).code === "PGRST205") {
      logger.warn("Supabase tables not found (PGRST205) — switching to local JSON fallback for this session");
      _tablesVerified = true;
      _tablesAvailable = false;

      // Attempt to create the tables automatically
      await createTables(sb);
    } else if (error) {
      logger.warn({ err: error }, "Supabase probe error — switching to local JSON fallback");
      _tablesVerified = true;
      _tablesAvailable = false;
    } else {
      logger.info("Supabase tables verified ✓");
      _tablesVerified = true;
      _tablesAvailable = true;
    }
  } catch (e) {
    logger.warn({ err: e }, "Supabase probe failed — switching to local JSON fallback");
    _tablesVerified = true;
    _tablesAvailable = false;
  }
}

/**
 * Try to create required tables via Supabase SQL HTTP endpoint.
 * Uses the project's REST API with service-role key.
 */
async function createTables(sb: SupabaseClient): Promise<void> {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return;

  const sql = `
    CREATE TABLE IF NOT EXISTS players (
      id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS players_name_idx ON players (lower(name));

    CREATE TABLE IF NOT EXISTS scores (
      id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      player_id  uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      score      integer NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(player_id)
    );
    CREATE INDEX IF NOT EXISTS scores_score_idx ON scores (score DESC);
  `;

  try {
    // Supabase exposes a SQL execution endpoint via the pg extension
    const resp = await fetch(`${url}/rest/v1/rpc/exec_sql`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": key,
        "Authorization": `Bearer ${key}`,
      },
      body: JSON.stringify({ sql }),
    });

    if (resp.ok) {
      logger.info("Supabase tables created automatically ✓");
      _tablesAvailable = true;
      return;
    }
  } catch { /* exec_sql rpc may not exist */ }

  // Fallback: try the SQL editor endpoint
  try {
    const projectRef = new URL(url).hostname.split(".")[0];
    const resp = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${key}`,
      },
      body: JSON.stringify({ query: sql }),
    });

    if (resp.ok) {
      logger.info("Supabase tables created via management API ✓");
      _tablesAvailable = true;
    } else {
      logger.warn("Could not auto-create Supabase tables — local JSON fallback will be used. Run the SQL in your Supabase dashboard to enable cloud leaderboard.");
    }
  } catch (e) {
    logger.warn("Could not auto-create Supabase tables — local JSON fallback will be used.");
  }
}
