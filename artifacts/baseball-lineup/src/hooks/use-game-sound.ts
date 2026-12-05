import { useCallback, useEffect, useRef, useState } from "react";
import { announce, turnOn, type Announcer, type AnnouncerSnapshot } from "@/lib/basketball-announcer";

/** off until a tap (phones only allow speech after one); failed: it was on, and the phone stopped speaking. */
export type SoundState = "off" | "starting" | "on" | "failed";

/** A sentence that hasn't started by now isn't going to. */
const START_MS = 4_000;
/** Some browsers never say a sentence has ended. */
const END_MS = 25_000;
/** Waiting longer than this, it's old news if there's something newer. */
const OLD_MS = 15_000;

export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;

/** Says one thing at a time with the phone's own voice, skipping to the newest when it falls behind. */
class Speaker {
  private queue: { text: string; at: number; retried?: boolean }[] = [];
  // Kept here because some browsers drop an utterance (and its events) nobody holds on to.
  private current: SpeechSynthesisUtterance | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private onSpeaking: () => void, private onFail: () => void) {}

  say(text: string) {
    this.queue = [...this.queue, { text, at: Date.now() }].slice(-2);
    this.next();
  }

  stop() {
    this.queue = [];
    this.finish();
    window.speechSynthesis.cancel();
  }

  private finish() {
    clearTimeout(this.timer);
    this.current = null;
  }

  /** Must reach speak() without waiting: the first one has to happen inside the tap. */
  private next() {
    if (this.current) return;
    while (this.queue.length > 1 && Date.now() - this.queue[0].at > OLD_MS) this.queue.shift();
    const item = this.queue.shift();
    if (!item) return;
    const u = new SpeechSynthesisUtterance(item.text);
    u.lang = "en-US";
    this.current = u;
    const mine = (then: () => void) => () => {
      if (this.current === u) then();
    };
    const done = mine(() => {
      this.finish();
      this.next();
    });
    const failed = mine(() => {
      this.finish();
      window.speechSynthesis.cancel();
      // Once more (after a call, or coming back to the page), then admit it.
      if (item.retried) return this.onFail();
      this.queue.unshift({ ...item, retried: true });
      this.queue = this.queue.slice(-2).map((q) => ({ ...q, retried: true }));
      setTimeout(() => this.next(), 300);
    });
    u.onstart = mine(() => {
      this.onSpeaking();
      clearTimeout(this.timer);
      this.timer = setTimeout(mine(() => {
        window.speechSynthesis.cancel();
        done();
      }), END_MS);
    });
    u.onend = done;
    u.onerror = (e) => (e.error === "canceled" || e.error === "interrupted" ? done() : failed());
    this.timer = setTimeout(failed, START_MS);
    window.speechSynthesis.resume();
    window.speechSynthesis.speak(u);
  }
}

/** Spoken updates for the families' page, while it's on. What to say is in lib/basketball-announcer.ts. */
export function useGameSound(snapshot: AnnouncerSnapshot, receivedAt: number) {
  const [sound, setSound] = useState<SoundState>("off");
  const latest = useRef({ snapshot, receivedAt });
  latest.current = { snapshot, receivedAt };
  const announcer = useRef<Announcer | null>(null);
  const speaker = useRef<Speaker | null>(null);

  const stop = useCallback((to: SoundState) => {
    speaker.current?.stop();
    speaker.current = null;
    announcer.current = null;
    setSound(to);
  }, []);

  const start = () => {
    speaker.current?.stop();
    speaker.current = new Speaker(() => setSound("on"), () => stop("failed"));
    const { state, say } = turnOn(latest.current.snapshot, latest.current.receivedAt, Date.now());
    announcer.current = state;
    setSound("starting");
    speaker.current.say(say);
  };

  const active = sound === "starting" || sound === "on";
  useEffect(() => {
    if (!active) return;
    const look = setInterval(() => {
      if (!announcer.current) return;
      const { state, say } = announce(announcer.current, latest.current.snapshot, latest.current.receivedAt, Date.now());
      announcer.current = state;
      if (say) speaker.current?.say(say);
    }, 500);
    return () => clearInterval(look);
  }, [active]);

  // Leaving the page (or the link being turned off) stops it mid-sentence.
  useEffect(() => {
    const leave = () => speaker.current && stop("off");
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      speaker.current?.stop();
      speaker.current = null;
    };
  }, [stop]);

  return { sound, start, stop: () => stop("off") };
}
