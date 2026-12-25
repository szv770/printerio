/**
 * Which step the tour is on, kept for this browser tab so a reload or a visit to another page does not lose it, and
 * whether this person has already answered the "Show me around" offer.
 */

const STEP_KEY = "printio:tour:step";
const seenKey = (userId: string) => `printio:onboarding:${userId}:done`;

const listeners = new Set<() => void>();
/** Used when the browser refuses storage, so the tour still works until the page is reloaded. */
const memory = new Map<string, string>();

function read(store: "sessionStorage" | "localStorage", key: string): string | null {
  try {
    return window[store].getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

function write(store: "sessionStorage" | "localStorage", key: string, value: string | null) {
  if (value === null) memory.delete(key);
  else memory.set(key, value);
  try {
    if (value === null) window[store].removeItem(key);
    else window[store].setItem(key, value);
  } catch {
    // memory above is the fallback
  }
  listeners.forEach((l) => l());
}

export function subscribeTour(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function readTourStep(): number | null {
  const n = Number.parseInt(read("sessionStorage", STEP_KEY) ?? "", 10);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export const setTourStep = (step: number) => write("sessionStorage", STEP_KEY, String(step));
export const endTour = () => write("sessionStorage", STEP_KEY, null);

export const tourAnswered = (userId: string) => read("localStorage", seenKey(userId)) !== null;
export const answerTourOffer = (userId: string) => write("localStorage", seenKey(userId), "1");

export function startTour(userId: string) {
  answerTourOffer(userId);
  setTourStep(0);
}
