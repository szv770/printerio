import { applySetupFacts, isSetupComplete, type SetupStep } from "@/lib/admin-setup-checklist";
import { loadSetupFacts } from "@/lib/admin-setup-facts";
import { SetupCardView } from "./SetupCardView";

/** First-run checklist, shown only while required setup is unfinished. */
export async function SetupCard({ steps }: { steps: SetupStep[] }) {
  const all = applySetupFacts(steps, await loadSetupFacts());
  return isSetupComplete(all) ? null : <SetupCardView steps={all} />;
}
