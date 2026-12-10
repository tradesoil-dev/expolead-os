import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import ShowDebrief, { type DebriefConn, type SavedDebrief } from "@/components/ShowDebrief";
import { createClient } from "@/lib/supabase/server";
import { isCaptured, type Triage } from "@/lib/elos-debrief";

export const metadata = { title: "Show debrief | ExpoLead OS" };

export default async function ShowDebriefPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: prof }, { data: exhibition }] = await Promise.all([
    supabase.from("profiles").select("is_admin, elos_enabled").eq("id", user.id).single(),
    supabase.from("exhibitions").select("id, name, location, start_date, end_date").eq("id", id).maybeSingle(),
  ]);
  if (!exhibition || (!prof?.is_admin && !prof?.elos_enabled)) notFound();

  const [{ data: rows }, { data: briefs, error: briefErr }] = await Promise.all([
    supabase
      .from("suppliers")
      .select("id, company_name, country, is_target, visited, visit_date, created_at")
      .eq("exhibition_id", id)
      .order("created_at", { ascending: true })
      .limit(1000),
    supabase.from("show_debriefs").select("scope, content, connection_count, updated_at").eq("exhibition_id", id),
  ]);

  const conns: DebriefConn[] = ((rows ?? []) as any[])
    .filter(isCaptured)
    .map((s) => ({ id: s.id, company: s.company_name, country: s.country, visit_date: s.visit_date, created_at: s.created_at }));

  const triage: Triage[] = [];
  let ready = !briefErr;
  for (let i = 0; ready && i < conns.length; i += 100) {
    const { data, error } = await supabase
      .from("connection_triage")
      .select("supplier_id, team, focus, timing, reason, next_step, set_by")
      .in("supplier_id", conns.slice(i, i + 100).map((c) => c.id));
    if (error) ready = false;
    triage.push(...((data ?? []) as Triage[]));
  }
  if (!ready) console.error("show debrief: tables unavailable", briefErr?.message ?? "triage");

  return (
    <>
      <div className="px-6 pt-6 md:px-8">
        <Link href={`/exhibitions/${id}`} className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-600 transition-colors hover:text-emerald-700">
          ← Back to {exhibition.name}
        </Link>
      </div>
      <PageHeader title="Show debrief" subtitle={exhibition.name} />
      <main className="flex-1 p-4 sm:p-6 md:p-8">
        {ready ? (
          <ShowDebrief
            exhibitionId={id}
            startDate={exhibition.start_date}
            endDate={exhibition.end_date}
            conns={conns}
            triage={triage}
            briefs={(briefs ?? []) as SavedDebrief[]}
          />
        ) : (
          <p className="rounded-xl border border-ink-200 bg-white p-5 text-sm text-ink-500">The show debrief is not set up yet.</p>
        )}
      </main>
    </>
  );
}
