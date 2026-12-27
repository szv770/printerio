// What apps/web/lib/job-failure.ts takes from "@printio/shared", without the rest of that package (and its
// dependencies). wrangler.jsonc ("alias"), tsconfig.json ("paths") and test/register.mjs point the name here.
export { WAITING_UNAVAILABLE_TEXT } from "../../../packages/shared/src/waiting.ts";
export { parseMayHavePrinted } from "../../../packages/shared/src/print-once.ts";
export { parsePrinterErrorMarker, printerErrorDetail } from "../../../packages/shared/src/pjl-ustatus.ts";
