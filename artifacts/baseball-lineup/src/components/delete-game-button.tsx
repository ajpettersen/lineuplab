import { useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { getListGamesQueryKey, useDeleteGame } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { isVersionConflict } from "@/lib/conflict-registry";
import { withSync } from "@/lib/sync-envelope";
import { toastError } from "@/lib/toast-error";
import { restoreEntity, showUndoToast } from "@/lib/undo-toast";

/**
 * Delete a game from its own page: the schedule's delete (same mutation, so
 * the same offline queue and conflict handling), then back to the schedule.
 * For people who can edit; the page decides that.
 */
export function DeleteGameButton({ game, inProgress = false, alsoRefresh = [] }: {
  game: { id: number; opponent: string; status: string; rowVersion?: number | null };
  /** Being played right now (basketball: the court display has started it). */
  inProgress?: boolean;
  /** Season pages that count this game. */
  alsoRefresh?: QueryKey[];
}) {
  const deleteGame = useDeleteGame();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [open, setOpen] = useState(false);
  const refresh = () => [getListGamesQueryKey(), ...alsoRefresh].forEach((queryKey) => void qc.invalidateQueries({ queryKey }));

  const remove = () => {
    const id = game.id;
    // Pinned to the version this page loaded, as on the schedule: if another coach changed the game since, the conflict tray decides.
    deleteGame.mutate(withSync({ id }, game.rowVersion ?? undefined), {
      onSuccess: () => {
        refresh();
        showUndoToast(toast, {
          title: "Game removed",
          onUndo: async () => {
            try {
              await restoreEntity("games", id);
              refresh();
              toast({ title: "Game restored" });
            } catch {
              toast({ title: "Couldn't undo", variant: "destructive" });
            }
          },
        });
      },
      onError: (err) => {
        if (isVersionConflict(err)) return;
        toastError(toast, "Failed to delete game", err);
      },
    });
    setOpen(false);
    navigate("/games");
  };

  const final = game.status === "completed";
  return (
    <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
      <p className="min-w-0 text-sm text-muted-foreground">Remove this game from the schedule.</p>
      <Button type="button" variant="outline" className="h-11 gap-2 text-destructive hover:text-destructive" onClick={() => setOpen(true)}>
        <Trash2 className="h-4 w-4" /> Delete game
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete the game vs. {game.opponent}?</AlertDialogTitle>
            <AlertDialogDescription>
              {inProgress && <span className="mb-2 block font-semibold text-foreground">This game is in progress.</span>}
              {final && <span className="mb-2 block font-semibold text-foreground">It has a final score.</span>}
              This will permanently delete the game and its lineup.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={remove}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
