import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { Link } from "wouter";
import { RotateCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const LONG = 1180;
const SHORT = 820;
const BAR = 52;
/** Safari's status, address and tab strip on an iPad: the room a real iPad leaves the page. */
const SAFARI = 74;
const EDGE = 14;

/**
 * The Court Display at iPad size on a computer, shrunk to fit the window. It's
 * the real display in a frame of its own, so layouts and dialogs size
 * themselves for an iPad and every change is saved to the game.
 */
export function IpadView({ gameId }: { gameId: string }) {
  const [upright, setUpright] = useState(false);
  const [win, setWin] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const onResize = () => setWin({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const w = upright ? SHORT : LONG;
  const h = (upright ? LONG : SHORT) - SAFARI;
  const scale = Math.min(1, (win.w - EDGE * 2) / w, (win.h - BAR - EDGE * 2) / h);
  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-neutral-800 text-white">
      <div className="flex shrink-0 items-center justify-between gap-2 px-3" style={{ height: BAR }}>
        <span className="truncate text-sm font-semibold">iPad view<span className="hidden font-normal opacity-80 sm:inline"> · changes save to the game</span></span>
        <span className="flex gap-2">
          <Button size="sm" variant="secondary" className="gap-1" onClick={() => setUpright(!upright)}><RotateCw className="h-4 w-4" /> Turn</Button>
          <Link href={`/games/${gameId}/display`}>
            <Button size="sm" variant="secondary" className="gap-1"><X className="h-4 w-4" /> Close iPad view</Button>
          </Link>
        </span>
      </div>
      <div className="flex flex-1 items-center justify-center">
        <div className="overflow-hidden rounded-xl ring-8 ring-black" style={{ width: w * scale, height: h * scale }}>
          <iframe
            title="Court Display at iPad size"
            src={`${BASE}/games/${gameId}/display?frame=ipad`}
            allow="autoplay"
            className="border-0 bg-white"
            style={{ width: w, height: h, transform: `scale(${scale})`, transformOrigin: "0 0" }}
          />
        </div>
      </div>
    </div>
  );
}

/** Inside the frame: links (Exit, Bench Sheet) open in the whole window, not in the iPad. */
export function InIpadFrame({ children }: { children: ReactNode }) {
  const leave = (e: MouseEvent) => {
    const link = (e.target as Element).closest?.("a[href]") as HTMLAnchorElement | null;
    if (!link) return;
    e.preventDefault();
    e.stopPropagation();
    (window.top ?? window).location.assign(link.href);
  };
  return <div className="contents" onClickCapture={leave}>{children}</div>;
}
