import { useEffect, useState } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { Show, useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Loader2,
  CheckCircle2,
  XCircle,
  Shield,
  AlertTriangle,
  Users,
  CalendarDays,
  Settings as SettingsIcon,
  Trophy,
} from "lucide-react";
import { useInvitePreview, useAcceptInvite, useSwitchTeam, useTeamContext, type PermissionTier } from "@/hooks/use-team-context";
import { useTeamSettings } from "@/hooks/use-team-settings";
import { accessSentence, alreadyOnTeamNotice, stillInSetup, teamAddedNotice } from "@/lib/invite-notice";
import { useToast } from "@/hooks/use-toast";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

const PENDING_INVITE_KEY = "lineupLab.pendingInviteToken";

/**
 * Standalone landing page for invite links. Lives outside ProtectedApp
 * so that signed-out visitors don't get the "redirect to /sign-in" loop
 * that would lose the token. We stash the token in sessionStorage before
 * sending them to sign-in; the post-sign-in handler in App.tsx reads it
 * and bounces them back here.
 */
export default function Join() {
  const [, params] = useRoute("/join/:token");
  const token = params?.token ?? "";

  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-background px-4 py-8">
      <Card className="w-full max-w-md">
        <Show when="signed-out">
          <SignInRedirect token={token} />
        </Show>
        <Show when="signed-in">
          <AcceptFlow token={token} />
        </Show>
      </Card>
    </div>
  );
}

function SignInRedirect({ token }: { token: string }) {
  const [, setLocation] = useLocation();

  useEffect(() => {
    if (token) {
      try {
        sessionStorage.setItem(PENDING_INVITE_KEY, token);
      } catch {
        // sessionStorage might be unavailable (private mode, etc.) — the
        // user can re-open the link after signing in instead.
      }
    }
    // Redirect on next tick so React doesn't complain about transitions.
    const t = setTimeout(() => setLocation("/sign-in"), 50);
    return () => clearTimeout(t);
  }, [token, setLocation]);

  return (
    <>
      <CardHeader className="text-center">
        <div className="mx-auto h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center mb-2">
          <Shield className="h-6 w-6 text-primary" />
        </div>
        <CardTitle>You've been invited to coach</CardTitle>
        <CardDescription>
          Sign in to accept the invite and join the team.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </CardContent>
    </>
  );
}

function AcceptFlow({ token }: { token: string }) {
  const [, setLocation] = useLocation();
  const { email: accountEmail } = useAuth();
  const { toast } = useToast();
  const preview = useInvitePreview(token);
  const accept = useAcceptInvite();
  const switchTeam = useSwitchTeam();
  // Which team is open now, to tell "already on it" from "already have it open".
  const teamContext = useTeamContext();
  // The team the coach is on now. Only read for the "kept on your own
  // team" notice, to tell whether they're still in its setup wizard.
  const ownTeam = useTeamSettings();
  // Once acceptance succeeds, we hand the invitee a dedicated
  // "you're on the team" landing in-place rather than dropping them
  // on the dashboard cold. Keeps the celebratory moment + gives them
  // 3 obvious next-steps tailored to a brand-new assistant coach.
  const [joinedTeam, setJoinedTeam] = useState<{
    teamName: string;
    teamShortName: string;
    ownerUserId: string;
    // What they can do on the joined team, as the server reports it.
    access: PermissionTier | undefined;
    // Set when the coach was kept on a team of their own: its name.
    stayedOn: string | null;
  } | null>(null);

  // Clear any pending-invite redirect breadcrumb now that we've made it
  // back to the join page after sign-in.
  useEffect(() => {
    try {
      sessionStorage.removeItem(PENDING_INVITE_KEY);
    } catch {
      // ignore
    }
  }, []);

  const onAccept = () => {
    accept.mutate(token, {
      onSuccess: (team) => {
        setJoinedTeam({
          teamName: team.teamName,
          teamShortName: team.teamShortName,
          ownerUserId: team.ownerUserId,
          access: team.permission,
          stayedOn: team.switched === false ? (team.activeTeam?.teamName ?? "your own team") : null,
        });
      },
      onError: (err) => {
        toast({
          title: "Couldn't accept invite",
          description: err instanceof Error ? err.message : String(err),
          variant: "destructive",
        });
      },
    });
  };

  // ── Post-accept landing, for a coach kept on their own team ─────
  // They have a team of their own, so we don't move them off it. Say
  // plainly that the other team was added and how to get to it.
  if (joinedTeam?.stayedOn) {
    return (
      <>
        <CardHeader className="text-center">
          <div className="mx-auto h-14 w-14 rounded-full bg-primary/10 flex items-center justify-center mb-2">
            <CheckCircle2 className="h-7 w-7 text-primary" />
          </div>
          <div className="eyebrow text-primary/70 mb-1">Team added</div>
          <CardTitle className="font-display text-2xl" data-testid="title-joined-team-added">
            {joinedTeam.teamName} was added
          </CardTitle>
          <CardDescription className="mt-2" data-testid="text-joined-stayed">
            {teamAddedNotice({
              joined: joinedTeam.teamName,
              own: joinedTeam.stayedOn,
              inSetup: stillInSetup(ownTeam),
              access: joinedTeam.access,
            })}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Button
            onClick={() => setLocation("/")}
            className="w-full"
            data-testid="button-joined-back-to-own"
          >
            Back to {joinedTeam.stayedOn}
          </Button>
          <Button
            variant="outline"
            className="w-full"
            disabled={switchTeam.isPending}
            onClick={() =>
              switchTeam.mutate(joinedTeam.ownerUserId, {
                onSuccess: () => setLocation("/"),
                onError: () =>
                  toast({
                    title: `Couldn't open ${joinedTeam.teamName}`,
                    description: "Try again, or switch from the team menu later.",
                    variant: "destructive",
                  }),
              })
            }
            data-testid="button-joined-go-to-team"
          >
            {switchTeam.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : `Go to ${joinedTeam.teamName}`}
          </Button>
        </CardContent>
      </>
    );
  }

  // ── Post-accept landing ────────────────────────────────────────
  if (joinedTeam) {
    return (
      <>
        <CardHeader className="text-center">
          <div className="mx-auto h-14 w-14 rounded-full bg-primary/10 flex items-center justify-center mb-2">
            <Trophy className="h-7 w-7 text-primary" />
          </div>
          <div className="eyebrow text-primary/70 mb-1">You&apos;re in</div>
          <CardTitle
            className="font-display text-2xl"
            data-testid="title-joined-team"
          >
            Welcome to {joinedTeam.teamName}
          </CardTitle>
          <CardDescription className="mt-2">
            You&apos;ve joined as an assistant coach. {accessSentence(joinedTeam.access, "here")}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="grid gap-2">
            <Link href="/players">
              <Button
                variant="outline"
                className="w-full justify-start gap-3"
                data-testid="button-joined-see-roster"
              >
                <Users className="h-4 w-4 text-primary" />
                <span>See the roster</span>
              </Button>
            </Link>
            <Link href="/games">
              <Button
                variant="outline"
                className="w-full justify-start gap-3"
                data-testid="button-joined-see-games"
              >
                <CalendarDays className="h-4 w-4 text-primary" />
                <span>View upcoming games</span>
              </Button>
            </Link>
            <Link href="/settings">
              <Button
                variant="outline"
                className="w-full justify-start gap-3"
                data-testid="button-joined-settings"
              >
                <SettingsIcon className="h-4 w-4 text-primary" />
                <span>Set your display name</span>
              </Button>
            </Link>
          </div>
          <Button
            onClick={() => setLocation("/")}
            className="w-full mt-2"
            data-testid="button-joined-go-dashboard"
          >
            Go to the dashboard
          </Button>
          <p className="text-xs text-muted-foreground text-center">
            You can leave the team any time from Settings.
          </p>
        </CardContent>
      </>
    );
  }

  if (preview.isLoading) {
    return (
      <CardContent className="py-12 flex justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </CardContent>
    );
  }

  if (preview.isError || !preview.data) {
    return (
      <>
        <CardHeader className="text-center">
          <div className="mx-auto h-12 w-12 rounded-full bg-destructive/10 flex items-center justify-center mb-2">
            <XCircle className="h-6 w-6 text-destructive" />
          </div>
          <CardTitle>Invite not found</CardTitle>
          <CardDescription>
            This invite link is invalid or has been deleted. Ask your head
            coach for a fresh one.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex justify-center">
          <Button variant="outline" onClick={() => setLocation("/")}>
            Go to my team
          </Button>
        </CardContent>
      </>
    );
  }

  const p = preview.data;

  if (p.status === "expired" || p.status === "revoked" || p.status === "accepted") {
    const titles = {
      expired: "Invite expired",
      revoked: "Invite revoked",
      accepted: "Invite already used",
    } as const;
    const messages = {
      expired:
        "This link has expired. Ask the head coach to send you a fresh invite.",
      revoked: "The head coach revoked this invite. Ask them for a new one.",
      accepted:
        "Each invite can only be used once. Ask the head coach for a new link if you need to join again.",
    } as const;
    return (
      <>
        <CardHeader className="text-center">
          <div className="mx-auto h-12 w-12 rounded-full bg-amber-100 flex items-center justify-center mb-2">
            <AlertTriangle className="h-6 w-6 text-amber-700" />
          </div>
          <CardTitle>{titles[p.status]}</CardTitle>
          <CardDescription>{messages[p.status]}</CardDescription>
        </CardHeader>
        <CardContent className="flex justify-center">
          <Button variant="outline" onClick={() => setLocation("/")}>
            Go to my team
          </Button>
        </CardContent>
      </>
    );
  }

  if (p.status === "self") {
    return (
      <>
        <CardHeader className="text-center">
          <div className="mx-auto h-12 w-12 rounded-full bg-amber-100 flex items-center justify-center mb-2">
            <AlertTriangle className="h-6 w-6 text-amber-700" />
          </div>
          <CardTitle>That's your own team</CardTitle>
          <CardDescription>
            You created this invite — share the link with another coach
            instead.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex justify-center">
          <Button variant="outline" onClick={() => setLocation("/")}>
            Back to dashboard
          </Button>
        </CardContent>
      </>
    );
  }

  if (p.status === "already_member") {
    const teamId = p.ownerUserId;
    const active = !!teamId && teamId === teamContext.data?.activeOwnerUserId;
    const current = ownTeam.teamName?.trim() || "your team";
    return (
      <>
        <CardHeader className="text-center">
          <div className="mx-auto h-12 w-12 rounded-full bg-green-100 flex items-center justify-center mb-2">
            <CheckCircle2 className="h-6 w-6 text-green-700" />
          </div>
          <CardTitle className="[overflow-wrap:anywhere]" data-testid="title-already-member">You're already on {p.teamName}</CardTitle>
          <CardDescription className="mt-2 [overflow-wrap:anywhere]" data-testid="text-already-member">
            {alreadyOnTeamNotice({ team: p.teamName, active, canSwitch: !!teamId, access: p.permission })}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {teamId && !active ? (
            <>
              <Button
                className="min-h-11 w-full whitespace-normal [overflow-wrap:anywhere]"
                disabled={switchTeam.isPending}
                onClick={() =>
                  switchTeam.mutate(teamId, {
                    onSuccess: () => setLocation("/"),
                    onError: () =>
                      toast({
                        title: `Couldn't open ${p.teamName}`,
                        description: "Try again, or switch from the team menu later.",
                        variant: "destructive",
                      }),
                  })
                }
                data-testid="button-already-go-to-team"
              >
                {switchTeam.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : `Go to ${p.teamName}`}
              </Button>
              <Button variant="outline" className="min-h-11 w-full whitespace-normal [overflow-wrap:anywhere]" disabled={switchTeam.isPending} onClick={() => setLocation("/")} data-testid="button-already-stay">
                Stay on {current}
              </Button>
            </>
          ) : (
            <Button className="min-h-11 w-full whitespace-normal [overflow-wrap:anywhere]" onClick={() => setLocation("/")} data-testid="button-already-continue">
              {active ? `Open ${p.teamName}` : "Continue"}
            </Button>
          )}
        </CardContent>
      </>
    );
  }

  return (
    <>
      <CardHeader className="text-center">
        <div className="mx-auto h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center mb-2">
          <Shield className="h-6 w-6 text-primary" />
        </div>
        <CardTitle>Join {p.teamName}</CardTitle>
        <CardDescription>
          You've been invited to be an assistant coach for{" "}
          <strong>{p.teamName}</strong>. You'll start with read-only access —
          the head coach can grant edit permission once you're on the team.
          {accountEmail && (
            <>
              {" "}
              You're signing in as{" "}
              <strong>{accountEmail}</strong>.
            </>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Button
          onClick={onAccept}
          disabled={accept.isPending}
          className="w-full gap-2"
          data-testid="button-accept-invite"
        >
          {accept.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <CheckCircle2 className="h-4 w-4" />
          )}
          Accept invite
        </Button>
        <Button
          variant="outline"
          onClick={() => setLocation("/")}
          disabled={accept.isPending}
          className="w-full"
        >
          Not now
        </Button>
        <p className="text-xs text-muted-foreground text-center">
          You can leave the team any time from Settings.
        </p>
      </CardContent>
    </>
  );
}
