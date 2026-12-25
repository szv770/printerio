import { routes } from "@/lib/routes";

/** What the member's "Get started" list ticks itself from. All real data; nothing new is stored. */
export interface GetStartedFacts {
  /** The person has at least one print job. */
  hasPrinted: boolean;
  /** One of their phones or computers has printed. */
  devicePrinted: boolean;
  /** There is a printer they may use. */
  printerReady: boolean;
}

export function getStartedItems(facts: GetStartedFacts) {
  return [
    { id: "print", title: "Print something", href: routes.print, done: facts.hasPrinted },
    { id: "device", title: "Print from your phone or computer", href: routes.devices, done: facts.devicePrinted },
  ];
}

export function getStartedDone(facts: GetStartedFacts): boolean {
  return getStartedItems(facts).every((item) => item.done);
}
