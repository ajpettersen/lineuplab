import { Volume2, VolumeX } from "lucide-react";
import type { BasketballWatchSnapshot } from "@/components/basketball/watch-game";
import { canSpeak, useGameSound } from "@/hooks/use-game-sound";
import { useWakeLock } from "@/hooks/use-wake-lock";

/** The button that turns spoken updates on. Nothing at all where the browser can't speak. */
export function GameSound(props: { snapshot: BasketballWatchSnapshot; receivedAt: number }) {
  return canSpeak() ? <SoundButton {...props} /> : null;
}

function SoundButton({ snapshot, receivedAt }: { snapshot: BasketballWatchSnapshot; receivedAt: number }) {
  const { sound, start, stop } = useGameSound(snapshot, receivedAt);
  const on = sound === "on" || sound === "starting";
  if (!on && (snapshot.status === "final" || snapshot.status === "cancelled")) return null;
  return (
    <section aria-label="Sound" className="space-y-1.5">
      {on && <KeepAwake />}
      <button
        type="button"
        onClick={on ? stop : start}
        className={`flex min-h-14 w-full items-center justify-center gap-2.5 rounded-xl px-4 text-lg font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[hsl(220,30%,10%)] ${on ? "border-2 border-white/60 text-white" : "bg-white text-[hsl(220,85%,16%)]"}`}
      >
        {on ? <VolumeX className="h-6 w-6" aria-hidden /> : <Volume2 className="h-6 w-6" aria-hidden />}
        {on ? "Turn off sound" : "Turn on sound"}
      </button>
      <p className="px-1 text-center text-sm text-white/80" role="status">
        {sound === "failed" ? "The sound stopped. Tap to turn it on again." : on ? "Keep this page open on the screen. Can't hear it? Check the volume and the silent switch." : "Hear the score as it happens. Keep this page open on the screen. Start it before you drive."}
      </p>
    </section>
  );
}

function KeepAwake() {
  useWakeLock();
  return null;
}
