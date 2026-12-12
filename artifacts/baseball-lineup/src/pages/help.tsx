import { Link } from "wouter";
import { useTeamSettings } from "@/hooks/use-team-settings";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion";
import { HelpCard } from "@/components/help-card";
import { QuickTour } from "@/components/quick-tour";
import { HelpVideos } from "@/components/help-videos";
import { helpVideosFor } from "@/lib/help-videos";
import { LifeBuoy, PlayCircle, ListChecks } from "lucide-react";

/**
 * Help / FAQ page (`/help`). Three stacked surfaces:
 *   1. A "Quick Tour" slideshow (`<QuickTour>`) — real app screenshots with
 *      captions, rendered IN-APP (not an iframe).
 *   2. The AI "Ask the app" card (reused from the dashboard).
 *   3. A static FAQ accordion covering the core coaching workflow.
 *
 * The tour is built inside this deployable app (reusing the same real
 * `public/feature-shots/*.webp` as the landing page) rather than embedding the
 * separate, non-deployable `help-tour` video artifact — which was blank in
 * published builds.
 */

interface FaqEntry {
  q: string;
  a: React.ReactNode;
}

const FAQ: FaqEntry[] = [
  {
    q: "How do I add players to my roster?",
    a: (
      <>
        Open{" "}
        <Link href="/players" className="text-primary underline underline-offset-2">
          Roster
        </Link>{" "}
        and add players one at a time, or use bulk import to paste a list of
        names or upload a screenshot of your roster — the app reads it for you.
        Set each player's preferred positions so lineups know where they fit
        best.
      </>
    ),
  },
  {
    q: "How do I schedule a game?",
    a: (
      <>
        Go to{" "}
        <Link href="/games" className="text-primary underline underline-offset-2">
          Schedule
        </Link>{" "}
        and tap Connect calendar. MBL teams just pick their association and
        team; everyone else pastes the calendar link from GameChanger,
        TeamSnap, or their league site. The whole season fills in — and
        stays up to date when games move. You can still add a game by hand
        with Add Game.
      </>
    ),
  },
  {
    q: "How do I create a lineup?",
    a: (
      <>
        Open any game and generate a lineup automatically — the app builds a
        fair rotation across positions and innings. You can also describe what
        you want in plain English, copy a lineup from a past game, or import one
        from a screenshot. Everything is editable with drag-and-drop afterward.
      </>
    ),
  },
  {
    q: "What is the Fairness dial?",
    a: (
      <>
        The Fairness dial (0–100) controls how strictly the lineup generator
        equalizes playing time and bench rest across your players. Higher means
        the app works harder to balance who sits and who plays the premium
        positions. The Fairness Score and{" "}
        <Link href="/stats" className="text-primary underline underline-offset-2">
          Rotation Report
        </Link>{" "}
        show how even things have been across the season.
      </>
    ),
  },
  {
    q: "Can I lock a player into a position?",
    a: (
      <>
        Yes. While editing a lineup you can lock a player into a specific
        position for a single inning or for all innings. The generator works
        around your locks when it fills in the rest of the field.
      </>
    ),
  },
  {
    q: "How do I run the game from the dugout?",
    a: (
      <>
        Open a game and launch the Field Display — a large, iPad-optimized view
        showing the live lineup, fielding positions by inning, and the
        scoreboard. It's built for at-a-distance reading in the dugout and keeps
        working even if your signal drops, syncing back up when you're online
        again.
      </>
    ),
  },
  {
    q: "How do I track batting and pitching stats?",
    a: (
      <>
        Visit{" "}
        <Link href="/season-stats" className="text-primary underline underline-offset-2">
          Season Stats
        </Link>{" "}
        for batting and pitching totals. If your team uses GameChanger, you can
        import a box score from 1–4 phone screenshots — the app extracts each
        player's stats and the final score into an editable preview.
      </>
    ),
  },
  {
    q: "How do I share my team with another coach?",
    a: (
      <>
        From{" "}
        <Link href="/settings" className="text-primary underline underline-offset-2">
          Settings
        </Link>{" "}
        you can invite other coaches and give each one a permission level —
        from view-only, to a stat-keeper who can only enter box scores, up to a
        full co-coach who can edit everything. The owner always keeps full
        control.
      </>
    ),
  },
  {
    q: "How does tournament mode work?",
    a: (
      <>
        Turn on tournaments in{" "}
        <Link href="/settings" className="text-primary underline underline-offset-2">
          Settings
        </Link>
        , then create a tournament and add its games. You get pitch tracking
        with your own pitch-count rules, pool vs. bracket stages, optional time
        limits with a dugout countdown, and a hub showing your record and
        available pitchers at a glance.
      </>
    ),
  },
  {
    q: "Can I change my team colors and name?",
    a: (
      <>
        Yes. In{" "}
        <Link href="/settings" className="text-primary underline underline-offset-2">
          Settings
        </Link>{" "}
        the head coach can set the team name (used throughout the app) and pick
        team colors from preset swatches. The whole app re-themes to match.
      </>
    ),
  },
  {
    q: "Does it work offline, and can I install it?",
    a: (
      <>
        The Field Display keeps working without a connection and saves your
        changes locally, then syncs when you're back online. You can also
        install the app to your phone or iPad's home screen from your browser's
        share / install menu for a full-screen, app-like experience.
      </>
    ),
  },
];

// Basketball teams: the questions above about lineups, innings, the dugout
// display and batting/pitching stats are baseball's.
const BASKETBALL_FAQ: FaqEntry[] = [
  FAQ[0],
  FAQ[1],
  {
    q: "How do I build a rotation?",
    a: (
      <>
        Open the{" "}
        <Link href="/bench-sheet" className="text-primary underline underline-offset-2">
          Bench Sheet
        </Link>{" "}
        (Team menu), or Set Lineup on a game. Put each player in a position group (Settings → Rotation picks the groups, e.g. 2 guards, 2 forwards, 1 center), mark your bigs, and set shift length, subs at a time and whether the last shift is your pick. Mark who's here, then reshuffle, drag the starting order, or tap Prioritize who's behind to give the starts and extra time to whoever is behind on season minutes. If you sub five at a time, Set Lineup shows your two fives by position: tap two players and they trade places. Otherwise, each sub, whoever has been on longest in a group comes out for whoever has sat longest, straight through halftime. Print it as a one-page bench sheet, or load your own shift-by-shift plan.
      </>
    ),
  },
  {
    q: "How do I run the game from the bench?",
    a: (
      <>
        Tap Start next game on the dashboard (or Court Display on a game). It shows a half court with your five at the 1 (PG) through 5 (C), a game clock, and an alert when it's time to sub (with a heads-up 30 seconds before). Tap Sub made, or Sub now to jump ahead; drag or tap two players to swap them, take a player out if they're hurt, set the clock (tap it to type a time, or pick 1s, 10s or 1m and tap − or +), or undo. Keep score with +1/+2/+3, tap F + for fouls (team fouls show the bonus; a fifth foul takes the player out), and tap Timeout to stop the clock, say who called it and open your plays. The bar under each team shows how many timeouts it has left; set how many each team gets when you add or edit a game, or tap the bar to change it or fix the count. The bar along the bottom switches between the court, players and fouls, your plays, and more. In Plays you can drag players around, draw a new play like on a whiteboard, run it, and mark which side your bench is on. Tap Manual sub to change any number of players at once: drag each bench player onto whoever they go in for, then make the change now or at the next sub time. To leave the last minute or two to you, set Flex at the end on the game page (any length) and pick your closing five ahead of time; the court display tells you when they go in. For a dark screen, tap More, then Dark mode. The scoreboard uses your team's colors (Settings → Team Colors). No iPad handy? On a computer, tap More, then iPad view, to see and change the court display exactly as it looks on one. Playing time shows each player's minutes against a target. After subs the plan didn't call for, Rebalance rest of game evens out the remaining minutes within your limits (Settings → Rotation).
      </>
    ),
  },
  {
    q: "Where are my plays?",
    a: (
      <>
        Open{" "}
        <Link href="/plays" className="text-primary underline underline-offset-2">
          Plays
        </Link>{" "}
        (Team menu; they're in Settings → Plays too). Tap a play to run through it one step at a time, with no game needed. Coaches who can edit can draw new plays there. During a game, the Plays button on the court display shows the same plays with your five on their spots.
      </>
    ),
  },
  {
    q: "How are starts and minutes tracked?",
    a: (
      <>
        The court display records who was on the floor when you tapped Start game and counts each player's minutes from the game clock. Each game page shows that game's starters and minutes, and the{" "}
        <Link href="/stats" className="text-primary underline underline-offset-2">
          Season Stats
        </Link>{" "}
        totals games, starts and minutes for the season.
      </>
    ),
  },
  {
    q: "How do I share my team with another coach?",
    a: (
      <>
        From{" "}
        <Link href="/settings" className="text-primary underline underline-offset-2">
          Settings
        </Link>{" "}
        you can invite other coaches and give each one a permission level, from view-only up to a full co-coach who can edit everything. The owner always keeps full control.
      </>
    ),
  },
  {
    q: "How do tournaments and pool play work?",
    a: (
      <>
        Under{" "}
        <Link href="/tournaments" className="text-primary underline underline-offset-2">
          Tournaments
        </Link>
        , add the tournament and link its games. Set up pool play from screenshots of the standings or by hand, pick the rule set (e.g. MYBA: win %, head-to-head, point differential capped at 15 a game) or your own tiebreakers, and the app shows where you can finish and what you need to advance. The tournament page also totals each player's minutes across its games.
      </>
    ),
  },
  FAQ.find((f) => f.q.startsWith("Can I change my team colors")) ?? FAQ[0],
  {
    q: "Does it work offline, and can I install it?",
    a: (
      <>
        The court display keeps running without a connection: the game is saved on the device, and starters and minutes sync when you're back online. You can also install the app to your phone or iPad's home screen from your browser's share / install menu.
      </>
    ),
  },
];

export default function Help() {
  const { sport } = useTeamSettings();
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <LifeBuoy className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-2xl font-broadcast uppercase tracking-wide">Help</h1>
          <p className="text-sm text-muted-foreground">
            A quick tour, answers to common questions, and an assistant that
            knows the app.
          </p>
        </div>
      </div>

      <Card data-testid="card-help-tour">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <PlayCircle className="h-4 w-4 text-primary" />
            Quick Tour
          </CardTitle>
          <p className="text-xs text-muted-foreground mt-1">
            A 60-second walkthrough of the most important things a coach does.
          </p>
        </CardHeader>
        <CardContent>
          <QuickTour />
        </CardContent>
      </Card>

      <HelpVideos videos={helpVideosFor(sport)} />

      <HelpCard />

      <Card data-testid="card-help-faq">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <ListChecks className="h-4 w-4 text-primary" />
            Frequently asked questions
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Accordion type="single" collapsible className="w-full">
            {(sport === "basketball" ? BASKETBALL_FAQ : FAQ).map((item, i) => (
              <AccordionItem key={i} value={`faq-${i}`} data-testid={`faq-item-${i}`}>
                <AccordionTrigger className="text-sm font-medium">
                  {item.q}
                </AccordionTrigger>
                <AccordionContent className="text-sm text-muted-foreground leading-relaxed">
                  {item.a}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </CardContent>
      </Card>
    </div>
  );
}
