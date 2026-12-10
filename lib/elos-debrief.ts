// ELOS show debrief: shared rules (no database, no AI) so they are easy to test.

export const TEAMS = ["sales", "business_development", "marketing", "needs_notes", "not_fit"] as const;
export type Team = (typeof TEAMS)[number];
export type Focus = "high" | "medium" | "low";
export type Timing = "now" | "office" | "after";

export const TEAM_META: Record<Team, { label: string; hint: string; color: string }> = {
  sales: { label: "Sales", hint: "Asked for something concrete: a price, a sample, a quantity or a meeting", color: "#059669" },
  business_development: { label: "Business Development", hint: "Could be a good fit, still to be qualified", color: "#2563eb" },
  marketing: { label: "Marketing", hint: "Not ready yet, keep in touch", color: "#d97706" },
  needs_notes: { label: "Needs notes", hint: "Add a note so ELOS can judge it", color: "#94a3b8" },
  not_fit: { label: "Not a fit", hint: "No match, kept on record", color: "#cbd5e1" },
};

export const TIMING_LABEL: Record<Timing, string> = {
  now: "While at the show",
  office: "Office can do it",
  after: "When everyone is home",
};

export type Triage = {
  supplier_id: string;
  team: Team;
  focus: Focus;
  timing: Timing;
  reason: string;
  next_step: string;
  set_by: "elos" | "user";
};

export type DebriefContent = {
  headline: string;
  summary: string;
  focus: { supplier_id: string; why: string; how: string }[];
  dos: string[];
  donts: string[];
  lessons: string[];
};

type Dated = { created_at: string; visit_date: string | null };

/** The calendar day (YYYY-MM-DD) in a time zone. Falls back to UTC. */
export function localDay(d: Date, tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

/** Which day a connection was met: the recorded meeting date, or the day it was captured. */
export function metDay(s: Dated, tz: string): string {
  return s.visit_date ? s.visit_date.slice(0, 10) : localDay(new Date(s.created_at), tz);
}

/** A company saved as a target before the show and not met yet is not a captured connection. */
export function isCaptured(s: { is_target: boolean | null; visited: boolean | null }): boolean {
  return !(s.is_target && !s.visited);
}

/**
 * The show's days up to today. Uses the exhibition's own dates when it has
 * them; otherwise the days connections were captured. Connections outside the
 * show dates (typed in later) still count in the whole-show view.
 */
export function showDays(start: string | null, end: string | null, conns: Dated[], tz: string, now: Date): string[] {
  const today = localDay(now, tz);
  if (start) {
    const last = end && end >= start ? end.slice(0, 10) : start.slice(0, 10);
    const out: string[] = [];
    const d = new Date(`${start.slice(0, 10)}T00:00:00Z`);
    while (out.length < 14) {
      const day = d.toISOString().slice(0, 10);
      if (day > last || day > today) break;
      out.push(day);
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return out;
  }
  return [...new Set(conns.map((c) => metDay(c, tz)))].sort().slice(-14);
}

export function countTeams(ids: string[], triage: Map<string, { team: Team }>): Record<Team, number> & { unsorted: number } {
  const out = { sales: 0, business_development: 0, marketing: 0, needs_notes: 0, not_fit: 0, unsorted: 0 };
  for (const id of ids) {
    const t = triage.get(id);
    if (t) out[t.team]++;
    else out.unsorted++;
  }
  return out;
}
