import { useState } from "react";
import { Copy, Loader2, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SeasonLinkPanel } from "@/components/basketball/season-link-panel";
import { useToast } from "@/hooks/use-toast";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export interface WatchSettings { token: string | null; hasCode: boolean }

/**
 * A basketball game's public follow-along link (the page is pages/watch.tsx), and on its
 * second tab the team's season link, which covers every game. Both off until a coach turns them on.
 */
export function ShareGameDialog({ gameId, title, initial, onClose, onChanged }: {
  gameId: number;
  title: string;
  initial: WatchSettings;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [token, setToken] = useState(initial.token);
  const [hasCode, setHasCode] = useState(initial.hasCode);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const url = token ? `${window.location.origin}${BASE}/watch/${token}` : null;
  const typed = code.trim();

  const save = async (body: { enabled: boolean; code?: string | null }, done: string) => {
    setBusy(true);
    try {
      const r = await fetch(`${BASE}/api/games/${gameId}/watch`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `Request failed (${r.status})`);
      setToken(((await r.json()) as { token: string | null }).token);
      setHasCode(body.enabled && (body.code === undefined ? hasCode : body.code !== null));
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

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Share</DialogTitle>
          <DialogDescription>Families see the score as it happens. They don't need an account and can't change anything.</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="game">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="game">This game</TabsTrigger>
            <TabsTrigger value="season">Whole season</TabsTrigger>
          </TabsList>
          <TabsContent value="season" className="pt-3">
            <SeasonLinkPanel gameId={gameId} title={title} />
          </TabsContent>
          <TabsContent value="game" className="pt-3">
            <p className="mb-4 text-sm text-muted-foreground">A link for this game only. Families see the first names of players who score.</p>
            {url ? (
              <div className="space-y-5">
                <div className="space-y-2">
                  <Input readOnly value={url} aria-label="Follow-along link" onFocus={(e) => e.target.select()} className="h-11 text-sm" />
                  <div className="flex gap-2">
                    {"share" in navigator && <Button type="button" className="h-11 flex-1 gap-2" onClick={share}><Share2 className="h-4 w-4" /> Send link</Button>}
                    <Button type="button" variant={"share" in navigator ? "outline" : "default"} className="h-11 flex-1 gap-2" onClick={copy}><Copy className="h-4 w-4" /> Copy link</Button>
                  </div>
                </div>
                {codeField}
                <div className="border-t pt-4">
                  <Button type="button" variant="outline" className="h-11 w-full" disabled={busy} onClick={() => save({ enabled: false }, "Sharing is off")}>Turn off sharing</Button>
                  <p className="mt-1.5 text-sm text-muted-foreground">The link stops working right away. Sharing again makes a new link.</p>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                {codeField}
                <Button type="button" className="h-11 w-full gap-2" disabled={busy || (typed.length > 0 && typed.length < 4)} onClick={() => save({ enabled: true, ...(typed ? { code: typed } : {}) }, "Sharing is on")}>
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />} Create link
                </Button>
              </div>
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
