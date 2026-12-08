import { isInputTray, isOutputTray, isSpecialMedia, type InputTray, type OutputTray, type SpecialMediaType } from "@/lib/print-choices";

/**
 * The advanced print options a job stored in print_jobs.finishing (jsonb), read defensively. Older rows have none of
 * these keys; an older cardstock job has only finishing.paperType = "cardstock".
 *
 *   finishing.mediaType   "cardstock" | "labels" | "transparency"   (absent = plain paper)  <- the name stamp reads this
 *   finishing.inputTray   "bypass" | "tray1".."tray4"                (absent = automatic)
 *   finishing.outputTray  "finisher" | "finisher-sub" | "separator" | "left" (absent = automatic)
 *   finishing.scaling     "actual"                                    (absent = fit to page)
 */
export interface JobAdvancedOptions {
  mediaType: SpecialMediaType | null;
  inputTray: InputTray | null;
  outputTray: OutputTray | null;
  scaling: "actual" | null;
}

export function readJobAdvancedOptions(finishing: unknown): JobAdvancedOptions {
  const f = (finishing && typeof finishing === "object" ? finishing : {}) as Record<string, unknown>;
  const mediaType = isSpecialMedia(f.mediaType) ? f.mediaType : f.paperType === "cardstock" ? "cardstock" : null;
  return {
    mediaType,
    inputTray: isInputTray(f.inputTray) ? f.inputTray : null,
    outputTray: isOutputTray(f.outputTray) ? f.outputTray : null,
    scaling: f.scaling === "actual" ? "actual" : null,
  };
}
