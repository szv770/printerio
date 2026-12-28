"use client";

import { FONT_ROLES, type FontRole } from "@/lib/booklet/font-families";
import { ROLE_NAMES, type RoleOverrides, type RolePlan } from "@/lib/booklet/font-roles";
import { SELECT_CLASS } from "./parts";

export function FontSelect({ label, value, onChange, hint, children }: { label: string; value: string; onChange: (id: string) => void; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="block text-sm font-medium">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={SELECT_CLASS}>
        {children}
      </select>
      {hint && <span className="block text-[13px] text-[var(--color-muted)]">{hint}</span>}
    </label>
  );
}

/** The three jobs of one language (titles, body text, Rashi): what Printio picked, and a list to change each. */
export function RoleSelects({ heading, plan, overrides, onChange }: { heading: string; plan: RolePlan; overrides: RoleOverrides; onChange: (role: FontRole, value: string) => void }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{heading}</legend>
      {FONT_ROLES.map((role) => (
        <label key={role} className="block space-y-1">
          <span className="block text-[13px] text-[var(--color-muted)]">{ROLE_NAMES[role]}</span>
          <select value={overrides[role] ?? ""} onChange={(e) => onChange(role, e.target.value)} className={SELECT_CLASS}>
            <option value="">Automatic: {plan.auto[role].label}</option>
            {plan.options[role].map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      ))}
    </fieldset>
  );
}
