import { lazy, Suspense } from "react";
import { useRoute, useSearch } from "wouter";
import { useTeamSettings } from "@/hooks/use-team-settings";

// /games/:id/display: the baseball field for baseball teams, the half court
// for basketball teams. Both are split out so each sport only downloads its own.
const FieldDisplay = lazy(() => import("@/pages/field-display"));
const CourtDisplay = lazy(() => import("@/pages/basketball-court-display"));
const IpadView = lazy(() => import("@/components/basketball/ipad-view").then((m) => ({ default: m.IpadView })));
const InIpadFrame = lazy(() => import("@/components/basketball/ipad-view").then((m) => ({ default: m.InIpadFrame })));

/** ?view=ipad shows the court display at iPad size on a computer; ?frame=ipad is the display inside it. */
function Court() {
  const [, params] = useRoute("/games/:id/display");
  const search = new URLSearchParams(useSearch());
  if (search.get("view") === "ipad" && params?.id) return <IpadView gameId={params.id} />;
  if (search.get("frame") === "ipad") return <InIpadFrame><CourtDisplay framed /></InIpadFrame>;
  return <CourtDisplay />;
}

function Loading() {
  return (
    <div role="status" aria-label="Loading" className="flex min-h-[100dvh] items-center justify-center">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-primary" />
    </div>
  );
}

export default function GameDisplay() {
  const { sport, isLoading } = useTeamSettings();
  if (isLoading) return <Loading />;
  return <Suspense fallback={<Loading />}>{sport === "basketball" ? <Court /> : <FieldDisplay />}</Suspense>;
}
