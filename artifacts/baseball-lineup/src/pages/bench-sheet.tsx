import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ClipboardList, Loader2, Printer, Shuffle, Users } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useToast } from "@/hooks/use-toast";
import { toastError } from "@/lib/toast-error";
import { useConfirm } from "@/lib/confirm";
import { shortNames } from "@/lib/short-names";
import { usePermission } from "@/hooks/use-permission";
import { useTeamSettings } from "@/hooks/use-team-settings";
import { BenchSheetTable } from "@/components/basketball/bench-sheet-table";
import { GameSheetPrint } from "@/components/basketball/game-sheet-print";
import { QueueList } from "@/components/basketball/queue-list";
import { SeasonPriorityButton, SeasonPriorityNotes, useSeasonPriority } from "@/components/basketball/season-priority";
import { FixOrderForRules } from "@/components/basketball/fix-order-button";
import { LimitWarning } from "@/components/basketball/limit-warning";
import {
  BASKETBALL_SETUP_KEY,
  fetchBasketballSetup,
  normalizeSetup,
  type BasketballSetup,
  type SetupGameDay,
  type SetupTags,
} from "@/lib/basketball-setup";
import {
  buildRotation,
  GROUP_LAYOUTS,
  groupedQueues,
  groupsFor,
  reorderGroup,
  reshuffleStartingOrder,
  roleIn,
  spotsByShift,
  withLayoutRoles,
  type BasketballPlayer,
  type BasketballSettings,
  type GroupLayoutId,
} from "@/lib/basketball-rotation";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const QUERY_KEY = BASKETBALL_SETUP_KEY;

/** Players on the floor. */
const ON_COURT = 5;

type Tags = SetupTags;
type GameDay = SetupGameDay;
type RotationSetup = BasketballSetup;
interface Draft { settings: BasketballSettings; tags: Record<number, Tags>; gameDay: GameDay }
const fetchSetup = fetchBasketballSetup;

function toDraft(setup: RotationSetup): Draft {
  return {
    settings: { ...setup.settings },
    tags: Object.fromEntries(setup.players.map((p) => [p.id, { role: p.role, big: p.big, position: p.position }])),
    gameDay: { ...setup.gameDay },
  };
}

const inputClass =
  "mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-base focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60";

function NumberField({ label, value, step, min, max, onChange, disabled, hint }: {
  label: string; value: number; step: number; min: number; max?: number; onChange: (n: number) => void; disabled: boolean; hint?: string;
}) {
  return (
    <label className="block text-sm font-semibold">
      {label}
      <input
        type="number"
        inputMode="decimal"
        value={Number.isFinite(value) ? value : ""}
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))}
        className={inputClass}
      />
      {hint && <span className="mt-1 block text-xs font-normal text-muted-foreground">{hint}</span>}
    </label>
  );
}

export default function BenchSheetPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [, navigate] = useLocation();
  const { can, isLoading: permissionLoading } = usePermission();
  const canEdit = can("partial");
  const { teamName, sportProfile } = useTeamSettings();
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: QUERY_KEY, queryFn: fetchSetup, select: normalizeSetup });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const layout: GroupLayoutId = data?.settings.groupLayout ?? "guards-front";

  // Take the server copy whenever there are no local edits to protect.
  useEffect(() => {
    if (data && !dirty) setDraft(toDraft(data));
  }, [data, dirty]);

  const update = (change: (d: Draft) => Draft) => {
    setDraft((d) => (d ? change(d) : d));
    setDirty(true);
  };

  const save = useMutation({
    mutationFn: async (d: Draft) => {
      // Guard and front spots only matter (and only show) in Guards / Front; don't let old ones block other saves.
      const s = d.settings;
      const spots = layout !== "guards-front" && s.guardSpots + s.frontSpots !== ON_COURT ? { guardSpots: 2, frontSpots: 3 } : {};
      const r = await fetch(`${BASE}/api/basketball-rotation`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...s, ...spots, playerTags: d.tags, gameDay: d.gameDay }),
      });
      if (!r.ok) {
        const body = (await r.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `Save failed (${r.status})`);
      }
    },
    onSuccess: async () => {
      setDirty(false);
      await qc.invalidateQueries({ queryKey: QUERY_KEY });
      toast({ title: "Bench sheet saved" });
    },
    onError: (err) => toastError(toast, "Couldn't save the bench sheet", err),
  });

  useEffect(() => {
    if (!dirty || !canEdit) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, canEdit]);

  // Links inside the app don't trigger beforeunload, so ask before following one.
  useEffect(() => {
    if (!dirty || !canEdit) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.target === "_blank" || link.origin !== window.location.origin) return;
      e.preventDefault();
      e.stopPropagation();
      const path = link.pathname.startsWith(BASE) ? link.pathname.slice(BASE.length) || "/" : link.pathname;
      void confirm({
        title: "Leave without saving?",
        description: "Your changes to the bench sheet haven't been saved.",
        confirmText: "Leave without saving",
        cancelText: "Stay here",
        variant: "destructive",
      }).then((leave) => {
        if (leave) navigate(path + link.search + link.hash);
      });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [dirty, canEdit, confirm, navigate]);

  // Roster players merged with the (possibly edited) tags, as the rotation sees them.
  const players: BasketballPlayer[] = useMemo(
    () =>
      data && draft
        ? data.players.map((p) => {
            const t = draft.tags[p.id] ?? p;
            return { id: String(p.id), name: p.name, role: t.role, big: t.big, position: t.position };
          })
        : [],
    [data, draft],
  );
  // The sheet itself goes by first names (as on the court display), so it fits a phone and one printed page.
  const sheetPlayers = useMemo(() => {
    const short = shortNames(players, (id) => data?.players.find((x) => String(x.id) === id)?.number ?? null);
    return players.map((p) => ({ ...p, name: short.get(p.id) ?? p.name }));
  }, [players, data]);
  const absentIds = useMemo(() => (draft?.gameDay.absentIds ?? []).map(String), [draft]);
  const groups = useMemo(() => (draft ? groupsFor({ ...draft.settings, groupLayout: layout }) : []), [draft, layout]);
  const queues = useMemo(
    () => (draft ? groupedQueues(players, { ...draft.settings, groupLayout: layout }, draft.gameDay.order.map(String), absentIds) : []),
    [draft, players, absentIds, layout],
  );
  // Pairing rules (Settings → Rotation) for the warnings and Fix order.
  const pairing = useMemo(
    () => ({ neverTogether: data?.rules.neverTogether ?? [], atLeastOne: data?.rules.atLeastOne ?? [] }),
    [data?.rules],
  );
  const rotation = useMemo(
    () =>
      draft &&
      buildRotation({
        players: sheetPlayers,
        // The team default (Settings → Rotation); 2 when the team asks each game.
        settings: { ...draft.settings, groupLayout: layout, subSize: data?.defaultSubSize ?? 2 },
        order: draft.gameDay.order.map(String),
        absentIds,
        pairing,
      }),
    [draft, sheetPlayers, layout, absentIds, data?.defaultSubSize, pairing],
  );
  // Season priority: who's behind gets the starts and the extra time (with "why" notes).
  const prioritySettings = useMemo(
    () => (draft ? { ...draft.settings, groupLayout: layout, subSize: data?.defaultSubSize ?? 2 } : null),
    [draft, layout, data?.defaultSubSize],
  );
  const benchOrder = useMemo(() => (draft?.gameDay.order ?? []).map(String), [draft]);
  const priority = useSeasonPriority(players, prioritySettings, benchOrder, absentIds);

  const spotsWrong = !!draft && layout === "guards-front" && draft.settings.guardSpots + draft.settings.frontSpots !== ON_COURT;
  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <div className="eyebrow text-primary/70">Game day</div>
        <h1 className="page-title mt-1 flex items-center gap-3 text-foreground">
          <ClipboardList className="h-7 w-7 text-primary" />
          Bench Sheet
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Your team's roles and game settings, and a default rotation in shifts. Each game's own lineup (who's here, starting order, subs at a time) is set on its game page.
        </p>
      </div>
      {canEdit && draft && (
        <div className="flex items-center gap-2">
          {/* A first guess that's already right can be saved as it is. */}
          <Button onClick={() => save.mutate(draft)} disabled={(!dirty && data?.saved !== false) || spotsWrong || save.isPending}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save
          </Button>
        </div>
      )}
    </div>
  );

  if (sportProfile.id !== "basketball") {
    return (
      <div className="space-y-6">
        {header}
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            The bench sheet is for basketball teams. Switch this team's sport in <Link href="/settings" className="font-semibold underline">Settings</Link>.
          </AlertDescription>
        </Alert>
      </div>
    );
  }
  if (isLoading || (data && !draft)) {
    return (
      <div className="space-y-6">
        {header}
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (isError || !data || !draft || !rotation) {
    return (
      <div className="space-y-6">
        {header}
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription className="flex items-center justify-between gap-3">
            Couldn't load the bench sheet.
            <Button variant="outline" size="sm" onClick={() => void refetch()}>Retry</Button>
          </AlertDescription>
        </Alert>
      </div>
    );
  }
  if (data.players.length === 0) {
    return (
      <div className="space-y-6">
        {header}
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">
            No players yet. <Link href="/players" className="font-semibold text-primary underline">Add your roster</Link> first.
          </CardContent>
        </Card>
      </div>
    );
  }

  const readOnly = !canEdit;
  const setTags = (id: number, change: Partial<Tags>) =>
    update((d) => ({ ...d, tags: { ...d.tags, [id]: { ...d.tags[id], ...change } } }));
  const setSetting = (key: keyof BasketballSettings, value: number) =>
    update((d) => ({ ...d, settings: { ...d.settings, [key]: value } }));
  const setGameDay = (change: Partial<GameDay>) => update((d) => ({ ...d, gameDay: { ...d.gameDay, ...change } }));
  // Five on the floor: changing one group's spots gives the rest to the other.
  const setSpots = (key: "guardSpots" | "frontSpots", n: number) => {
    if (!Number.isFinite(n)) return setSetting(key, n);
    const spots = Math.max(0, Math.min(ON_COURT, Math.round(n)));
    const other = key === "guardSpots" ? "frontSpots" : "guardSpots";
    update((d) => ({ ...d, settings: { ...d.settings, [key]: spots, [other]: ON_COURT - spots } }));
  };
  const absent = new Set(draft.gameDay.absentIds);
  const shiftsPerHalf = draft.settings.shiftMinutes > 0 ? Math.ceil(draft.settings.halfMinutes / draft.settings.shiftMinutes - 1e-9) : 0;
  const hasFlex = draft.settings.flexShifts > 0;

  return (
    <div className="space-y-6">
      {header}

      {readOnly && !permissionLoading && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>View only: you can print this sheet, but not change it.</AlertDescription>
        </Alert>
      )}
      {!data.saved && canEdit && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            Roles below are a first guess from each player's roster positions (only PG/SG → Guard; C → Big). Check them, then Save.
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
            <CardTitle className="flex items-center gap-2"><Users className="h-5 w-5" /> Roles</CardTitle>
            <Link href="/players" className="text-sm font-semibold text-primary hover:underline">Edit roster</Link>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {data.players.map((p) => {
                const saved = draft.tags[p.id] ?? p;
                // Shown in this team's position groups (roles saved under another layout carry over).
                const t = { ...saved, role: roleIn(layout, saved) };
                const group = groups.find((g) => g.key === t.role) ?? groups[0];
                const tagsGuardSpot = group.spots.includes(1) && group.spots.includes(2) && groups.length > 1;
                return (
                  <li key={p.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="min-w-0 flex-1 basis-32 truncate font-medium">
                      {p.number != null && <span className="mr-1.5 text-muted-foreground">#{p.number}</span>}
                      {p.name}
                    </span>
                    <select
                      value={t.role}
                      onChange={(e) => setTags(p.id, { role: e.target.value })}
                      disabled={readOnly}
                      aria-label={`${p.name} role`}
                      className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                    >
                      {groups.map((g) => (
                        <option key={g.key} value={g.key}>{g.one} ({g.spots.join("/")})</option>
                      ))}
                    </select>
                    {tagsGuardSpot ? (
                      <select
                        value={t.position ?? ""}
                        onChange={(e) => setTags(p.id, { position: e.target.value === "1" || e.target.value === "2" ? e.target.value : null })}
                        disabled={readOnly}
                        aria-label={`${p.name} guard spot`}
                        className="h-9 w-28 rounded-md border border-input bg-background px-2 text-sm"
                      >
                        <option value="">Either</option>
                        <option value="1">Plays the 1</option>
                        <option value="2">Plays the 2</option>
                      </select>
                    ) : (
                      <label className="flex h-9 w-28 items-center gap-2 rounded-md border border-input px-2 text-sm">
                        <input type="checkbox" checked={t.big} onChange={(e) => setTags(p.id, { big: e.target.checked })} disabled={readOnly} className="h-4 w-4" />
                        Big
                      </label>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-xs text-muted-foreground">
              {GROUP_LAYOUTS[layout].description} Players only sub with their own group. Change the groups in{" "}
              <Link href="/settings#lineup" className="underline">Settings → Rotation</Link>.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Game settings</CardTitle></CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3">
              <NumberField label={draft.settings.periods === 4 ? "Quarter length (min)" : "Half length (min)"} value={draft.settings.halfMinutes} step={1} min={1} onChange={(n) => setSetting("halfMinutes", n)} disabled={readOnly} hint="Running clock · halves or quarters: Settings → Rotation" />
              <NumberField label="Shift length (min)" value={draft.settings.shiftMinutes} step={0.5} min={0.5} onChange={(n) => setSetting("shiftMinutes", n)} disabled={readOnly} hint={shiftsPerHalf ? `${shiftsPerHalf} shifts a ${draft.settings.periods === 4 ? "quarter" : "half"}` : undefined} />
              {layout === "guards-front" && (
                <>
                  <NumberField label="Guard spots" value={draft.settings.guardSpots} step={1} min={0} max={ON_COURT} onChange={(n) => setSpots("guardSpots", n)} disabled={readOnly} />
                  <NumberField label="Front spots" value={draft.settings.frontSpots} step={1} min={0} max={ON_COURT} onChange={(n) => setSpots("frontSpots", n)} disabled={readOnly} hint={spotsWrong ? undefined : "5 on court in all"} />
                </>
              )}
              {spotsWrong && (
                <p role="alert" className="col-span-2 text-sm font-semibold text-destructive">
                  Guard and front spots have to add up to 5 (now {(draft.settings.guardSpots || 0) + (draft.settings.frontSpots || 0)}).
                </p>
              )}
              <NumberField label="Flex shifts" value={draft.settings.flexShifts} step={1} min={0} onChange={(n) => setSetting("flexShifts", n)} disabled={readOnly} hint="Coach's pick at the end of the game" />
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle>Who's here?</CardTitle>
          <Button
            variant="outline"
            className={readOnly ? "hidden" : undefined}
            onClick={() => {
              const order = reshuffleStartingOrder(players, { ...draft.settings, groupLayout: layout }, absentIds);
              setGameDay({ order: order.map(Number) });
            }}
          >
            <Shuffle className="mr-2 h-4 w-4" /> Reshuffle starting order
          </Button>
        </CardHeader>
        <CardContent>
          <div className="mb-5 flex flex-wrap gap-2">
            {data.players.map((p) => {
              const here = !absent.has(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  role="switch"
                  aria-checked={here}
                  disabled={readOnly}
                  onClick={() => setGameDay({ absentIds: here ? [...draft.gameDay.absentIds, p.id] : draft.gameDay.absentIds.filter((id) => id !== p.id) })}
                  className={`min-h-10 rounded-full border-2 px-4 text-sm font-semibold transition-colors ${here ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground line-through"}`}
                >
                  {p.name}
                </button>
              );
            })}
          </div>
          <div className={`grid gap-4 ${queues.length >= 3 ? "sm:grid-cols-3" : queues.length === 2 ? "sm:grid-cols-2" : ""}`}>
            {queues.map((q, i) => (
              <QueueList
                key={q.group.key}
                title={`${q.group.label} — starting order`}
                players={q.players}
                disabled={readOnly}
                onReorder={(ids) => setGameDay({ order: reorderGroup(queues, i, ids.map(String), draft.gameDay.order.map(String)).map(Number) })}
              />
            ))}
          </div>
          <div className="mt-3">
            <SeasonPriorityButton
              ready={priority.ready && !readOnly}
              onClick={() => {
                const next = priority.prioritize();
                if (next) setGameDay({ order: next.map(Number) });
              }}
            />
            <SeasonPriorityNotes notes={priority.notes} />
            {prioritySettings && (
              <div className="mt-2">
                <FixOrderForRules
                  input={{ players, settings: prioritySettings, order: benchOrder, absentIds, pairing }}
                  onOrder={(next) => setGameDay({ order: next.map(Number) })}
                  disabled={readOnly}
                />
              </div>
            )}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            In each group, the first {groups.map((g) => `${g.spots.length} ${g.spots.length === 1 ? g.one.toLowerCase() : g.label.toLowerCase()}`).join(", ")} start. Each shift, whoever has been on longest comes out and whoever has sat longest in the same group goes in, straight through halftime.
          </p>
        </CardContent>
      </Card>

      <LimitWarning rules={data?.rules} result={rotation} input={{ players: sheetPlayers, settings: { ...draft.settings, groupLayout: layout, subSize: data?.defaultSubSize ?? 2 }, order: draft.gameDay.order.map(String), absentIds, pairing }} />
      {rotation.halves.length > 0 ? (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
            <CardTitle>Bench sheet</CardTitle>
            <Button onClick={() => window.print()}>
              <Printer className="mr-2 h-4 w-4" /> Print
            </Button>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <div className="sm:min-w-[640px]">
                <BenchSheetTable teamName={teamName} result={rotation} hasFlex={hasFlex} />
              </div>
            </div>
            {createPortal(
              <div id="game-sheet-print">
                <GameSheetPrint
                  title={`${teamName || "Our team"} Bench Sheet`}
                  result={rotation}
                  players={withLayoutRoles(sheetPlayers, { groupLayout: layout })}
                  spotsByShift={spotsByShift(rotation, withLayoutRoles(sheetPlayers, { groupLayout: layout }))}
                  halfMinutes={draft.settings.halfMinutes}
                  shiftMinutes={draft.settings.shiftMinutes}
                  absentNames={sheetPlayers.filter((p) => absent.has(Number(p.id))).map((p) => p.name)}
                />
              </div>,
              document.body,
            )}
          </CardContent>
        </Card>
      ) : (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            <ul>{rotation.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          </AlertDescription>
        </Alert>
      )}

      {/* Save stays in reach however far down the page the change was (above the phone tab bar). */}
      {dirty && canEdit && (
        <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 flex items-center justify-between gap-3 rounded-lg border-2 border-primary bg-background px-4 py-2 shadow-lg md:bottom-4">
          <span className="text-sm font-semibold">{spotsWrong ? "Guard and front spots have to add up to 5" : "Unsaved changes"}</span>
          <Button className="h-11 px-6" onClick={() => save.mutate(draft)} disabled={spotsWrong || save.isPending}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save changes
          </Button>
        </div>
      )}
    </div>
  );
}
