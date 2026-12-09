import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { getAuthedClient } from "@/lib/supabase/authed";
import { allowAiRequest } from "@/lib/rate-limit";
import { pickDraftTargets, type DraftSupplier, type ExistingDraft } from "@/lib/elos-drafts";

export const runtime = "nodejs";
export const maxDuration = 60;

// ELOS agent, step 1: write follow-up drafts for the signed-in user.
//
// ELOS only drafts. Each draft lands in followup_drafts with status "ready";
// the user approves, edits or skips it on the Follow-ups page, and sending
// happens from the user's own email or WhatsApp. Nothing is sent from here.
//
// Every read and write runs under the caller's session, so RLS keeps it to
// their own connections. Gated like ELOS (admin or elos_enabled), capped per
// user (lib/rate-limit.ts), and limited to a few drafts per click so a single
// request stays short and cheap.

const MODELS = ["claude-opus-5-5", "claude-sonnet-5"] as const;
const MAX_PER_RUN = 8;
const CONCURRENCY = 4;

const DRAFT_SCHEMA = {
  type: "object",
  properties: {
    subject: { type: "string", description: "Short email subject line, under 80 characters." },
    body: { type: "string", description: "The message body, ready to send, with greeting and sign-off." },
    reason: { type: "string", description: "One short sentence: which note or fact this draft is based on." },
  },
  required: ["subject", "body", "reason"],
  additionalProperties: false,
} as const;

function clip(s: unknown, n: number): string {
  return typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, n) : "";
}

export async function POST(req: Request) {
  const { supabase, user } = await getAuthedClient(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const { data: prof } = await supabase
    .from("profiles")
    .select("is_admin, elos_enabled, full_name, company_name")
    .eq("id", user.id)
    .single();
  if (!prof?.is_admin && !prof?.elos_enabled) {
    return NextResponse.json({ error: "Not available yet." }, { status: 403 });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "ELOS is not set up yet. Add ANTHROPIC_API_KEY in Vercel, then try again." }, { status: 503 });
  }

  // Settings and existing drafts. A missing table means migration 0060 has not
  // been applied: say so instead of failing in a confusing way.
  const [{ data: settings }, { data: existing, error: dErr }] = await Promise.all([
    supabase.from("elos_settings").select("tone, chase_days").eq("user_id", user.id).maybeSingle(),
    supabase.from("followup_drafts").select("supplier_id, kind, chase_day, status, acted_at"),
  ]);
  if (dErr) {
    return NextResponse.json({ error: "Follow-up drafts are not set up yet (migration 0060)." }, { status: 503 });
  }
  const tone: "friendly" | "formal" = settings?.tone === "formal" ? "formal" : "friendly";
  const chaseDays: number[] = Array.isArray(settings?.chase_days) ? settings!.chase_days : [3, 7, 14];

  const since = new Date(Date.now() - 90 * 86400000).toISOString();
  const { data: suppliers, error: sErr } = await supabase
    .from("suppliers")
    .select(
      "id, company_name, country, interest_type, follow_up_status, follow_up_note, notes, summary, created_at, exhibition:exhibitions(name), contacts(full_name, position, email, whatsapp, phone, is_primary), products(name), meetings(notes, met_on)",
    )
    .neq("follow_up_status", "closed")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(300);
  if (sErr) return NextResponse.json({ error: "Could not load your connections." }, { status: 500 });

  const { targets, needsNotes } = pickDraftTargets(
    (suppliers ?? []) as unknown as DraftSupplier[],
    (existing ?? []) as ExistingDraft[],
    chaseDays,
    new Date(),
  );
  const batch = targets.slice(0, MAX_PER_RUN);
  if (batch.length === 0) {
    return NextResponse.json({ created: 0, waiting: 0, needsNotes, limited: false });
  }

  const sender = [clip(prof?.full_name, 80), clip(prof?.company_name, 80)].filter(Boolean).join(", ");
  const system =
    "You are ELOS, the follow-up assistant inside ExpoLead OS, a lead tool for trade show exhibitors. " +
    "Write ONE follow-up message from the user to a person they met at a trade show. The user will read it, may edit it, and sends it themselves by email or WhatsApp. " +
    "Rules: use only the facts given; never invent prices, quantities, dates, samples, attachments or promises that are not in the notes; if the notes are thin, write a warm, short message that asks a useful next question instead of guessing. " +
    "Keep it under 110 words, plain and human, like a busy salesperson writing to a buyer. No em dashes or long dashes; use commas or full stops. No markdown, no bullet points, no placeholders in square brackets. " +
    "Greet the contact by first name if known. End with a short sign-off using the sender's name and company if given. " +
    (tone === "formal"
      ? "Tone: formal and courteous, as to a senior buyer. "
      : "Tone: friendly and warm, still professional. ") +
    "For a chase message, refer briefly to the earlier note, add no pressure, and make replying easy. " +
    "Write in English unless the notes are clearly in another language, then use that language.";

  const anthropic = new Anthropic({ apiKey });
  let created = 0;
  let limited = false;
  let failed = 0;

  async function draftOne(t: (typeof batch)[number]) {
    if (limited) return;
    if (!(await allowAiRequest(supabase, "elos_drafts_month")) || !(await allowAiRequest(supabase, "elos_drafts"))) {
      limited = true;
      return;
    }
    const s = t.supplier;
    const contacts = s.contacts ?? [];
    const primary = contacts.find((c) => c.is_primary) ?? contacts[0];
    const meetings = (s.meetings ?? [])
      .slice()
      .sort((a, b) => (a.met_on < b.met_on ? 1 : -1))
      .slice(0, 3)
      .map((m) => clip(m.notes, 400))
      .filter(Boolean);
    const content = [
      t.kind === "first" ? "Message type: first follow-up after the show." : `Message type: gentle chase, ${t.chaseDay} days after the first follow-up got no reply.`,
      sender ? `Sender: ${sender}` : "",
      `Company met: ${clip(s.company_name, 120)}${s.country ? ` (${clip(s.country, 60)})` : ""}`,
      s.exhibition?.name ? `Exhibition: ${clip(s.exhibition.name, 120)}` : "",
      primary?.full_name ? `Contact: ${clip(primary.full_name, 80)}${primary.position ? `, ${clip(primary.position, 80)}` : ""}` : "",
      (s.products ?? []).length ? `Products discussed: ${(s.products ?? []).map((p) => clip(p.name, 60)).filter(Boolean).slice(0, 8).join("; ")}` : "",
      s.follow_up_note ? `Next action noted: ${clip(s.follow_up_note, 300)}` : "",
      s.summary ? `Conversation summary: ${clip(s.summary, 700)}` : "",
      s.notes ? `Notes: ${clip(s.notes, 700)}` : "",
      meetings.length ? `Later interactions: ${meetings.join(" | ")}` : "",
    ].filter(Boolean).join("\n");

    for (const model of MODELS) {
      try {
        const msg = await anthropic.messages.create({
          model,
          max_tokens: 2000,
          system,
          output_config: { effort: "low", format: { type: "json_schema", schema: DRAFT_SCHEMA } },
          messages: [{ role: "user", content }],
        });
        if (msg.stop_reason === "refusal") continue;
        const text = msg.content
          .filter((b): b is Anthropic.TextBlock => b.type === "text")
          .map((b) => b.text)
          .join("")
          .trim();
        const out = JSON.parse(text) as { subject?: string; body?: string; reason?: string };
        const body = clip2(out.body, 4000);
        if (!body) continue;
        const { error } = await supabase.from("followup_drafts").insert({
          supplier_id: s.id,
          kind: t.kind,
          chase_day: t.kind === "chase" ? t.chaseDay : null,
          subject: clip(out.subject, 200),
          body,
          reason: clip(out.reason, 400),
          model,
        });
        // 23505 = a draft for this step already exists (another tab got there first).
        if (!error || error.code === "23505") {
          if (!error) created++;
          return;
        }
        console.error("elos drafts: insert failed", error.message);
        failed++;
        return;
      } catch (e) {
        console.error("elos drafts: model call failed", model, e instanceof Error ? e.message : e);
      }
    }
    failed++;
  }

  // Small worker pool so a batch finishes well inside the function time limit.
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, batch.length) }, async () => {
      while (i < batch.length) {
        const t = batch[i++];
        await draftOne(t);
      }
    }),
  );

  return NextResponse.json({
    created,
    failed,
    limited,
    needsNotes,
    waiting: Math.max(0, targets.length - created - failed),
  });
}

// Keeps line breaks (unlike clip), trims and caps length.
function clip2(s: unknown, n: number): string {
  return typeof s === "string" ? s.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, n) : "";
}
