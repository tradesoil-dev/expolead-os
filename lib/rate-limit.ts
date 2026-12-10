import type { createClient } from "@/lib/supabase/server";

type ServerClient = Awaited<ReturnType<typeof createClient>>;

// Per-user caps on the cost-bearing AI endpoints. Tune here. Each is a fixed
// window: `limit` requests per `windowSeconds` per signed-in user.
export const AI_LIMITS = {
  transcribe: { limit: 60, windowSeconds: 3600 },
  summarize: { limit: 60, windowSeconds: 3600 },
  scan_card: { limit: 60, windowSeconds: 3600 },
  // ELOS assistant, short-term burst guard (per user per hour).
  assistant: { limit: 30, windowSeconds: 3600 },
  // ELOS assistant, per-user monthly cost cap (~30 days). This is the business
  // backstop so no single account can run up the bill; tune here. The true hard
  // ceiling is the monthly budget limit set in the Anthropic console.
  assistant_month: { limit: 300, windowSeconds: 2592000 },
  // ELOS follow-up drafts: one request per draft written. Hourly burst guard
  // plus a monthly cost cap per user (~30 days); tune here.
  elos_drafts: { limit: 40, windowSeconds: 3600 },
  elos_drafts_month: { limit: 500, windowSeconds: 2592000 },
  // ELOS show debrief: a 100-card day takes about 4 requests.
  elos_debrief: { limit: 60, windowSeconds: 3600 },
  elos_debrief_month: { limit: 400, windowSeconds: 2592000 },
  // Bulk CSV import of connections (not AI, but the same per-user limiter).
  import_connections: { limit: 20, windowSeconds: 3600 },
} as const;

export type RateBucket = keyof typeof AI_LIMITS;

/**
 * Durable per-user rate limit via the Postgres check_rate_limit() RPC
 * (migration 0042). Returns true when the request is allowed.
 *
 * Fails OPEN: if the limiter is unavailable (the migration is not applied yet,
 * or a transient DB error), the request is allowed rather than broken. The
 * Anthropic monthly spend cap remains the hard backstop on cost.
 */
export async function allowAiRequest(supabase: ServerClient, bucket: RateBucket): Promise<boolean> {
  const cfg = AI_LIMITS[bucket];
  try {
    const { data, error } = await supabase.rpc("check_rate_limit", {
      p_bucket: bucket,
      p_limit: cfg.limit,
      p_window_seconds: cfg.windowSeconds,
    });
    if (error) return true; // fail open (limiter unavailable)
    if (data && typeof data === "object" && (data as { allowed?: boolean }).allowed === false) {
      return false;
    }
    return true;
  } catch {
    return true; // fail open
  }
}

/**
 * Read-only companion to allowAiRequest: how many requests remain in the
 * current window for this user + bucket, WITHOUT consuming one (peek_rate_limit,
 * migration 0049). Returns null if the peek is unavailable (migration not
 * applied / transient error) so callers can just hide the counter.
 */
export async function peekAiRemaining(
  supabase: ServerClient,
  bucket: RateBucket,
): Promise<{ remaining: number; limit: number } | null> {
  const cfg = AI_LIMITS[bucket];
  try {
    const { data, error } = await supabase.rpc("peek_rate_limit", {
      p_bucket: bucket,
      p_window_seconds: cfg.windowSeconds,
      p_limit: cfg.limit,
    });
    if (error || !data || typeof data !== "object") return null;
    const d = data as { remaining?: number; limit?: number };
    if (typeof d.remaining !== "number") return null;
    return { remaining: d.remaining, limit: typeof d.limit === "number" ? d.limit : cfg.limit };
  } catch {
    return null;
  }
}
