import { useLayoutEffect, useState } from "react";
import { useGetTeamSettings } from "@workspace/api-client-react";

const KEY = "lineuplab:court-dark";
const DEFAULT_PRIMARY = "220 85% 22%";

/** The team color ("H S% L%"), lightened until it stands out on a dark screen. */
function onDark(color: string | null | undefined): string {
  const [h, s, l] = (color?.match(/^(\d{1,3})\s+(\d{1,3})%\s+(\d{1,3})%$/) ?? DEFAULT_PRIMARY.match(/^(\d+) (\d+)% (\d+)%$/)!).slice(1).map(Number);
  return `${h} ${Math.min(s, 90)}% ${Math.max(l, 72)}%`;
}

/**
 * Dark mode for the court display only, remembered on this device. The class
 * goes on <html> so dialogs (which render outside the page) match, and comes
 * off when you leave.
 */
export function useCourtDark(): [boolean, (dark: boolean) => void] {
  const [dark, setDark] = useState(() => {
    try {
      return localStorage.getItem(KEY) === "1";
    } catch {
      return false;
    }
  });
  const { data } = useGetTeamSettings();
  const color = onDark(data?.primaryColor);
  useLayoutEffect(() => {
    if (!dark) return;
    const root = document.documentElement;
    root.classList.add("dark", "court-dark");
    root.style.setProperty("--court-primary", color);
    return () => {
      root.classList.remove("dark", "court-dark");
      root.style.removeProperty("--court-primary");
    };
  }, [dark, color]);
  return [
    dark,
    (next) => {
      setDark(next);
      try {
        localStorage.setItem(KEY, next ? "1" : "0");
      } catch {
        // storage unavailable: it still applies until the page closes
      }
    },
  ];
}
