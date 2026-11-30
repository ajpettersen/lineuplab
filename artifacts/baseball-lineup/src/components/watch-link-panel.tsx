import { useState } from "react";
import { Copy, Radio, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";

/**
 * Turns on (or revokes) a game's public watch link and holds the stream
 * URL. Lives with the scorekeeper rather than the game page because the
 * person scoring is the one who knows the stream has started.
 *
 * Deliberately per game and off by default: a live link to a youth game
 * isn't something to switch on for a whole season in one tap.
 */
const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export function WatchLinkPanel({ gameId, initialToken, initialStreamUrl }: {
  gameId: number;
  initialToken: string | null;
  initialStreamUrl: string | null;
}) {
  const { toast } = useToast();
  const [token, setToken] = useState<string | null>(initialToken);
  const [code, setCode] = useState("");
  const [streamUrl, setStreamUrl] = useState(initialStreamUrl ?? "");
  const [busy, setBusy] = useState(false);

  const shareUrl = token ? `${window.location.origin}${BASE}/watch/${token}` : null;

  const save = async (enabled: boolean) => {
    setBusy(true);
    try {
      const r = await fetch(`${BASE}/api/games/${gameId}/watch`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          // Blank leaves the existing code alone.
          ...(code.trim() ? { code: code.trim() } : {}),
          streamUrl: streamUrl.trim() || null,
        }),
      });
      if (!r.ok) throw new Error(`Request failed (${r.status})`);
      const body = (await r.json()) as { token: string | null; streamUrlRejected?: boolean };
      setToken(body.token);
      setCode("");
      if (body.streamUrlRejected) {
        toast({
          title: "That stream link wasn't accepted",
          description: "Only YouTube and Facebook links can be embedded. The rest of the settings saved.",
          variant: "destructive",
        });
      } else {
        toast({ title: enabled ? "Watch link is on" : "Watch link turned off" });
      }
    } catch (err) {
      toast({ title: "Couldn't save that", description: (err as Error).message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast({ title: "Link copied" });
    } catch {
      toast({ title: "Copy failed — select the link and copy it", variant: "destructive" });
    }
  };

  return (
    <div className="mt-8 rounded-xl border border-white/10 bg-white/[0.04] p-4">
      <div className="flex items-center gap-2 font-broadcast text-[11px] uppercase tracking-[0.18em] text-accent">
        <Radio className="h-4 w-4" />
        Share this game
      </div>

      <div className="mt-3 space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="stream-url">Stream link (optional)</Label>
          <Input
            id="stream-url"
            value={streamUrl}
            onChange={(e) => setStreamUrl(e.target.value)}
            placeholder="YouTube or Facebook Live link"
            data-testid="input-stream-url"
          />
          <p className="text-xs text-white/40">
            Start the stream from your phone as usual, then paste its link here. We show the video with the
            live score underneath.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="watch-code">Code families type {token && <span className="text-muted-foreground">(blank keeps the current one)</span>}</Label>
          <Input
            id="watch-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="e.g. tonka26"
            data-testid="input-watch-code-set"
          />
        </div>

        {shareUrl ? (
          <>
            <div className="flex gap-2">
              <Input readOnly value={shareUrl} className="font-mono text-xs" data-testid="text-watch-link" />
              <Button type="button" variant="outline" onClick={copy}>
                <Copy className="h-4 w-4" />
              </Button>
            </div>
            <p className="text-xs text-white/40">
              For a score burned into the video, point OBS at{" "}
              <span className="font-mono">{shareUrl}?overlay=1</span> as a browser source.
            </p>
            <div className="flex gap-2">
              <Button type="button" onClick={() => save(true)} disabled={busy}>
                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save changes
              </Button>
              <Button type="button" variant="outline" onClick={() => save(false)} disabled={busy}>
                Turn off sharing
              </Button>
            </div>
          </>
        ) : (
          <Button type="button" onClick={() => save(true)} disabled={busy} data-testid="button-enable-watch">
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Create the watch link
          </Button>
        )}

        <p className="text-xs text-white/40">
          Player names stay hidden on the public page — the pitcher shows as a number. Turning sharing off
          kills the old link immediately.
        </p>
      </div>
    </div>
  );
}
