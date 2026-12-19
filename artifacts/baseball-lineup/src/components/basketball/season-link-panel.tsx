import { useEffect, useState } from "react";
import { Copy, Loader2, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { useConfirm } from "@/lib/use-confirm";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

/** What GET/PUT /api/season-watch answer (api-server routes/season-watch.ts). */
interface SeasonLink {
  enabled: boolean;
  token: string | null;
  showNames: boolean;
  hiddenGameIds: number[];
}

/**
 * A basketball team's season follow link, from a game's Share dialog: one
 * link for every game, off until a coach turns it on. `gameId` is the game
 * the dialog was opened from, which can be taken off the season link.
 */
export function SeasonLinkPanel({ gameId, title }: { gameId: number; title: string }) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [link, setLink] = useState<SeasonLink | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let gone = false;
    fetch(`${BASE}/api/season-watch`)
      .then((r) => (r.ok ? (r.json() as Promise<SeasonLink>) : Promise.reject(new Error(String(r.status)))))
      .then((l) => !gone && setLink(l))
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
    };
  }, []);

  const send = async (path: string, body: unknown, done: string) => {
    setBusy(true);
    try {
      const r = await fetch(`${BASE}/api/${path}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `Request failed (${r.status})`);
      setLink((await r.json()) as SeasonLink);
      toast({ title: done });
    } catch (e) {
      toast({ title: "Couldn't save that", description: (e as Error).message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  const save = (body: { enabled: boolean; newLink?: boolean; showNames?: boolean }, done: string) => send("season-watch", body, done);

  if (failed) return <p className="text-sm text-destructive">Couldn't load the season link. Close this and try again.</p>;
  if (!link) return <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;

  const url = link.token ? `${window.location.origin}${BASE}/watch/team/${link.token}` : null;
  const hidden = link.hiddenGameIds.includes(gameId);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url!);
      toast({ title: "Link copied" });
    } catch {
      toast({ title: "Couldn't copy. Select the link and copy it.", variant: "destructive" });
    }
  };
  const share = async () => {
    try {
      await navigator.share({ title, url: url! });
    } catch (e) {
      if ((e as Error).name !== "AbortError") void copy();
    }
  };
  const newLink = async () => {
    const ok = await confirm({
      title: "Make a new season link?",
      description: "The link you shared stops working right away. Send families the new one.",
      confirmText: "Make a new link",
    });
    if (ok) void save({ enabled: true, newLink: true }, "New link made");
  };

  const names = (
    <div className="flex items-start justify-between gap-3">
      <div className="space-y-0.5">
        <Label htmlFor="season-names">Show first names</Label>
        <p className="text-sm text-muted-foreground">
          {link.showNames ? "Families see the first names of players who score." : "Players who score are shown by number."} Never last names.
        </p>
      </div>
      <Switch
        id="season-names"
        checked={link.showNames}
        disabled={busy}
        onCheckedChange={(on) => (url ? void save({ enabled: true, showNames: on }, on ? "First names on" : "Numbers only") : setLink({ ...link, showNames: on }))}
      />
    </div>
  );

  if (!url) {
    return (
      <div className="space-y-5">
        <p className="text-sm text-muted-foreground">
          One link for every game this season. Games show up on it by themselves, live when they start. Anyone with the link can follow; no code.
        </p>
        {names}
        <Button type="button" className="h-11 w-full gap-2" disabled={busy} onClick={() => save({ enabled: true, showNames: link.showNames }, "Season link is on")}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Create season link
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <Input readOnly value={url} aria-label="Season follow link" onFocus={(e) => e.target.select()} className="h-11 text-sm" />
        <div className="flex gap-2">
          {"share" in navigator && <Button type="button" className="h-11 flex-1 gap-2" onClick={share}><Share2 className="h-4 w-4" /> Send link</Button>}
          <Button type="button" variant={"share" in navigator ? "outline" : "default"} className="h-11 flex-1 gap-2" onClick={copy}><Copy className="h-4 w-4" /> Copy link</Button>
        </div>
        <p className="text-sm text-muted-foreground">Shows the game that's on now, otherwise the next one, with the schedule under it.</p>
      </div>
      {names}
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5">
          <Label htmlFor="season-this-game">Show this game</Label>
          <p className="text-sm text-muted-foreground">{hidden ? "This game is hidden from the season link." : "Turn off to keep this one game off the season link."}</p>
        </div>
        <Switch
          id="season-this-game"
          checked={!hidden}
          disabled={busy}
          onCheckedChange={(on) => void send(`season-watch/games/${gameId}`, { hidden: !on }, on ? "This game is back on the season link" : "This game is hidden")}
        />
      </div>
      <div className="space-y-2 border-t pt-4">
        <Button type="button" variant="outline" className="h-11 w-full" disabled={busy} onClick={newLink}>Make a new link</Button>
        <Button type="button" variant="outline" className="h-11 w-full" disabled={busy} onClick={() => save({ enabled: false }, "Season link is off")}>Turn off season link</Button>
        <p className="text-sm text-muted-foreground">Either way, the old link stops working right away.</p>
      </div>
    </div>
  );
}
