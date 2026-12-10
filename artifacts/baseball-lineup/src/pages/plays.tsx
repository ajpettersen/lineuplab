import { Redirect } from "wouter";
import { Presentation } from "lucide-react";
import { usePermission } from "@/hooks/use-permission";
import { useTeamSettings } from "@/hooks/use-team-settings";
import { PlaysSettings } from "@/components/basketball/plays-settings";

/** Team → Plays: the same list as Settings → Plays, one tap from the menu. Basketball only. */
export default function Plays() {
  const { can } = usePermission();
  const { sportProfile, isLoading } = useTeamSettings();
  if (isLoading) return null;
  if (sportProfile.id !== "basketball") return <Redirect to="/" />;
  return (
    <div className="space-y-6">
      <div>
        <div className="eyebrow text-primary/70">Team</div>
        <h1 className="page-title mt-1 flex items-center gap-3 text-foreground">
          <Presentation className="h-7 w-7 text-primary" />
          Plays
        </h1>
      </div>
      <PlaysSettings canEdit={can("partial")} />
    </div>
  );
}
