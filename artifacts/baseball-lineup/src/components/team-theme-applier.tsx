import { useEffect, useLayoutEffect } from "react";
import { useGetTeamSettings } from "@workspace/api-client-react";
import { teamTheme } from "@/lib/team-theme";

const HSL_RE = /^\d{1,3}\s+\d{1,3}%\s+\d{1,3}%$/;

function applyVar(name: string, value: string | null | undefined) {
  if (value && HSL_RE.test(value)) {
    document.documentElement.style.setProperty(name, value);
  } else {
    document.documentElement.style.removeProperty(name);
  }
}

export function TeamThemeApplier() {
  const { data } = useGetTeamSettings();
  const primary = data?.primaryColor ?? null;
  const secondary = data?.secondaryColor ?? null;

  const basketball = data?.sport === "basketball";

  // Layout effect so the court display never paints in the wrong colors first.
  useLayoutEffect(() => {
    if (!basketball) return;
    const root = document.documentElement.style;
    const vars = Object.entries(teamTheme(primary, secondary));
    vars.forEach(([name, value]) => root.setProperty(name, value));
    return () => vars.forEach(([name]) => root.removeProperty(name));
  }, [basketball, primary, secondary]);

  useEffect(() => {
    if (basketball) return;
    applyVar("--primary", primary);
    applyVar("--ring", primary);
    applyVar("--accent", secondary);
    applyVar("--sidebar-primary", secondary);
    applyVar("--sidebar-ring", secondary);
    return () => {
      document.documentElement.style.removeProperty("--primary");
      document.documentElement.style.removeProperty("--ring");
      document.documentElement.style.removeProperty("--accent");
      document.documentElement.style.removeProperty("--sidebar-primary");
      document.documentElement.style.removeProperty("--sidebar-ring");
    };
  }, [basketball, primary, secondary]);

  return null;
}
