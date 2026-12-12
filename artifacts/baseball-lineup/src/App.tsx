import { useEffect, useRef, lazy, Suspense } from "react";
import { Switch, Route, Router as WouterRouter, useLocation, Redirect } from "wouter";
import {
  QueryClient,
  MutationCache,
  onlineManager,
  useQueryClient,
  type MutationOptions,
  type MutationState,
} from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import {
  queryPersister,
  PERSIST_BUSTER,
  PERSIST_MAX_AGE,
  purgePersistedQueryCache,
} from "@/lib/query-persister";
import { wipeQueryCache, wipeSavedDataKeepQueue } from "@/lib/query-wipe";
import { OfflineFallbackContext, useIsOffline } from "@/lib/offline-session";
import { clearDeviceTeamData, deviceOwner, dropWaitingDeviceSaves, forgetSignedIn, hasWaitingDeviceSaves, rememberSignedIn } from "@/lib/session-memory";
import { saveRefusedMessage } from "@/lib/save-refused";
import { planSessionChange } from "@/lib/session-change";
import { markSessionSettled } from "@/lib/session-gate";
import { GatedQueryClient } from "@/lib/gated-query-client";
import { shouldKeepSave } from "@/lib/interrupted-saves";
import { blockedMessage, createTeamCheck, forgetQueueTeam, heldFor, heldMessage, lostTheTeam, noteActiveTeam, readQueueTeam, SAVE_BLOCKED_EVENT, SAVES_HELD_EVENT, type QueueTeam } from "@/lib/queue-team";
import { setTeamGate } from "@/lib/session-gate";
import { teamContextQueryKey, type TeamContext } from "@/hooks/use-team-context";
import { useToast } from "@/hooks/use-toast";
import { resumeWaitingSaves } from "@/lib/resume-waiting-saves";
import { bumpOfflineQueueCount } from "@/lib/offline-queue";
import { registerMutationDefaults } from "@/lib/mutation-defaults";
import { resetToDefaultTeam } from "@/hooks/use-team-context";
import { AuthProvider, Show, useAuth } from "@/lib/auth";
import { ForgotPasswordForm, SetPasswordForm, SignInForm, SignUpForm } from "@/components/auth-forms";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ConfirmProvider } from "@/lib/confirm";
import { Layout } from "@/components/layout";
import { ErrorBoundary } from "@/components/error-boundary";
import { OnlineResumer } from "@/components/online-resumer";
import { OfflinePrefetcher } from "@/components/offline-prefetcher";
import { ConflictListener } from "@/components/conflict-listener";
import { PushNavigationListener } from "@/components/push-navigation-listener";
import { TeamThemeApplier } from "@/components/team-theme-applier";
import { useTeamSettings } from "@/hooks/use-team-settings";
import { stillInSetup } from "@/lib/invite-notice";

// Route components are code-split via React.lazy so the initial JS
// bundle only contains the app shell + whatever route the user
// landed on. Big wins for Lighthouse / first-load metrics:
//   - Recharts (Stats, Season Stats, Player Detail) is a chunky
//     dep that previously shipped with every page.
//   - dnd-kit, the lineup canvas, and the AI assistant only get
//     downloaded when the coach actually opens a game.
//   - The signed-out marketing landing now boots without pulling
//     down any of the authed-app pages.
// Layout, ErrorBoundary, and the auth surface stay eagerly imported
// because the shell renders them on every navigation.
const Dashboard = lazy(() => import("@/pages/dashboard"));
const Ask = lazy(() => import("@/pages/ask"));
const Players = lazy(() => import("@/pages/players"));
const PlayerDetail = lazy(() => import("@/pages/player-detail"));
const Games = lazy(() => import("@/pages/games"));
const NewGame = lazy(() => import("@/pages/new-game"));
const GameDetail = lazy(() => import("@/pages/game-page"));
const Tournaments = lazy(() => import("@/pages/tournaments"));
const TournamentDetail = lazy(() => import("@/pages/tournament-detail"));
const Practices = lazy(() => import("@/pages/practices"));
const PracticeDetail = lazy(() => import("@/pages/practice-detail"));
const FieldDisplay = lazy(() => import("@/pages/game-display"));
const Scorekeeper = lazy(() => import("@/pages/scorekeeper"));
const Stats = lazy(() => import("@/pages/stats"));
const SeasonStats = lazy(() => import("@/pages/season-stats"));
const ArmWatch = lazy(() => import("@/pages/arm-watch"));
const BenchSheet = lazy(() => import("@/pages/bench-sheet"));
const Plays = lazy(() => import("@/pages/plays"));
const Settings = lazy(() => import("@/pages/settings"));
const Teams = lazy(() => import("@/pages/teams"));
const Help = lazy(() => import("@/pages/help"));
// /depth-chart now mounts the combined Roster+Depth Chart page (it
// detects the path and opens to the Depth Chart tab). Keeps old
// bookmarks + the nav link working without a separate component.
const DepthChart = lazy(() => import("@/pages/players"));
const Admin = lazy(() => import("@/pages/admin"));
const AdminTeamDetail = lazy(() => import("@/pages/admin-team-detail"));
const Join = lazy(() => import("@/pages/join"));
const Landing = lazy(() => import("@/pages/landing"));
const Watch = lazy(() => import("@/pages/watch"));
const Onboarding = lazy(() => import("@/pages/onboarding"));
const NotFound = lazy(() => import("@/pages/not-found"));

// Tiny fallback shown while a route chunk is fetching. Deliberately
// minimal — a full skeleton would itself bloat the initial bundle
// and most route chunks are <50 KB gzipped so this rarely lingers.
function RouteFallback() {
  return (
    <div
      role="status"
      aria-label="Loading"
      className="flex min-h-[40vh] items-center justify-center"
    >
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-primary" />
    </div>
  );
}

// gcTime must exceed the persister's max-age, otherwise React Query
// would garbage-collect entries the persister later tries to rehydrate.
//
// staleTime: 30 s default. With React Query's default of 0 every page
// mount triggered a background refetch and showed a loading spinner
// even when the data was already in the cache from 5 seconds ago —
// navigating between Dashboard / Schedule / Roster / Stats felt
// laggy on every tap. With a 30 s freshness window, intra-app
// navigation paints from cache instantly (no spinner, no flicker)
// and only revalidates after the user has been somewhere else for
// half a minute. Mutations still invalidate explicitly via
// `qc.invalidateQueries`, so this does NOT make writes look stale —
// it only kills the flash on read-only navigation.
//
// Long-lived background data (team context, admin lookups, per-player
// game logs) sets its own staleTime locally and overrides this default.
/**
 * MutationCache that prefers the mutationFn registered via
 * `setMutationDefaults` (see lib/mutation-defaults.ts) over the one the
 * generated Orval hooks bake in.
 *
 * Why: the generated hooks ALWAYS supply their own `mutationFn`, and
 * React Query's option merge lets hook options win over defaults — so
 * the sync-aware default fn (the one that turns `vars._sync` into
 * `Idempotency-Key` / `If-Match` headers) would only ever run for
 * REPLAYED paused mutations, never for live saves. That silently
 * downgraded every live edit to last-writer-wins. Overriding `build`
 * makes live and replayed mutations take the identical code path.
 */
class SyncAwareMutationCache extends MutationCache {
  override build<TData, TError, TVariables, TContext>(
    client: QueryClient,
    options: MutationOptions<TData, TError, TVariables, TContext>,
    state?: MutationState<TData, TError, TVariables, TContext>,
  ) {
    const mutation = super.build(
      client,
      swapInSyncAwareFn(client, options),
      state,
    );
    // NOTE: this monkey-patch relies on React Query internals
    // (MutationObserver pushes options onto a pending mutation via
    // `mutation.setOptions`) — revalidate on any @tanstack/* upgrade.
    // `useMutation` calls `observer.setOptions()` on EVERY render, and
    // while the mutation is pending the observer pushes those options
    // (with the generated hook's own mutationFn) back onto the mutation —
    // clobbering the swap above before the fetch even fires. Intercept
    // setOptions so the sync-aware fn survives re-renders.
    const originalSetOptions = mutation.setOptions.bind(mutation);
    mutation.setOptions = (opts) =>
      originalSetOptions(
        swapInSyncAwareFn(
          client,
          opts as MutationOptions<TData, TError, TVariables, TContext>,
        ),
      );
    return mutation;
  }
}

function swapInSyncAwareFn<TData, TError, TVariables, TContext>(
  client: QueryClient,
  options: MutationOptions<TData, TError, TVariables, TContext>,
): MutationOptions<TData, TError, TVariables, TContext> {
  if (!options.mutationKey) return options;
  const defaultFn = client.getMutationDefaults(options.mutationKey).mutationFn;
  return defaultFn
    ? { ...options, mutationFn: defaultFn as typeof options.mutationFn }
    : options;
}

// React Query assumes there's a connection until the browser says otherwise, so an app OPENED with no
// signal would fire each save at once and fail it, instead of holding it until the connection is back
// the way it does when the signal drops mid-session. Tell it how things stand at the start.
if (typeof navigator !== "undefined" && navigator.onLine === false) onlineManager.setOnline(false);

/** True when a save is waiting on this device: in the query client, or in one of the per-game queues. */
function hasWaitingSaves(qc: QueryClient): boolean {
  return hasWaitingDeviceSaves() || qc.getMutationCache().getAll().some((m) => m.state.isPaused);
}

/** Settles once the saved data and waiting saves have been read back from the device at start-up. */
let markCacheRestored: () => void = () => {};
const cacheRestored = new Promise<void>((resolve) => {
  markCacheRestored = resolve;
  // Never hold a sign-in hostage to a slow or broken device store.
  setTimeout(resolve, 8000);
});

const queryClient = new GatedQueryClient({
  mutationCache: new SyncAwareMutationCache({
    // Saves made on one team are waiting and another team is active: a new save that would have to wait too
    // is refused here, before it is queued, or it would go out with the others to the wrong team
    // (lib/queue-team.ts). With a connection it goes straight to the active team, so it is let through.
    onMutate: () => {
      if (onlineManager.isOnline()) return;
      const active = queryClient.getQueryData<TeamContext>(teamContextQueryKey)?.activeOwnerUserId;
      const held = heldFor(active, hasWaitingSaves(queryClient));
      if (!held) return;
      window.dispatchEvent(new CustomEvent<QueueTeam>(SAVE_BLOCKED_EVENT, { detail: held }));
      throw new Error(blockedMessage(held));
    },
  }),
  defaultOptions: {
    queries: {
      gcTime: PERSIST_MAX_AGE,
      staleTime: 30_000,
    },
  },
});

// Wire up `mutationFn` defaults for the offline-allowlisted mutations
// BEFORE PersistQueryClientProvider rehydrates, so any paused mutations
// restored from IndexedDB find a callable function and `resumePausedMutations`
// (fired by OnlineResumer on boot/reconnect) can actually replay them.
// See `lib/mutation-defaults.ts` for the allowlist + rationale.
registerMutationDefaults(queryClient);

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

function SignInPage() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4 py-8">
      <SignInForm />
    </div>
  );
}

function SignUpPage() {
  const valueProps = [
    "Fair lineups and rotations in seconds",
    "Playing time, starts, and fairness tracked all season",
    "Game-day field and court displays that work offline",
    "Schedule, roster, and practices in one place",
  ];
  return (
    <div className="grid min-h-[100dvh] bg-background lg:grid-cols-2">
      {/* Left: brand / value */}
      <div className="relative hidden flex-col justify-between overflow-hidden bg-[hsl(220,85%,16%)] p-10 text-white lg:flex">
        {/* Decorative gradient blobs */}
        <div
          className="pointer-events-none absolute -left-24 -top-24 h-96 w-96 rounded-full opacity-30 blur-3xl"
          style={{ background: "radial-gradient(circle, hsl(42,95%,55%), transparent)" }}
        />
        <div
          className="pointer-events-none absolute -bottom-32 -right-24 h-[28rem] w-[28rem] rounded-full opacity-20 blur-3xl"
          style={{ background: "radial-gradient(circle, hsl(220,85%,55%), transparent)" }}
        />
        {/* Logo + brand */}
        <a
          href={basePath || "/"}
          className="relative z-10 inline-flex items-center gap-3"
          data-testid="link-signup-logo"
        >
          <img
            src={`${basePath}/logo.svg`}
            alt="Lineup Lab"
            className="h-10 w-10"
          />
          <span className="font-display text-2xl font-bold tracking-tight">
            Lineup Lab
          </span>
        </a>
        {/* Headline + bullets */}
        <div className="relative z-10 max-w-md space-y-8">
          <h2 className="font-display text-4xl font-bold leading-tight tracking-tight">
            Better lineups.
            <br />
            <span className="text-[hsl(42,95%,65%)]">Less paper-shuffling.</span>
          </h2>
          <ul className="space-y-3 text-base text-white/80">
            {valueProps.map((vp) => (
              <li key={vp} className="flex items-start gap-3">
                <span className="mt-1.5 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[hsl(42,95%,55%)]" />
                <span>{vp}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative z-10 text-sm text-white/60">
          The team binder for youth baseball, softball, and basketball coaches.
        </p>
      </div>

      {/* Right: sign-up form */}
      <div className="flex flex-col items-center justify-center px-4 py-10 sm:px-8">
        {/* Mobile-only logo */}
        <a
          href={basePath || "/"}
          className="mb-6 inline-flex items-center gap-2 lg:hidden"
          data-testid="link-signup-logo-mobile"
        >
          <img
            src={`${basePath}/logo.svg`}
            alt="Lineup Lab"
            className="h-8 w-8"
          />
          <span className="font-display text-lg font-bold tracking-tight">
            Lineup Lab
          </span>
        </a>
        <SignUpForm />
        <p className="mt-6 text-center text-xs text-muted-foreground">
          By creating an account you agree to our terms.
        </p>
      </div>
    </div>
  );
}

function ForgotPasswordPage() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4 py-8">
      <ForgotPasswordForm />
    </div>
  );
}

function SetPasswordPage() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4 py-8">
      <SetPasswordForm />
    </div>
  );
}

function AuthQueryClientCacheInvalidator() {
  const { isLoaded, userId, isVerified, signedOutBy, email, displayName } = useAuth();
  const qc = useQueryClient();
  // What the last run saw: undefined until the first answer after the app opens.
  const seen = useRef<{ userId: string | null; verified: boolean; unknown: boolean } | undefined>(undefined);
  // One change is dealt with at a time, in order.
  const queue = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (!isLoaded) return;
    const before = seen.current;
    const now = { userId, verified: isVerified, unknown: userId === null && signedOutBy === "nobody" };
    seen.current = now;
    const user = userId !== null ? { userId, email, displayName } : null;

    queue.current = queue.current.then(async () => {
      // The saved data and waiting saves must be back from the device first: a wipe that ran before
      // they were read back would be undone by them, and we couldn't see whether saves are waiting.
      await cacheRestored;
      const plan = planSessionChange({
        prev: before?.userId,
        prevUnknown: before?.unknown,
        prevVerified: before?.verified,
        next: now.userId,
        nextVerified: now.verified,
        owner: deviceOwner(),
        explicitSignOut: signedOutBy === "user",
        hasQueue: hasWaitingSaves(qc),
      });
      // See lib/session-change.ts for the rules. Order matters: the last coach's waiting saves are
      // dropped BEFORE the new coach is noted as the owner, which is what lets anything go out.
      if (plan.forgetHint) forgetSignedIn();
      if (plan.wipe === "all") qc.getMutationCache().clear();
      if (plan.dropDeviceData) clearDeviceTeamData();
      if (plan.wipe === "all" || plan.dropDeviceData) bumpOfflineQueueCount();
      if (plan.remember && user) rememberSignedIn(user);

      if (plan.resetTeam) {
        // A real sign-in: land on the coach's default team (or their personal team if none is set)
        // BEFORE the wipe, so the first refetch already reflects the right team. Best-effort.
        await resetToDefaultTeam().catch(() => {});
      }
      if (plan.wipe === "all") {
        if (now.userId !== null) {
          // Someone is signed in, so a page is on screen and asking for its data. Not qc.clear(): it drops
          // what the page is watching without telling it, which left the invite page waiting for ever after
          // sign-up, and would leave the LAST coach's team on screen for the next one. This empties what's
          // watched and fetches it again as the new coach.
          void wipeQueryCache(qc);
        } else {
          qc.clear();
        }
        // Also wipe the IndexedDB copy directly: the persister writes on a 1s delay, so one scheduled
        // before the user changed could land after the clear and leak data into the next sign-in
        // on a shared iPad. See purgePersistedQueryCache().
        void purgePersistedQueryCache();
      } else if (plan.wipe === "data") {
        // The saved data goes; saves still waiting stay (and stay in the IndexedDB copy, which the
        // persister rewrites without the data).
        void wipeSavedDataKeepQueue(qc);
      }
      markSessionSettled(now.userId);
      if (plan.replay) void resumeWaitingSaves(qc);
    });
  }, [isLoaded, userId, isVerified, signedOutBy, email, displayName, qc]);

  return null;
}

/**
 * Keeps waiting saves on the team they were made on (lib/queue-team.ts).
 * Notes the team this device is working on, and before anything waiting is
 * sent, asks the server which team is active now. If it's a different one,
 * nothing goes out and the coach is told to switch back.
 */
function QueueTeamGuard() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { isVerified } = useAuth();
  const recheck = useRef<(() => void) | null>(null);

  useEffect(() => {
    const check = createTeamCheck({
      askActiveTeam: async () => {
        try {
          const r = await fetch(`${basePath}/api/team/context`, { credentials: "same-origin", cache: "no-store" });
          if (!r.ok) return null;
          const ctx = (await r.json()) as Partial<TeamContext> | null;
          return typeof ctx?.activeOwnerUserId === "string" ? ctx.activeOwnerUserId : null;
        } catch {
          return null;
        }
      },
      hasWaiting: () => hasWaitingSaves(qc),
      onHeld: (team) => window.dispatchEvent(new CustomEvent<QueueTeam>(SAVES_HELD_EVENT, { detail: team })),
    });
    setTeamGate(() => check.allows());
    const doubt = () => check.reset();
    recheck.current = doubt;
    window.addEventListener("offline", doubt);
    window.addEventListener("online", doubt);

    let lastToldAt = 0;
    const told = async (e: Event) => {
      if (Date.now() - lastToldAt < 30_000) return;
      lastToldAt = Date.now();
      // First learn whether the coach still has that team: if not, the saves are dropped (see below) and
      // "switch back" would be the wrong thing to say.
      await qc.refetchQueries({ queryKey: teamContextQueryKey }).catch(() => {});
      await new Promise((r) => setTimeout(r, 50));
      if (!hasWaitingSaves(qc)) return;
      toast({ title: "Changes waiting", description: heldMessage((e as CustomEvent<QueueTeam>).detail), duration: 20000 });
      // Show what the server has for the team that IS active, so the screen and the message agree.
      void qc.invalidateQueries();
    };
    window.addEventListener(SAVES_HELD_EVENT, told);
    let lastBlockedAt = 0;
    const blocked = (e: Event) => {
      if (Date.now() - lastBlockedAt < 3_000) return;
      lastBlockedAt = Date.now();
      const team = (e as CustomEvent<QueueTeam>).detail;
      // A moment later: the page's own "couldn't save" message comes first and only one message shows at a
      // time. This one says why, so it is the one that should stay.
      setTimeout(() => toast({ variant: "destructive", title: "Not saved", description: blockedMessage(team), duration: 20000 }), 250);
    };
    window.addEventListener(SAVE_BLOCKED_EVENT, blocked);

    // Note the active team whenever the app learns it; when it becomes the team the waiting saves
    // were made on (the coach switched back), send them.
    const see = (fromServer = false) => {
      const ctx = qc.getQueryData<TeamContext>(teamContextQueryKey);
      if (!ctx?.activeOwnerUserId) return;
      const all = [ctx.ownedTeam, ...(ctx.ownedTeams ?? []), ...(ctx.archivedTeams ?? []), ...(ctx.memberOf ?? [])];
      const teamName = all.find((t) => t?.ownerUserId === ctx.activeOwnerUserId)?.teamName ?? null;
      let waiting = hasWaitingSaves(qc);
      // The coach no longer has the team the waiting saves were made on (removed while they waited): they can
      // never be sent, and "switch back" can't be done. Drop them and say so. Only on the server's own answer,
      // never on the copy of the team list kept on the device.
      const noted = readQueueTeam();
      if (fromServer && waiting && Array.isArray(ctx.memberOf) && lostTheTeam(noted, ctx.activeOwnerUserId, all.flatMap((t) => (t?.ownerUserId ? [t.ownerUserId] : [])), !!ctx.currentUser?.isMasterAdmin)) {
        const cache = qc.getMutationCache();
        for (const m of cache.getAll()) if (m.state.isPaused) cache.remove(m);
        dropWaitingDeviceSaves();
        forgetQueueTeam();
        bumpOfflineQueueCount();
        waiting = hasWaitingSaves(qc);
        toast({ variant: "destructive", title: "Changes not saved", description: saveRefusedMessage(noted?.teamName), duration: 20000 });
        void qc.invalidateQueries();
      }
      const same = noteActiveTeam({ ownerUserId: ctx.activeOwnerUserId, teamName }, waiting);
      if (waiting && same && lastSeen !== ctx.activeOwnerUserId && navigator.onLine !== false) {
        check.reset();
        void resumeWaitingSaves(qc);
      }
      lastSeen = ctx.activeOwnerUserId;
    };
    let lastSeen: string | null = null;
    see();
    const unsubscribe = qc.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && event.action.type === "success" && event.query.queryKey[0] === teamContextQueryKey[0] && event.query.queryKey[1] === teamContextQueryKey[1]) see(true);
    });
    return () => {
      setTeamGate(null);
      recheck.current = null;
      window.removeEventListener("offline", doubt);
      window.removeEventListener("online", doubt);
      window.removeEventListener(SAVES_HELD_EVENT, told);
      window.removeEventListener(SAVE_BLOCKED_EVENT, blocked);
      unsubscribe();
    };
  }, [qc, toast]);

  // The sign-in was in doubt and is confirmed again: the active team may have moved meanwhile.
  useEffect(() => {
    recheck.current?.();
  }, [isVerified]);

  return null;
}

/**
 * After a user finishes the sign-in flow that started from a /join/:token
 * link, they land on "/" because that's where sign-in always lands.
 * We stashed the token in sessionStorage before redirecting
 * to /sign-in — read it here and bounce them back to the join page so
 * they can finish accepting the invite.
 */
const PENDING_INVITE_KEY = "lineupLab.pendingInviteToken";
const RETURN_URL_KEY = "lineupLab.returnUrl";

function PendingInviteRedirect() {
  const [, setLocation] = useLocation();
  useEffect(() => {
    let token: string | null = null;
    let returnUrl: string | null = null;
    try {
      token = sessionStorage.getItem(PENDING_INVITE_KEY);
      returnUrl = sessionStorage.getItem(RETURN_URL_KEY);
    } catch {
      // sessionStorage unavailable — nothing to do.
    }
    // Invite token wins over generic return URL — the user explicitly clicked
    // a join link and that flow needs to complete before anything else.
    if (token) {
      try {
        sessionStorage.removeItem(PENDING_INVITE_KEY);
        sessionStorage.removeItem(RETURN_URL_KEY);
      } catch {
        // ignore
      }
      setLocation(`/join/${token}`);
      return;
    }
    if (returnUrl) {
      try {
        sessionStorage.removeItem(RETURN_URL_KEY);
      } catch {
        // ignore
      }
      setLocation(returnUrl);
    }
  }, [setLocation]);
  return null;
}

/**
 * Wraps `<Redirect to="/sign-in" />` for signed-out users so we remember the
 * URL they were trying to reach. Critical for the dugout / fence-iPad flow:
 * if the iPad's session expires mid-game, signing back in must drop the
 * coach right back on `/games/:id/display`, not on the home dashboard.
 */
function StashAndRedirectToSignIn() {
  const [location] = useLocation();
  useEffect(() => {
    // Don't stash auth-flow paths or the bare home route — only meaningful
    // destinations like /games/123/display, /games/123, etc.
    const skip =
      location === "/" ||
      location.startsWith("/sign-in") ||
      location.startsWith("/sign-up") ||
      location.startsWith("/join/");
    if (skip) return;
    try {
      sessionStorage.setItem(RETURN_URL_KEY, location);
    } catch {
      // ignore
    }
  }, [location]);
  return <Redirect to="/sign-in" />;
}

/** Batting, pitching and arm care pages: an old link on a basketball team opens its own stats. */
function BaseballStatsPage({ children }: { children: React.ReactNode }) {
  const { sport } = useTeamSettings();
  return sport === "basketball" ? <Redirect to="/stats" replace /> : <>{children}</>;
}

/**
 * Auto-redirect new signups into the /welcome wizard. We avoid the
 * "every coach with null onboardingCompletedAt" trap (which dragged
 * pre-wizard legacy teams back through "name your team" they'd
 * already set) by also requiring the team_settings row to have been
 * created on or after WIZARD_REENABLE_AT — i.e. only teams that
 * signed up after this guard shipped.
 *
 * Anyone created before the cutoff is left alone forever; they can
 * still visit /welcome manually if they want a guided setup pass.
 * Editing identity / colors / roster is always available from
 * Settings and the relevant pages.
 */

function OnboardingGate({ children }: { children: React.ReactNode }) {
  const settings = useTeamSettings();
  const [location] = useLocation();

  // While the settings query is rehydrating we don't know yet — render
  // children rather than blank to avoid a layout flash for everyone.
  // For a brand-new signup the dashboard will briefly show empty state
  // before the redirect lands; that's an acceptable trade-off vs. a
  // global loading gate.
  if (settings.isLoading || settings.isError) return <>{children}</>;

  const isNewSignup = stillInSetup(settings);

  // Don't redirect off /welcome itself, the join flow, or the
  // standalone field-display page (which is meant to be opened
  // directly on an iPad).
  const onWelcome = location === "/welcome";
  const onFieldDisplay = /^\/games\/[^/]+\/display$/.test(location);
  const onJoin = location.startsWith("/join/");

  if (isNewSignup && !onWelcome && !onFieldDisplay && !onJoin) {
    return <Redirect to="/welcome" />;
  }
  return <>{children}</>;
}

/**
 * Every in-app page. Shared by the signed-in tree and the offline
 * read-only fallback so both render exactly the same routes.
 */
function AppRoutes() {
  // We key the per-route ErrorBoundary on `location` so a render error
  // on one page (e.g. /stats) doesn't leave the fallback UI sticky when
  // the user navigates somewhere else — the new pathname rebuilds the
  // boundary, which clears its internal `error` state.
  const [location] = useLocation();
  return (
        <Switch>
          {/*
           * Dugout / fence-iPad display renders OUTSIDE the app shell so the
           * full screen is usable for at-a-distance reading. Still requires
           * sign-in (it's wrapped by the surrounding Show).
           */}
          <Route path="/games/:id/display" component={FieldDisplay} />
          {/* Pitch-by-pitch scorekeeping — the book-keeper's screen, deliberately
              separate from the fence display. */}
          <Route path="/games/:id/score" component={Scorekeeper} />
          {/* Onboarding wizard renders WITHOUT the app shell (its own
              focused layout) until the head coach completes setup. */}
          <Route path="/welcome" component={Onboarding} />
          <Route>
            <Layout>
              {/* Per-route error boundary so a render-time crash on one
                  page (e.g. /stats hitting an undefined field in API
                  data) doesn't blank the whole app shell. The user gets
                  a "try again / reload" UI instead of a white screen. */}
              <ErrorBoundary key={location}>
              <Switch>
                <Route path="/" component={Dashboard} />
                <Route path="/ask" component={Ask} />
                <Route path="/players" component={Players} />
                <Route path="/players/:id" component={PlayerDetail} />
                <Route path="/games/new" component={NewGame} />
                <Route path="/games/:id" component={GameDetail} />
                <Route path="/games" component={Games} />
                <Route path="/tournaments/:id" component={TournamentDetail} />
                <Route path="/tournaments" component={Tournaments} />
                <Route path="/practices/:id" component={PracticeDetail} />
                <Route path="/practices" component={Practices} />
                <Route path="/stats" component={Stats} />
                <Route path="/season-stats">
                  <BaseballStatsPage><SeasonStats /></BaseballStatsPage>
                </Route>
                <Route path="/arm-watch">
                  <BaseballStatsPage><ArmWatch /></BaseballStatsPage>
                </Route>
                <Route path="/bench-sheet" component={BenchSheet} />
                <Route path="/plays" component={Plays} />
                {/* Constraints lives inside Settings now — keep the old URL alive for bookmarks. */}
                <Route path="/constraints">
                  <Redirect to="/settings#constraints" />
                </Route>
                <Route path="/depth-chart" component={DepthChart} />
                <Route path="/settings" component={Settings} />
                <Route path="/teams" component={Teams} />
                <Route path="/help" component={Help} />
                {/* Master-admin only — server-side `requireMasterAdmin`
                    middleware 403s the underlying APIs for non-admins,
                    and the page itself shows an "access denied" panel.
                    The nav item that links here is also gated. */}
                <Route path="/admin/teams/:ownerUserId" component={AdminTeamDetail} />
                <Route path="/admin" component={Admin} />
                <Route component={NotFound} />
              </Switch>
              </ErrorBoundary>
            </Layout>
          </Route>
        </Switch>
  );
}

/**
 * Signed-out tree. Normally: marketing landing or a redirect to sign-in.
 *
 * A coach who opens the app with no signal never gets here: the app goes by
 * who was last signed in on the device (lib/session-state.ts). The one
 * exception is a device whose saved data is from before the app noted whose
 * it is. There we show that saved team view-only rather than a sign-in
 * screen that can't be completed. See lib/offline-session.
 */
function OfflineCacheOrSignIn() {
  const offline = useIsOffline();
  const [location] = useLocation();
  const { legacyOfflineCache } = useAuth();
  const canUseCache = offline && legacyOfflineCache;
  const isAuthRoute =
    location.startsWith("/sign-in") ||
    location.startsWith("/sign-up") ||
    location.startsWith("/forgot-password") ||
    location.startsWith("/set-password") ||
    location.startsWith("/join/");

  if (canUseCache && !isAuthRoute) {
    return (
      <OfflineFallbackContext.Provider value={true}>
        <TeamThemeApplier />
        <Suspense fallback={<RouteFallback />}>
          <AppRoutes />
        </Suspense>
      </OfflineFallbackContext.Provider>
    );
  }
  return (
    <Suspense fallback={<RouteFallback />}>
      <Switch>
        {/* Public marketing landing — only for the bare home route. Any
            other path stashes its destination and redirects to /sign-in
            so we can return there after auth (esp. /join/:token). */}
        <Route path="/" component={Landing} />
        <Route component={StashAndRedirectToSignIn} />
      </Switch>
    </Suspense>
  );
}

function ProtectedApp() {
  return (
    <>
      <Show when="signed-in">
        {/* Inject the active team's primary/secondary colors as CSS vars on
            <html> for EVERY signed-in surface. This lives here (not inside
            Layout) so the Field Display and Onboarding — which render OUTSIDE
            the app shell — also pick up the team's brand colors. Mounted once
            above the route Switch so navigation never re-flickers the theme. */}
        <TeamThemeApplier />
        <PendingInviteRedirect />
        <OnboardingGate>
        {/* Single Suspense around the whole authed route tree so a
            chunk fetch shows the spinner once, not nested fallbacks. */}
        <Suspense fallback={<RouteFallback />}>
        <AppRoutes />
        </Suspense>
        </OnboardingGate>
      </Show>
      <Show when="signed-out">
        <OfflineCacheOrSignIn />
      </Show>
    </>
  );
}

function AuthProviderWithRoutes() {
  return (
    <AuthProvider>
      <PersistQueryClientProvider
        client={queryClient}
        // Fires once after the persister has finished asynchronously
        // rehydrating from IndexedDB. Any mutations restored in the
        // `paused` state (offline writes from a prior session) are
        // now in the MutationCache, so this is the earliest moment
        // we can replay them. OnlineResumer's mount effect runs
        // SYNCHRONOUSLY and would race the rehydrate, so we keep
        // boot-time resume logic here instead.
        onSuccess={() => {
          markCacheRestored();
          // Saves left from before the reload go out now, and then the lists are fetched again, so the
          // page never shows older saved data (an empty roster) over a save that has landed.
          if (typeof navigator !== "undefined" && navigator.onLine && hasWaitingSaves(queryClient)) {
            void resumeWaitingSaves(queryClient);
          }
        }}
        persistOptions={{
          persister: queryPersister,
          maxAge: PERSIST_MAX_AGE,
          buster: PERSIST_BUSTER,
          // Persist queries (default) AND offline-paused mutations
          // from the allowlist registered in `mutation-defaults.ts`.
          // We only persist mutations whose state is `paused` (i.e.
          // fired offline with the default `networkMode: "online"`),
          // so successful / idle / pending mutations don't bloat
          // IndexedDB. This mirrors React Query's
          // `defaultShouldDehydrateMutation` but avoids importing it
          // — two `@tanstack/query-core` versions exist in the tree
          // (the persist-client package pulls an older one), and the
          // direct import triggers a type-identity clash. Hand-rolling
          // the predicate sidesteps that without changing semantics.
          // After rehydrate, OnlineResumer calls `resumePausedMutations`
          // which re-runs each paused mutation against the saved
          // `mutationFn` default.
          // ...plus a save that is being sent and can safely be sent again: if a reload cuts it off,
          // it goes out again afterwards (lib/interrupted-saves.ts).
          dehydrateOptions: {
            shouldDehydrateMutation: shouldKeepSave,
          },
        }}
      >
        <AuthQueryClientCacheInvalidator />
        <QueueTeamGuard />
        <OnlineResumer />
        <OfflinePrefetcher />
        <ConflictListener />
        <PushNavigationListener />
        <TooltipProvider>
          {/* ConfirmProvider mounts a single AlertDialog instance and
              exposes a promise-based `useConfirm()` helper used across
              the app in place of `window.confirm` — keeps native
              browser prompts off mobile/iPad. */}
          <ConfirmProvider>
            {/* Top-level Suspense covers the lazy <Join /> route below.
                Authed and signed-out trees inside ProtectedApp have
                their own nested boundaries so a route chunk swap shows
                the spinner where the page would render, not over the
                whole app. */}
            <Suspense fallback={<RouteFallback />}>
            <Switch>
              <Route path="/sign-in/*?" component={SignInPage} />
              <Route path="/sign-up/*?" component={SignUpPage} />
              <Route path="/set-password" component={SetPasswordPage} />
              <Route path="/forgot-password" component={ForgotPasswordPage} />
              <Route path="/join/:token" component={Join} />
              {/* Public scoreboard families open; no sign-in by design. */}
              <Route path="/watch/:token" component={Watch} />
              <Route component={ProtectedApp} />
            </Switch>
            </Suspense>
            <Toaster />
          </ConfirmProvider>
        </TooltipProvider>
      </PersistQueryClientProvider>
    </AuthProvider>
  );
}

function App() {
  return (
    <WouterRouter base={basePath}>
      <AuthProviderWithRoutes />
    </WouterRouter>
  );
}

export default App;
