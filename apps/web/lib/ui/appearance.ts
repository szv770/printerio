/**
 * Look settings on this device (design plan): Light / Dark / Same as phone, and Larger text. Kept in the browser
 * (localStorage), not the account: a shared office PC and a teacher's phone can each look their own way, and the
 * tiny boot script below applies it before the first paint, so there is no white flash and pages stay static.
 */
export type ThemeChoice = "system" | "light" | "dark";
export type TextChoice = "normal" | "large";

export const THEME_KEY = "printio.theme";
export const TEXT_KEY = "printio.text";

export function parseTheme(v: unknown): ThemeChoice {
  return v === "light" || v === "dark" ? v : "system";
}
export function parseText(v: unknown): TextChoice {
  return v === "large" ? "large" : "normal";
}

/** Runs inline in <head> before anything paints. Plain ES5, never throws (storage can be blocked). */
export const APPEARANCE_BOOT_SCRIPT = `(function(){try{var d=document.documentElement,t=localStorage.getItem("${THEME_KEY}"),x=localStorage.getItem("${TEXT_KEY}");if(t==="light"||t==="dark")d.setAttribute("data-theme",t);if(x==="large")d.setAttribute("data-text","large");}catch(e){}})();`;

/** Saves and applies at once (no reload). */
export function applyAppearance(theme: ThemeChoice, text: TextChoice, doc: Document = document, storage: Storage | null = safeStorage()) {
  const root = doc.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
  if (text === "large") root.setAttribute("data-text", "large");
  else root.removeAttribute("data-text");
  try {
    if (theme === "system") storage?.removeItem(THEME_KEY);
    else storage?.setItem(THEME_KEY, theme);
    if (text === "large") storage?.setItem(TEXT_KEY, "large");
    else storage?.removeItem(TEXT_KEY);
  } catch {
    /* storage blocked: it still applies for this visit */
  }
}

export function readAppearance(storage: Storage | null = safeStorage()): { theme: ThemeChoice; text: TextChoice } {
  try {
    return { theme: parseTheme(storage?.getItem(THEME_KEY)), text: parseText(storage?.getItem(TEXT_KEY)) };
  } catch {
    return { theme: "system", text: "normal" };
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
