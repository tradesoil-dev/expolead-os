"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bot, Check, Copy, Lightbulb, Loader2, X } from "lucide-react";
import Select from "@/components/Select";
import { useToast } from "@/components/useToast";
import { createClient } from "@/lib/supabase/client";
import { ADD_BUTTON, SECONDARY_BUTTON } from "@/lib/ui";
import { TEAMS, TEAM_META, TIMING_LABEL, countTeams, metDay, showDays, type DebriefContent, type Focus, type Team, type Triage } from "@/lib/elos-debrief";

export type DebriefConn = { id: string; company: string; country: string | null; visit_date: string | null; created_at: string };
export type SavedDebrief = { scope: string; content: DebriefContent; connection_count: number; updated_at: string };

const CARD = "rounded-2xl border border-ink-200 bg-white p-5";
const LABEL = "text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-400";
const FOCUS_RANK: Record<Focus, number> = { high: 0, medium: 1, low: 2 };
const TEAM_OPTIONS = TEAMS.map((t) => ({ value: t, label: TEAM_META[t].label }));

const niceDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

// ELOS show debrief: what each show day produced, sorted by team, where to put
// the energy, and what to do tomorrow. "Whole show" adds every day together.
export default function ShowDebrief({
  exhibitionId, startDate, endDate, conns, triage, briefs,
}: {
  exhibitionId: string; startDate: string | null; endDate: string | null; conns: DebriefConn[]; triage: Triage[]; briefs: SavedDebrief[];
}) {
  const router = useRouter();
  const { showToast, ToastUI } = useToast();
  // Days depend on the user's own time zone, so they are worked out after mount.
  const [tz, setTz] = useState<string | null>(null);
  const [scope, setScope] = useState<string>("");
  const [team, setTeam] = useState<Team | "all">("all");
  const [progress, setProgress] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);

  const days = useMemo(() => (tz ? showDays(startDate, endDate, conns, tz, new Date()) : []), [tz, startDate, endDate, conns]);

  useEffect(() => setTz(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"), []);
  useEffect(() => {
    if (!tz || scope) return;
    // Open on the latest day that has connections while the show is on;
    // otherwise on the whole show.
    const now = new Date().toLocaleDateString("en-CA", { timeZone: tz });
    const over = endDate ? now > endDate.slice(0, 10) : false;
    const withCards = days.filter((d) => conns.some((c) => metDay(c, tz) === d));
    setScope(!over && withCards.length ? withCards[withCards.length - 1] : "overall");
  }, [tz, scope, days, conns, endDate]);

  const byId = useMemo(() => new Map(triage.map((t) => [t.supplier_id, t])), [triage]);

  if (!tz || !scope) return <div className="grid place-items-center py-24"><Loader2 className="h-6 w-6 animate-spin text-emerald-600" /></div>;

  const inScope = scope === "overall" ? conns : conns.filter((c) => metDay(c, tz) === scope);
  const counts = countTeams(inScope.map((c) => c.id), byId);
  const connById = new Map(conns.map((c) => [c.id, c]));
  const saved = briefs.find((b) => b.scope === scope) ?? null;
  const brief = saved?.content ?? null;
  const scopeName = scope === "overall" ? "Whole show" : `Day ${days.indexOf(scope) + 1}`;
  const newSince = saved ? Math.max(0, inScope.length - saved.connection_count) : 0;
  const focusList = (brief?.focus ?? []).filter((f) => connById.has(f.supplier_id));

  const list = inScope
    .filter((c) => byId.has(c.id) && (team === "all" || byId.get(c.id)!.team === team))
    .sort((a, b) => TEAMS.indexOf(byId.get(a.id)!.team) - TEAMS.indexOf(byId.get(b.id)!.team) || FOCUS_RANK[byId.get(a.id)!.focus] - FOCUS_RANK[byId.get(b.id)!.focus]);

  // Chart rows: one bar for a single day, one bar per day for the whole show.
  const bars = (scope === "overall" && days.length > 1 ? days : [scope])
    .map((d) => {
      const ids = (d === "overall" ? conns : conns.filter((c) => metDay(c, tz) === d)).map((c) => c.id);
      return { label: d === "overall" ? "Whole show" : `Day ${days.indexOf(d) + 1}`, total: ids.length, counts: countTeams(ids, byId) };
    });
  const barMax = Math.max(1, ...bars.map((b) => b.total));
  const shown = TEAMS.filter((t) => counts[t] > 0);

  async function post(step: "sort" | "brief") {
    const res = await fetch("/api/elos/debrief", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ exhibitionId, scope, tz, step }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || "ELOS could not finish the debrief. Please try again.");
    return j as { sorted?: number; remaining?: number };
  }

  async function run() {
    setProgress("Reading your connections");
    try {
      let left = 1;
      for (let i = 0; i < 25 && left > 0; i++) {
        const r = await post("sort");
        left = r.remaining ?? 0;
        if (left > 0) setProgress(`Sorting, ${left} to go`);
      }
      if (left > 0) throw new Error(`${left} connections could not be sorted. Please try again.`);
      setProgress("Writing your debrief");
      await post("brief");
      showToast("Your debrief is ready.");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "ELOS could not finish the debrief. Please try again.", "error");
    } finally {
      setProgress(null);
      router.refresh();
    }
  }

  async function move(id: string, to: string) {
    setMoving(id);
    const { error } = await createClient()
      .from("connection_triage")
      .update({ team: to, set_by: "user", updated_at: new Date().toISOString() })
      .eq("supplier_id", id);
    setMoving(null);
    if (error) return showToast(error.message, "error");
    router.refresh();
  }

  function copySummary() {
    if (!brief) return;
    const text = [
      `${scopeName} debrief`,
      brief.headline,
      "",
      `Connections: ${inScope.length}. ${shown.map((t) => `${TEAM_META[t].label}: ${counts[t]}`).join(". ")}.`,
      "",
      brief.summary,
      ...(focusList.length ? ["", "Focus on:", ...focusList.map((f, i) => `${i + 1}. ${connById.get(f.supplier_id)!.company}: ${f.why}`)] : []),
      ...(brief.dos.length ? ["", "Do:", ...brief.dos.map((x) => `* ${x}`)] : []),
      ...(brief.donts.length ? ["", "Avoid:", ...brief.donts.map((x) => `* ${x}`)] : []),
    ].join("\n");
    navigator.clipboard?.writeText(text).then(() => showToast("Copied. Paste it to your team."), () => showToast("Could not copy.", "error"));
  }

  return (
    <div className="space-y-5">
      {ToastUI}
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto flex flex-wrap gap-1">
          {[...days, "overall"].map((d, i) => (
            <button key={d} type="button" disabled={!!progress} onClick={() => { setScope(d); setTeam("all"); }} aria-pressed={scope === d}
              className={`rounded-full px-3 py-1.5 text-[13px] transition-colors ${scope === d ? "bg-emerald-600 font-semibold text-white" : "text-ink-500 hover:bg-ink-100"}`}>
              {d === "overall" ? "Whole show" : <>Day {i + 1} <span className={scope === d ? "text-emerald-100" : "text-ink-400"}>{niceDay(d)}</span></>}
            </button>
          ))}
        </div>
        {brief && <button type="button" onClick={copySummary} className={SECONDARY_BUTTON}><Copy className="h-4 w-4" /> Copy for team</button>}
        {inScope.length > 0 && (
          <button type="button" onClick={run} disabled={!!progress} className={`${ADD_BUTTON} disabled:opacity-60`}>
            {progress ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />} {progress ?? (brief ? "Update debrief" : "Run debrief")}
          </button>
        )}
      </div>

      {inScope.length === 0 ? (
        <div className={`${CARD} text-center`}>
          <p className="text-sm text-ink-500">No connections captured {scope === "overall" ? "at this show" : "on this day"} yet.</p>
          <Link href="/connections/new" className={`${ADD_BUTTON} mt-4`}><span className="text-base leading-none">+</span> Add connection</Link>
        </div>
      ) : (
        <>
          <section className={CARD}>
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-700"><Bot size={18} /></span>
              <div className="min-w-0 flex-1">
                <p className="text-[17px] font-semibold leading-snug text-ink-900">{brief?.headline ?? `${inScope.length} ${inScope.length === 1 ? "connection" : "connections"} captured. Run the debrief when the day is done.`}</p>
                <p className="mt-1 text-sm leading-relaxed text-ink-600">{brief?.summary ?? "ELOS reads your notes, sorts everyone by team, and tells you where to put your energy next."}</p>
                {newSince > 0 && <p className="mt-2 text-xs font-medium text-amber-700">{newSince} added since this debrief. Click Update debrief to include {newSince === 1 ? "it" : "them"}.</p>}
              </div>
            </div>

            <div className="mt-5 border-t border-ink-100 pt-4">
              <p className={LABEL}>Connections by team</p>
              <div className="mt-3 space-y-2.5">
                {bars.map((b) => (
                  <div key={b.label} className="flex items-center gap-3">
                    <span className="w-20 shrink-0 text-[13px] text-ink-600">{b.label}</span>
                    <div className="h-5 min-w-0 flex-1">
                      <div className="flex h-full gap-[2px] overflow-hidden rounded-r" style={{ width: `${(b.total / barMax) * 100}%` }}>
                        {TEAMS.filter((t) => b.counts[t] > 0).map((t) => (
                          <div key={t} title={`${b.label}, ${TEAM_META[t].label}: ${b.counts[t]}`} style={{ flexGrow: b.counts[t], flexBasis: 0, background: TEAM_META[t].color }} />
                        ))}
                        {b.counts.unsorted > 0 && <div title={`${b.label}, not sorted yet: ${b.counts.unsorted}`} className="bg-ink-100" style={{ flexGrow: b.counts.unsorted, flexBasis: 0 }} />}
                      </div>
                    </div>
                    <span className="w-8 shrink-0 text-right text-[13px] font-semibold tabular-nums text-ink-800">{b.total}</span>
                  </div>
                ))}
              </div>
              <div className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
                {shown.map((t) => (
                  <div key={t} className="flex items-start gap-2.5">
                    <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: TEAM_META[t].color }} />
                    <p className="text-[13px] leading-snug text-ink-500"><b className="text-ink-900">{counts[t]} {TEAM_META[t].label}</b><br />{TEAM_META[t].hint}</p>
                  </div>
                ))}
                {counts.unsorted > 0 && (
                  <div className="flex items-start gap-2.5">
                    <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-sm bg-ink-100" />
                    <p className="text-[13px] leading-snug text-ink-500"><b className="text-ink-900">{counts.unsorted} not sorted yet</b><br />Run the debrief to sort them</p>
                  </div>
                )}
              </div>
            </div>
          </section>

          {brief && (
            <div className="grid gap-5 lg:grid-cols-2">
              <section className={CARD}>
                <p className={LABEL}>Put your energy here</p>
                {focusList.length === 0 ? (
                  <p className="mt-3 text-sm text-ink-500">Nobody stands out yet. Add more detail to your notes and update the debrief.</p>
                ) : (
                  <ol className="mt-3 space-y-4">
                    {focusList.map((f, i) => (
                      <li key={f.supplier_id} className="flex gap-3">
                        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-emerald-50 text-xs font-semibold text-emerald-700">{i + 1}</span>
                        <div className="min-w-0">
                          <Link href={`/connections/${f.supplier_id}`} className="text-sm font-semibold text-ink-900 hover:text-emerald-700">{connById.get(f.supplier_id)!.company}</Link>
                          <p className="mt-0.5 text-[13px] leading-snug text-ink-600">{f.why}</p>
                          <p className="mt-1 text-[13px] leading-snug text-ink-500"><b className="font-semibold text-ink-700">How:</b> {f.how}</p>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
              <section className={`${CARD} space-y-5`}>
                <Points title={scope === "overall" ? "Do next" : "Do tomorrow"} items={brief.dos} icon={<Check className="h-3.5 w-3.5 text-emerald-600" />} />
                <Points title={scope === "overall" ? "Avoid" : "Avoid tomorrow"} items={brief.donts} icon={<X className="h-3.5 w-3.5 text-rose-500" />} />
                <Points title={scope === "overall" ? "For the next show" : "Looking back at today"} items={brief.lessons} icon={<Lightbulb className="h-3.5 w-3.5 text-amber-600" />} />
              </section>
            </div>
          )}

          {list.length + shown.length > 0 && (
            <section className="rounded-2xl border border-ink-200 bg-white">
              <div className="flex flex-wrap items-center gap-2 border-b border-ink-100 px-5 py-3">
                <h2 className="mr-auto text-sm font-semibold text-ink-900">Everyone, sorted</h2>
                {(["all", ...shown] as const).map((t) => (
                  <button key={t} type="button" onClick={() => setTeam(t)} aria-pressed={team === t}
                    className={`rounded-full px-2.5 py-1 text-[12.5px] transition-colors ${team === t ? "bg-ink-900 font-semibold text-white" : "text-ink-500 hover:bg-ink-100"}`}>
                    {t === "all" ? "All" : TEAM_META[t].label}
                  </button>
                ))}
              </div>
              <ul className="divide-y divide-ink-100">
                {list.map((c) => {
                  const t = byId.get(c.id)!;
                  return (
                    <li key={c.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:gap-4">
                      <span className="hidden h-8 w-1 shrink-0 rounded-full sm:block" style={{ background: TEAM_META[t.team].color }} aria-hidden />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <Link href={`/connections/${c.id}`} className="text-sm font-semibold text-ink-900 hover:text-emerald-700">{c.company}</Link>
                          {c.country && <span className="text-xs text-ink-400">{c.country}</span>}
                          {t.focus === "high" && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">High focus</span>}
                        </div>
                        {t.reason && <p className="mt-0.5 text-[13px] leading-snug text-ink-500">{t.reason}</p>}
                        {t.next_step && <p className="mt-0.5 text-[13px] leading-snug text-ink-700"><b className="font-semibold">{TIMING_LABEL[t.timing]}:</b> {t.next_step}</p>}
                      </div>
                      <div className="flex w-52 shrink-0 items-center gap-2 sm:justify-end">
                        {moving === c.id && <Loader2 className="h-4 w-4 animate-spin text-ink-400" />}
                        <Select size="sm" value={t.team} onChange={(v) => v !== t.team && move(c.id, v)} options={TEAM_OPTIONS} disabled={moving === c.id || !!progress} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          <p className="text-xs text-ink-400">These are suggestions from ELOS based on your notes. Move anyone with the menu beside their name, and ELOS will leave them where you put them.</p>
        </>
      )}
    </div>
  );
}

function Points({ title, items, icon }: { title: string; items: string[]; icon: React.ReactNode }) {
  if (!items?.length) return null;
  return (
    <div>
      <p className={LABEL}>{title}</p>
      <ul className="mt-2.5 space-y-2">
        {items.map((x) => (
          <li key={x} className="flex gap-2.5 text-[13.5px] leading-snug text-ink-700"><span className="mt-0.5 shrink-0">{icon}</span>{x}</li>
        ))}
      </ul>
    </div>
  );
}
