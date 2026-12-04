import { useEffect, useState } from "react";

/**
 * Display theme. "soleil" = high-contrast light theme for direct sunlight,
 * "nuit" = dark theme that preserves night vision. "auto" follows the sun at
 * the camp (Open-Meteo is_day), so the explorer never has to think about it.
 */

export type ThemeMode = "auto" | "soleil" | "nuit";
const KEY = "namib-theme";

export function useTheme(isDay: boolean | undefined) {
  const [mode, setMode] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem(KEY);
    return saved === "soleil" || saved === "nuit" ? saved : "auto";
  });
  const effective: Exclude<ThemeMode, "auto"> = mode === "auto" ? (isDay === false ? "nuit" : isDay ? "soleil" : "nuit") : mode;

  useEffect(() => {
    document.documentElement.dataset.theme = effective;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", effective === "soleil" ? "#f6f2ea" : "#0e0c0a");
  }, [effective]);

  const choose = (m: ThemeMode) => {
    setMode(m);
    localStorage.setItem(KEY, m);
  };
  return { mode, effective, choose };
}
