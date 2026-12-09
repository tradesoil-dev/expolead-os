"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bot, Loader2, Settings2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/components/useToast";
import { ADD_BUTTON, SECONDARY_BUTTON } from "@/lib/ui";
import { waNumber } from "@/lib/elos-drafts";

export type ElosDraft = {
  id: string;
  supplier_id: string;
  kind: "first" | "chase";
  chase_day: number | null;
  subject: string;
  body: string;
  reason: string;
  status: "ready" | "sent" | "skipped";
  channel: "email" | "whatsapp" | null;
  acted_at: string | null;
  company: string;
  exhibition: string | null;
  contactName: string | null;
  email: string | null;
  whatsapp: string | null;
  followUpStatus: string;
};

export type ElosSettings = { tone: "friendly" | "formal"; chase_days: number[] };

const SMALL = "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold disabled:opacity-50";

// ELOS agent, step 1: the "Drafts ready" panel on Follow-ups.
// ELOS writes drafts (POST /api/elos/drafts); the user approves, edits or
// skips each one here. Approving opens the user's own email or WhatsApp with
// the message filled in, then marks the draft sent and logs the touch on the
// connection. ExpoLead itself never sends anything.
export default function ElosDrafts({ drafts, settings }: { drafts: ElosDraft[]; settings: ElosSettings }) {
  const router = useRouter();
  const { showToast, ToastUI } = useToast();
  const [tab, setTab] = useState<"ready" | "done">("ready");
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<Record<string, string>>({});
  const [showSettings, setShowSettings] = useState(false);
  const [tone, setTone] = useState(settings.tone);
  const [days, setDays] = useState<number[]>(settings.chase_days);
  const [savingSettings, setSavingSettings] = useState(false);

  const ready = drafts.filter((d) => d.status === "ready");
  const done = drafts.filter((d) => d.status !== "ready");
  const list = tab === "ready" ? ready : done;

  async function writeDrafts() {
    setWriting(true);
    try {
      const res = await fetch("/api/elos/drafts", { method: "POST" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(j.error || "ELOS could not write drafts. Please try again.", "error");
        return;
      }
      const parts: string[] = [];
      parts.push(j.created ? `${j.created} new ${j.created === 1 ? "draft" : "drafts"} ready` : "No new drafts needed");
      if (j.waiting > 0) parts.push(`${j.waiting} more waiting, click again`);
      if (j.limited) parts.push("monthly ELOS limit reached");
      showToast(parts.join(". ") + ".", j.failed && !j.created ? "error" : "success");
      setTab("ready");
      router.refresh();
    } catch {
      showToast("ELOS could not write drafts. Check your connection and try again.", "error");
    } finally {
      setWriting(false);
    }
  }

  async function update(id: string, patch: Record<string, unknown>) {
    const { error } = await createClient()
      .from("followup_drafts")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", id);
    return error;
  }

  async function saveEdit(d: ElosDraft) {
    const body = (editing[d.id] ?? "").trim();
    if (!body) return;
    setBusy(d.id);
    const err = await update(d.id, { body: body.slice(0, 4000) });
    setBusy(null);
    if (err) return showToast(err.message, "error");
    setEditing(({ [d.id]: _, ...rest }) => rest);
    showToast("Draft updated.");
    router.refresh();
  }

  async function skip(d: ElosDraft) {
    setBusy(d.id);
    const err = await update(d.id, { status: "skipped", acted_at: new Date().toISOString() });
    setBusy(null);
    if (err) return showToast(err.message, "error");
    showToast("Skipped. You can still follow up by hand.");
    router.refresh();
  }

  async function approve(d: ElosDraft, channel: "email" | "whatsapp") {
    const body = (editing[d.id] ?? d.body).trim();
    const phone = waNumber(d.whatsapp);
    // Open the user's own app first, inside the click, so browsers allow it.
    if (channel === "email") {
      const href = `mailto:${encodeURIComponent(d.email ?? "")}?subject=${encodeURIComponent(d.subject)}&body=${encodeURIComponent(body)}`;
      window.location.href = href;
    } else {
      window.open(`https://wa.me/${phone}?text=${encodeURIComponent(body)}`, "_blank", "noopener");
    }
    setBusy(d.id);
    const supabase = createClient();
    const now = new Date();
    const err = await update(d.id, { status: "sent", channel, body, acted_at: now.toISOString() });
    if (!err) {
      // Log the touch on the connection, like a logged interaction, and move a
      // New lead to Contacted. Best effort: the draft is already marked sent.
      await supabase.from("meetings").insert({
        supplier_id: d.supplier_id,
        met_on: now.toISOString().slice(0, 10),
        meeting_type: "other",
        notes: `${d.kind === "chase" ? "Chase" : "Follow-up"} sent by ${channel === "email" ? "email" : "WhatsApp"} (drafted by ELOS): ${body.slice(0, 300)}`,
      });
      if (d.followUpStatus === "new") {
        await supabase.from("suppliers").update({ follow_up_status: "contacted" }).eq("id", d.supplier_id);
      }
    }
    setBusy(null);
    if (err) return showToast(err.message, "error");
    showToast(channel === "email" ? "Marked as sent. Your email app has the message ready." : "Marked as sent. WhatsApp has the message ready.");
    router.refresh();
  }

  async function saveSettings() {
    setSavingSettings(true);
    const { error } = await createClient()
      .from("elos_settings")
      .upsert({ tone, chase_days: days.slice().sort((a, b) => a - b), updated_at: new Date().toISOString() });
    setSavingSettings(false);
    if (error) return showToast(error.message, "error");
    setShowSettings(false);
    showToast("ELOS draft settings saved. New drafts will use them.");
  }

  return (
    <section id="drafts" className="w-full max-w-3xl scroll-mt-24 rounded-xl border border-amber-200 bg-gradient-to-b from-amber-50/70 to-white shadow-card">
      {ToastUI}
      <div className="flex flex-wrap items-center gap-2 border-b border-amber-100 px-4 py-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-amber-100 text-amber-700"><Bot className="h-4 w-4" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-slate-900">Drafts ready <span className="font-normal text-slate-400">({ready.length})</span></h2>
          <p className="hidden text-[11px] text-ink-500 sm:block">ELOS drafts each follow-up from your notes. Nothing is sent until you approve it.</p>
        </div>
        <button type="button" onClick={() => setShowSettings((v) => !v)} className={`${SMALL} border-ink-200 bg-white text-ink-700 hover:bg-ink-50`} aria-expanded={showSettings}>
          <Settings2 className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Settings</span>
        </button>
        <button type="button" onClick={writeDrafts} disabled={writing} className={`${SMALL} border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700`}>
          {writing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bot className="h-3.5 w-3.5" />} {writing ? "Writing…" : "Write drafts"}
        </button>
      </div>

      {showSettings && (
        <div className="space-y-3 border-b border-amber-100 bg-white px-4 py-4 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            <span className="w-28 text-xs font-semibold text-ink-600">Tone</span>
            {(["friendly", "formal"] as const).map((t) => (
              <button key={t} type="button" onClick={() => setTone(t)} className={`${SMALL} ${tone === t ? "border-emerald-600 bg-emerald-600 text-white" : "border-ink-200 bg-white text-ink-700 hover:bg-ink-50"}`}>
                {t === "friendly" ? "Friendly" : "Formal"}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="w-28 text-xs font-semibold text-ink-600">Chase if no reply</span>
            {[3, 7, 14].map((d) => (
              <label key={d} className="inline-flex items-center gap-1.5 text-[13px] text-ink-700">
                <input type="checkbox" checked={days.includes(d)} onChange={(e) => setDays((v) => (e.target.checked ? [...v, d] : v.filter((x) => x !== d)))} className="h-4 w-4 accent-emerald-600" />
                Day {d}
              </label>
            ))}
          </div>
          <p className="text-xs text-ink-500">ELOS never sends anything. You approve every message, and it goes from your own email or WhatsApp.</p>
          <div className="flex items-center justify-between gap-2">
            <button type="button" onClick={() => setShowSettings(false)} className={SECONDARY_BUTTON}>Back</button>
            <button type="button" onClick={saveSettings} disabled={savingSettings} className={ADD_BUTTON}>
              {savingSettings && <Loader2 className="h-4 w-4 animate-spin" />} Save settings
            </button>
          </div>
        </div>
      )}

      <div className="flex gap-1 px-4 pt-3">
        {(["ready", "done"] as const).map((k) => (
          <button key={k} type="button" onClick={() => setTab(k)} aria-pressed={tab === k} className={`rounded-full px-3 py-1.5 text-[13px] transition-colors ${tab === k ? "bg-emerald-600 font-semibold text-white" : "text-ink-500 hover:bg-ink-100"}`}>
            {k === "ready" ? `Ready (${ready.length})` : `Sent and skipped (${done.length})`}
          </button>
        ))}
      </div>

      {list.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-ink-500">
          {tab === "ready" ? "No drafts waiting. Click Write drafts and ELOS will draft a follow-up for each new connection that has notes." : "Nothing sent or skipped yet."}
        </p>
      ) : (
        <ul className="space-y-3 px-4 py-3">
          {list.map((d) => {
            const isEditing = d.id in editing;
            const phone = waNumber(d.whatsapp);
            return (
              <li key={d.id} className="rounded-xl border border-ink-200 bg-white p-3.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Link href={`/connections/${d.supplier_id}`} className="text-sm font-semibold text-slate-900 hover:text-emerald-700">{d.company}</Link>
                  {d.contactName && <span className="text-xs text-ink-500">{d.contactName}</span>}
                  <span className="ml-auto rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                    {d.kind === "chase" ? `Chase, day ${d.chase_day}` : "First follow-up"}
                  </span>
                </div>
                {d.subject && <p className="mt-2 text-xs text-ink-500">Subject: <span className="text-ink-700">{d.subject}</span></p>}
                {isEditing ? (
                  <textarea
                    value={editing[d.id]}
                    onChange={(e) => setEditing((m) => ({ ...m, [d.id]: e.target.value }))}
                    rows={7}
                    className="mt-2 w-full rounded-lg border border-ink-200 bg-white px-3 py-2 text-base outline-none focus:border-emerald-500 sm:text-sm"
                    aria-label={`Edit draft for ${d.company}`}
                  />
                ) : (
                  <p className="mt-2 whitespace-pre-wrap rounded-lg border border-ink-100 bg-paper px-3 py-2 text-sm text-ink-800">{d.body}</p>
                )}
                {d.reason && <p className="mt-1.5 text-xs text-ink-500">Why this draft: {d.reason}</p>}

                {d.status === "ready" ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button type="button" disabled={busy === d.id} onClick={() => skip(d)} className={`${SMALL} border-ink-200 bg-white text-ink-700 hover:bg-ink-50`}>Skip</button>
                    {isEditing ? (
                      <button type="button" disabled={busy === d.id} onClick={() => saveEdit(d)} className={`${SMALL} border-ink-200 bg-white text-ink-700 hover:bg-ink-50`}>Save</button>
                    ) : (
                      <button type="button" onClick={() => setEditing((m) => ({ ...m, [d.id]: d.body }))} className={`${SMALL} border-ink-200 bg-white text-ink-700 hover:bg-ink-50`}>Edit</button>
                    )}
                    <button
                      type="button"
                      onClick={() => navigator.clipboard?.writeText((editing[d.id] ?? d.body).trim()).then(() => showToast("Copied."), () => showToast("Could not copy.", "error"))}
                      className={`${SMALL} border-ink-200 bg-white text-ink-700 hover:bg-ink-50`}
                    >
                      Copy
                    </button>
                    <span className="flex-1" />
                    {busy === d.id && <Loader2 className="h-4 w-4 animate-spin text-ink-400" />}
                    <button type="button" disabled={busy === d.id || !phone} onClick={() => approve(d, "whatsapp")} title={phone ? "" : "No WhatsApp or phone number on this contact"} className={`${SMALL} border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50`}>
                      Send by WhatsApp
                    </button>
                    <button type="button" disabled={busy === d.id || !d.email} onClick={() => approve(d, "email")} title={d.email ? "" : "No email on this contact"} className={`${SMALL} border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700`}>
                      Send by email
                    </button>
                  </div>
                ) : (
                  <p className="mt-2 text-xs font-semibold text-ink-500">
                    {d.status === "sent" ? `Sent by ${d.channel === "whatsapp" ? "WhatsApp" : "email"}` : "Skipped"}
                    {d.acted_at ? ` on ${new Date(d.acted_at).toLocaleDateString()}` : ""}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
