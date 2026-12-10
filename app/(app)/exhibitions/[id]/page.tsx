import Link from "next/link";
import { notFound } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import { getExhibitions, getSuppliers, getMeetingsForExhibition, getOpportunities } from "@/lib/data";
import { getCurrency } from "@/lib/currency";
import { formatMoney } from "@/lib/currencies";
import { SECONDARY_BUTTON } from "@/lib/ui";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import ExhibitionCostEditor from "@/components/ExhibitionCostEditor";
import ExhibitionSetup from "@/components/ExhibitionSetup";
import ExhibitionAssistant from "@/components/ExhibitionAssistant";

export default async function ExhibitionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  // Fetch everything in parallel instead of a sequential waterfall. Meetings key
  // off the URL id (same as exhibition.id when it exists); if the exhibition is
  // missing we notFound() below and discard the rest.
  const [exhibitions, allSuppliers, meetings, currency, opportunities, profile] = await Promise.all([
    getExhibitions(),
    getSuppliers(),
    getMeetingsForExhibition(id),
    getCurrency(),
    getOpportunities(),
    (async () => {
      if (!isSupabaseConfigured) return { firstName: "", isAdmin: false, elosEnabled: false };
      const supabase = await createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return { firstName: "", isAdmin: false, elosEnabled: false };
      const { data } = await supabase.from("profiles").select("full_name, is_admin, elos_enabled").eq("id", user.id).single();
      return {
        firstName: (data?.full_name ?? "").trim().split(" ")[0] ?? "",
        isAdmin: !!data?.is_admin,
        elosEnabled: !!data?.is_admin || !!data?.elos_enabled,
      };
    })(),
  ]);
  const firstName = profile.firstName;

  const exhibition = exhibitions.find((ex) => ex.id === id);
  if (!exhibition) {
    notFound();
  }

  const suppliers = allSuppliers.filter((s) => s.exhibition_id === exhibition.id);

  const visited = suppliers.filter((s) => s.visited).length;
  const remaining = suppliers.length - visited;

  const followUpsScheduled = suppliers.filter(
    (s) => s.follow_up_date && s.follow_up_status !== "closed"
  ).length;

  // Opportunities are linked to a show by its name (the field the opportunity
  // form stores). Sum their deal value for this exhibition's revenue pipeline.
  const showOpps = opportunities.filter(
    (o) => o.exhibition && exhibition.name && o.exhibition === exhibition.name
  );
  const pipelineValue = showOpps.reduce((sum, o) => sum + (Number(o.deal_value) || 0), 0);

  return (
    <>
      <div className="px-6 md:px-8 pt-6">
        <Link href="/exhibitions" className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-600 hover:text-emerald-700 transition-colors">
          ← Back to Exhibitions
        </Link>
      </div>
      <PageHeader
        title={exhibition.name}
        subtitle={exhibition.location ?? "Exhibition"}
        action={profile.elosEnabled ? <Link href={`/exhibitions/${exhibition.id}/debrief`} className={SECONDARY_BUTTON}>Show debrief</Link> : undefined}
      />

      <main className="flex-1 p-4 sm:p-6 md:p-8 space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border-2 border-emerald-400 bg-white p-4 text-center">
            <p className="text-2xl font-bold text-emerald-600">{suppliers.length}</p>
            <p className="text-sm text-ink-500">Connections Captured</p>
          </div>

          <div className="rounded-xl border-2 border-blue-400 bg-white p-4 text-center">
            <p className="text-2xl font-bold text-blue-600">{visited}</p>
            <p className="text-sm text-ink-500">Booths Visited</p>
          </div>

          <div className="rounded-xl border-2 border-amber-400 bg-white p-4 text-center">
            <p className="text-2xl font-bold text-amber-600">{remaining}</p>
            <p className="text-sm text-ink-500">Remaining Booths</p>
          </div>

          <ExhibitionCostEditor
            exhibitionId={exhibition.id}
            current={exhibition.cost ?? null}
            currency={currency}
          />
        </div>

        <ExhibitionSetup
          exhibitionId={exhibition.id}
          current={{
            attending_as: exhibition.attending_as ?? "visiting",
            own_hall: exhibition.own_hall,
            own_booth_number: exhibition.own_booth_number,
            own_stand_location: exhibition.own_stand_location,
          }}
          initialCompleted={exhibition.prep_completed ?? []}
          firstName={firstName}
        />
<div className="grid gap-4 lg:grid-cols-4">
  <div className="rounded-xl border border-ink-200 bg-white p-4">
    <h3 className="font-semibold text-emerald-700">Meetings</h3>
    <p className="mt-2 text-sm text-ink-500">
  {meetings.length === 0
    ? "No meetings recorded."
    : `${meetings.length} meeting${meetings.length === 1 ? "" : "s"} recorded.`}
</p>
  </div>

  <div className="rounded-xl border border-ink-200 bg-white p-4">
    <h3 className="font-semibold text-emerald-700">Exhibition Intelligence</h3>
    <div className="mt-3 space-y-2 text-sm">
  <div className="flex justify-between">
    <span className="text-ink-500">Connections</span>
    <span className="font-medium">{suppliers.length}</span>
  </div>

  <div className="flex justify-between">
    <span className="text-ink-500">Visited</span>
    <span className="font-medium">{visited}</span>
  </div>

  <div className="flex justify-between">
    <span className="text-ink-500">Remaining</span>
    <span className="font-medium">{remaining}</span>
  </div>

  <div className="mt-1 border-t border-ink-100 pt-2">
    <p className="text-ink-500">Location</p>
    <p className="mt-0.5 font-medium leading-snug">
      {exhibition.location ?? "-"}
    </p>
  </div>
</div>
    
  </div>

  <div className="rounded-xl border border-ink-200 bg-white p-4">
    <h3 className="font-semibold text-emerald-700">Follow-ups</h3>
    <p className="mt-2 text-sm text-ink-500">
      {followUpsScheduled === 0
        ? "No follow-ups scheduled."
        : `${followUpsScheduled} follow-up${followUpsScheduled === 1 ? "" : "s"} scheduled.`}
    </p>
  </div>

  <div className="rounded-xl border border-ink-200 bg-white p-4">
    <h3 className="font-semibold text-emerald-700">Revenue Pipeline</h3>
    {showOpps.length === 0 ? (
      <p className="mt-2 text-sm text-ink-500">
        No opportunities linked to this show yet.
      </p>
    ) : (
      <div className="mt-2">
        <p className="text-xl font-bold tabular-nums text-emerald-700">{formatMoney(pipelineValue, currency)}</p>
        <p className="mt-0.5 text-sm text-ink-500">
          Across {showOpps.length} {showOpps.length === 1 ? "opportunity" : "opportunities"}
        </p>
      </div>
    )}
  </div>
</div>
        {profile.elosEnabled && (
          <ExhibitionAssistant
            exhibitionId={exhibition.id}
            exhibitionName={exhibition.name}
            currency={currency}
          />
        )}

        <div className="rounded-xl border border-ink-200 bg-white">
          <div className="border-b border-ink-100 px-4 py-3">
            <h2 className="font-semibold text-emerald-700">Connections at this Exhibition</h2>
          </div>

          {suppliers.length === 0 ? (
            <p className="p-4 text-sm text-ink-400">
              No connections linked to this exhibition yet.
            </p>
          ) : (
            <div className="max-h-[32rem] divide-y divide-ink-100 overflow-y-auto">
              {suppliers.map((supplier) => (
                <Link
                  key={supplier.id}
                  href={`/connections/${supplier.id}`}
                  className="flex items-center justify-between px-4 py-3 hover:bg-ink-50"
                >
                  <div>
                    <p className="font-medium">{supplier.company_name}</p>

                    <p className="text-sm text-ink-500">
                      Hall: {supplier.hall ?? "-"} | Booth: {supplier.booth_number ?? "-"}
                    </p>
                  </div>

                  {supplier.visited ? (
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
                      <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                      Visited
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-ink-100 px-2.5 py-1 text-xs font-medium text-ink-500">
                      <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
                      Pending
                    </span>
                  )}
                </Link>
              ))}
            </div>
          )}
        </div>
      </main>
    </>
  );
}