import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useConfirm } from "@/lib/confirm";
import { toastError } from "@/lib/toast-error";
import { GROUP_LAYOUTS, type GroupLayoutId } from "@/lib/basketball-rotation";
import { deletePlay, fetchPlays, PLAYS_KEY, savePlay, stepCount, type BasketballPlay } from "@/lib/basketball-plays";
import { BASKETBALL_SETUP_KEY, fetchBasketballSetup, normalizeSetup } from "@/lib/basketball-setup";
import { PlayDiagram } from "@/components/basketball/court";
import { PlayEditor, type PlayDraft } from "@/components/basketball/play-editor";
import { PlaysViewer } from "@/components/basketball/plays-viewer";

/**
 * The team's drawn plays (Team → Plays and Settings → Plays). Tap one to run
 * through it with the viewer the court display uses at timeouts; no game needed.
 */
export function PlaysSettings({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const confirm = useConfirm();
  const { data: plays = [], isLoading } = useQuery({ queryKey: PLAYS_KEY, queryFn: fetchPlays });
  const { data: setup } = useQuery({ queryKey: BASKETBALL_SETUP_KEY, queryFn: fetchBasketballSetup, select: normalizeSetup });
  const [editing, setEditing] = useState<BasketballPlay | "new" | null>(null);
  // The play being run through, full screen. No game here, so no names and nothing to save but the play.
  const [viewing, setViewing] = useState<number | null>(null);
  const [benchSide, setBenchSide] = useState<"left" | "right" | null>(null);
  useEffect(() => {
    if (viewing === null) return;
    const was = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = was; };
  }, [viewing]);
  const dirty = useRef(false);
  const open = (play: BasketballPlay | "new") => {
    dirty.current = false;
    setEditing(play);
  };
  /** Cancel, the X, Escape or a tap outside: ask first if there's a drawing to lose. */
  const close = async () => {
    if (save.isPending) return;
    if (
      dirty.current &&
      !(await confirm({
        title: "Close without saving?",
        description: "What you changed on this play will be lost.",
        confirmText: "Close without saving",
        cancelText: "Keep drawing",
        variant: "destructive",
      }))
    )
      return;
    setEditing(null);
  };
  const defaultLayout: GroupLayoutId = setup?.settings.groupLayout ?? "guards-front";

  const save = useMutation({
    mutationFn: (draft: PlayDraft) => savePlay(draft),
    onSuccess: async (saved) => {
      setEditing(null);
      await qc.invalidateQueries({ queryKey: PLAYS_KEY });
      toast({ title: `Saved "${saved.name}"` });
    },
    onError: (err) => toastError(toast, "Couldn't save the play", err),
  });
  const remove = useMutation({
    mutationFn: (id: number) => deletePlay(id),
    onSuccess: async () => {
      setEditing(null);
      await qc.invalidateQueries({ queryKey: PLAYS_KEY });
    },
    onError: (err) => toastError(toast, "Couldn't delete the play", err),
  });

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle>Plays</CardTitle>
          <CardDescription>
            Tap a play to run through it, one step at a time.{canEdit ? " Draw new ones here." : ""} At a timeout, open them
            from the Plays button on a game's court display: your five on the floor show up on their spots.
          </CardDescription>
        </div>
        {canEdit && (
          <Button onClick={() => open("new")} className="gap-1"><Plus className="h-4 w-4" /> New play</Button>
        )}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : plays.length === 0 ? (
          <p className="text-sm text-muted-foreground">No plays yet.{canEdit ? " Tap New play to draw your first one." : ""}</p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {plays.map((p) => (
              <li key={p.id} className="overflow-hidden rounded-md border transition-colors hover:border-primary">
                <button
                  type="button"
                  onClick={() => setViewing(p.id)}
                  aria-label={`Run through ${p.name}`}
                  className="block w-full text-left"
                >
                  <div className="aspect-[500/470] w-full">
                    <PlayDiagram data={p.data} groupLayout={p.groupLayout} />
                  </div>
                  <div className="border-t px-2 py-1.5">
                    <div className="truncate text-sm font-bold">{p.name}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {GROUP_LAYOUTS[p.groupLayout]?.label ?? ""} · {stepCount(p.data)} step{stepCount(p.data) === 1 ? "" : "s"}
                    </div>
                  </div>
                </button>
                {canEdit && (
                  <Button
                    variant="ghost"
                    className="h-11 w-full gap-1 rounded-none border-t"
                    aria-label={`Edit ${p.name}`}
                    onClick={() => open(p)}
                  >
                    <Pencil className="h-4 w-4" /> Edit
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <Dialog open={editing !== null} onOpenChange={(o) => !o && void close()}>
        <DialogContent className="max-h-[94dvh] max-w-5xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "New play" : "Edit play"}</DialogTitle>
            <DialogDescription>Drag the players into place, pick a line type, then draw on the court.</DialogDescription>
          </DialogHeader>
          {editing !== null && (
            <PlayEditor
              key={editing === "new" ? "new" : editing.id}
              initial={editing === "new" ? null : editing}
              defaultLayout={defaultLayout}
              saving={save.isPending}
              onSave={(draft) => save.mutate(draft)}
              onCancel={() => void close()}
              onDirty={(d) => { dirty.current = d; }}
              onDelete={
                editing === "new"
                  ? undefined
                  : async () => {
                      if (await confirm({ title: `Delete "${editing.name}"?`, description: "This can't be undone.", confirmText: "Delete play", variant: "destructive" })) {
                        remove.mutate(editing.id);
                      }
                    }
              }
            />
          )}
        </DialogContent>
      </Dialog>

      {viewing !== null && (
        <PlaysViewer
          key={viewing}
          open
          standalone
          startPlayId={viewing}
          onClose={() => setViewing(null)}
          namesBySpot={{}}
          clockRunning={false}
          onPauseClock={() => {}}
          canEdit={canEdit}
          defaultLayout={defaultLayout}
          benchSide={benchSide}
          onBenchSide={setBenchSide}
        />
      )}
    </Card>
  );
}
