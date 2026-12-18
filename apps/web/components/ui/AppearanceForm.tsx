"use client";

import { useEffect, useState } from "react";
import { Segmented } from "@/components/ui";
import { applyAppearance, readAppearance, type TextChoice, type ThemeChoice } from "@/lib/ui/appearance";

/** Light / Dark / Same as phone, and Larger text, for THIS device. Changes apply at once. */
export function AppearanceForm() {
  const [theme, setTheme] = useState<ThemeChoice>("system");
  const [text, setText] = useState<TextChoice>("normal");

  // Read after mount: the stored choice is browser-only, and reading it during render would not match the server HTML.
  useEffect(() => {
    const t = setTimeout(() => {
      const a = readAppearance();
      setTheme(a.theme);
      setText(a.text);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-base font-semibold">Look</h2>
        <p className="mt-0.5 text-[13px] text-[var(--color-muted)]">For this device only.</p>
      </div>
      <Segmented<ThemeChoice>
        label="Colours"
        value={theme}
        onChange={(v) => {
          setTheme(v);
          applyAppearance(v, text);
        }}
        options={[
          { value: "system", label: "Same as phone" },
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" },
        ]}
      />
      <Segmented<TextChoice>
        label="Text size"
        value={text}
        onChange={(v) => {
          setText(v);
          applyAppearance(theme, v);
        }}
        options={[
          { value: "normal", label: "Normal" },
          { value: "large", label: "Larger" },
        ]}
      />
    </div>
  );
}
