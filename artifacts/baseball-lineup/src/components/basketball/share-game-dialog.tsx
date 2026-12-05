import { useState } from "react";
import { Copy, Loader2, Share2 } from "lucide-react";
import { useListPlayers } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export interface WatchSettings { token: string | null; hasCode: boolean; showNames: boolean }

/** A basketball game's public follow-along link (the page is pages/watch.tsx). Off until a coach turns it on. */
export function ShareGameDialog({ gameId, title, initial, onClose, onChanged }: {
  gameId: number;
  title: string;
  initial: WatchSettings;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const { data: players = [] } = useListPlayers();
  const noNumber = players.filter((p) => p.active && p.number == null).length;
  const [token, setToken] = useState(initial.token);
  const [hasCode, setHasCode] = useState(initial.hasCode);
  const [showNames, setShowNames] = useState(initial.showNames);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const url = token ? `${window.location.origin}${BASE}/watch/${token}` : null;
  const typed = code.trim();

  const save = async (body: { enabled: boolean; code?: string | null; showNames?: boolean }, done: string) => {
    setBusy(true);
    try {
      const r = await fetch(`${BASE}/api/games/${gameId}/watch`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `Request failed (${r.status})`);
      setToken(((await r.json()) as { token: string | null }).token);
      setHasCode(body.enabled && (body.code === undefined ? hasCode : body.code !== null));
      if (body.showNames !== undefined) setShowNames(body.showNames);
      setCode("");
      onChanged();
      toast({ title: done });
    } catch (e) {
      toast({ title: "Couldn't save that", description: (e as Error).message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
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

  const codeField = (
    <div className="space-y-1.5">
      <Label htmlFor="share-code">{hasCode ? "Change the code" : "Code (optional)"}</Label>
      <div className="flex gap-2">
        <Input id="share-code" value={code} onChange={(e) => setCode(e.target.value)} maxLength={64} autoComplete="off" autoCapitalize="none" placeholder="4 or more characters" className="h-11 min-w-0 text-base" />
        {token && <Button type="button" variant="outline" className="h-11 shrink-0" disabled={busy || typed.length < 4} onClick={() => save({ enabled: true, code: typed }, "Code saved")}>Save</Button>}
      </div>
      {hasCode && <Button type="button" variant="ghost" className="h-11 px-2" disabled={busy} onClick={() => save({ enabled: true, code: null }, "Code removed")}>Remove the code</Button>}
      <p className="text-sm text-muted-foreground">{hasCode ? "Families type the code once to open the page." : "Without a code, anyone who has the link can open it."}</p>
    </div>
  );

  const namesField = (
    <label className="flex min-h-11 cursor-pointer items-center gap-3">
      <Checkbox checked={showNames} disabled={busy} onCheckedChange={(v) => (token ? void save({ enabled: true, showNames: v === true }, v === true ? "Names are showing" : "Names are hidden") : setShowNames(v === true))} />
      <span>
        <span className="block text-sm font-medium">Show player names</span>
        <span className="block text-sm text-muted-foreground">First names only, with a last initial if two players share a name. When off, the page shows jersey numbers.</span>
        {!showNames && noNumber > 0 && <span className="mt-1 block text-sm font-medium">{noNumber === 1 ? "1 player has no jersey number and" : `${noNumber} players have no jersey number and`} will show as "A player".</span>}
      </span>
    </label>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Share this game</DialogTitle>
          <DialogDescription>Families can follow the score, clock and who scored. They don't need an account and can't change anything.</DialogDescription>
        </DialogHeader>
        {url ? (
          <div className="space-y-5">
            <div className="space-y-2">
              <Input readOnly value={url} aria-label="Follow-along link" onFocus={(e) => e.target.select()} className="h-11 text-sm" />
              <div className="flex gap-2">
                {"share" in navigator && <Button type="button" className="h-11 flex-1 gap-2" onClick={share}><Share2 className="h-4 w-4" /> Send link</Button>}
                <Button type="button" variant={"share" in navigator ? "outline" : "default"} className="h-11 flex-1 gap-2" onClick={copy}><Copy className="h-4 w-4" /> Copy link</Button>
              </div>
            </div>
            {namesField}
            {codeField}
            <div className="border-t pt-4">
              <Button type="button" variant="outline" className="h-11 w-full" disabled={busy} onClick={() => save({ enabled: false }, "Sharing is off")}>Turn off sharing</Button>
              <p className="mt-1.5 text-sm text-muted-foreground">The link stops working right away. Sharing again makes a new link.</p>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {namesField}
            {codeField}
            <Button type="button" className="h-11 w-full gap-2" disabled={busy || (typed.length > 0 && typed.length < 4)} onClick={() => save({ enabled: true, showNames, ...(typed ? { code: typed } : {}) }, "Sharing is on")}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Create link
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
