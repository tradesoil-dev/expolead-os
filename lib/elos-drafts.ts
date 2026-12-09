// ELOS follow-up drafts: which connections need a draft right now.
//
// Pure functions (no database, no AI) so the rules are easy to test:
// - First follow-up: a connection that has no first draft yet and has
//   something to write from (notes, summary, next action, products or a
//   logged interaction). Connections with nothing to go on are counted as
//   "needs notes" instead of getting a generic message.
// - Chase: the first draft was SENT at least N days ago (N from the user's
//   chase days), the connection is still New or Contacted, nothing has been
//   logged since it was sent, and no chase exists yet for that day or a
//   later one. Only the latest due day is drafted, so a lead that went quiet
//   for two weeks gets the day 14 chase, not three stacked ones.

export type DraftSupplier = {
  id: string;
  company_name: string;
  country: string | null;
  follow_up_status: string;
  follow_up_note: string | null;
  notes: string | null;
  summary: string | null;
  created_at: string;
  exhibition: { name: string } | null;
  contacts: { full_name: string | null; position: string | null; email: string | null; whatsapp: string | null; phone: string | null; is_primary: boolean }[] | null;
  products: { name: string | null }[] | null;
  meetings: { notes: string | null; met_on: string }[] | null;
};

export type ExistingDraft = {
  supplier_id: string;
  kind: "first" | "chase";
  chase_day: number | null;
  status: "ready" | "sent" | "skipped";
  acted_at: string | null;
};

export type DraftTarget = { supplier: DraftSupplier; kind: "first" } | { supplier: DraftSupplier; kind: "chase"; chaseDay: number };

const DAY = 86400000;

export function hasSomethingToSay(s: DraftSupplier): boolean {
  const txt = [s.notes, s.summary, s.follow_up_note].some((v) => typeof v === "string" && v.trim().length >= 3);
  return txt || (s.products ?? []).some((p) => !!p.name?.trim()) || (s.meetings ?? []).some((m) => !!m.notes?.trim());
}

export function pickDraftTargets(
  suppliers: DraftSupplier[],
  drafts: ExistingDraft[],
  chaseDays: number[],
  now: Date,
): { targets: DraftTarget[]; needsNotes: number } {
  const bySupplier = new Map<string, ExistingDraft[]>();
  for (const d of drafts) {
    const arr = bySupplier.get(d.supplier_id) ?? [];
    arr.push(d);
    bySupplier.set(d.supplier_id, arr);
  }
  const days = [...new Set(chaseDays.filter((d) => d === 3 || d === 7 || d === 14))].sort((a, b) => b - a);

  const firsts: DraftTarget[] = [];
  const chases: DraftTarget[] = [];
  let needsNotes = 0;

  for (const s of suppliers) {
    if (s.follow_up_status === "closed") continue;
    const mine = bySupplier.get(s.id) ?? [];
    const first = mine.find((d) => d.kind === "first");

    if (!first) {
      if (hasSomethingToSay(s)) firsts.push({ supplier: s, kind: "first" });
      else needsNotes++;
      continue;
    }

    if (first.status !== "sent" || !first.acted_at) continue;
    if (s.follow_up_status !== "new" && s.follow_up_status !== "contacted") continue;
    const sentAt = new Date(first.acted_at).getTime();
    if (!Number.isFinite(sentAt)) continue;
    // Anything logged after the first follow-up went out means there is
    // contact, so no chase. met_on is a date; compare by day.
    const sentDay = first.acted_at.slice(0, 10);
    if ((s.meetings ?? []).some((m) => m.met_on > sentDay)) continue;

    const elapsed = (now.getTime() - sentAt) / DAY;
    const chaseDone = mine.filter((d) => d.kind === "chase").map((d) => d.chase_day ?? 0);
    const due = days.find((d) => elapsed >= d);
    if (due === undefined) continue;
    if (chaseDone.some((d) => d >= due)) continue;
    chases.push({ supplier: s, kind: "chase", chaseDay: due });
  }

  // Newest leads first (suppliers arrive newest first), then chases.
  return { targets: [...firsts, ...chases], needsNotes };
}

/** Digits only, for a wa.me link. Returns "" when there is no usable number. */
export function waNumber(raw: string | null | undefined): string {
  const d = (raw ?? "").replace(/[^\d]/g, "").replace(/^00/, "");
  return d.length >= 7 ? d : "";
}
