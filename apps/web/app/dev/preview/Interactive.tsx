"use client";

import { useState } from "react";
import { SearchSelect, Segmented } from "@/components/ui";
import { paperSizeById, paperSizeMatches } from "@/lib/paper-catalog";

export function SegmentedDemo() {
  const [v, setV] = useState<"left" | "right">("left");
  return (
    <Segmented
      label="Binding side"
      value={v}
      onChange={setV}
      options={[
        { value: "left", label: "Left" },
        { value: "right", label: "Right" },
      ]}
    />
  );
}

export function PaperSizeDemo() {
  const [v, setV] = useState<"letter" | "tabloid">("letter");
  return (
    <SearchSelect
      label="Paper size"
      value={v}
      onChange={setV}
      options={(["letter", "tabloid"] as const).map((id) => ({ value: id, label: paperSizeById(id)!.label, detail: paperSizeById(id)!.detail }))}
      matches={(q, o) => paperSizeMatches(q, paperSizeById(o.value)!)}
      placeholder="Search: tabloid, ledger, 11x17..."
      emptyText="No paper size on this printer matches"
    />
  );
}
