import Link from "next/link";
import { LayoutDashboard, Building2, ShieldCheck, type LucideIcon } from "lucide-react";
import { signOutAction } from "@/lib/auth/actions";
import { ROLE_NAMES, type TeamRole } from "@/lib/platform/roles";
import { routes } from "@/lib/routes";

/** The dashboard's frame: the menu above the content on a phone, beside it on a desktop. */
export function PlatformFrame({ role, children }: { role: TeamRole; children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col gap-4 px-4 py-4 md:flex-row md:gap-8 md:py-8">
      <nav className="w-full shrink-0 md:w-48">
        <Link href={routes.platform} className="mb-1 block text-lg font-semibold">
          Printio Platform
        </Link>
        <p className="mb-4 text-xs text-[var(--color-muted)]">Signed in as {ROLE_NAMES[role]}</p>
        <ul className="flex flex-wrap gap-1 text-sm md:flex-col">
          <NavLink href={routes.platform} icon={LayoutDashboard}>
            All schools
          </NavLink>
          {role === "super_admin" && (
            <>
              <NavLink href={routes.platformNewOrganization} icon={Building2}>
                Add a school
              </NavLink>
              <NavLink href={routes.platformSuperAdmins} icon={ShieldCheck}>
                Team
              </NavLink>
            </>
          )}
        </ul>

        <div className="mt-4 flex flex-wrap gap-1 border-t border-[var(--color-border)] pt-4 text-sm md:mt-6 md:flex-col">
          <Link href={routes.start} className="block rounded-lg px-3 py-2 hover:bg-[var(--color-surface)]">
            Back to app
          </Link>
          <form action={signOutAction}>
            <button type="submit" className="block w-full rounded-lg px-3 py-2 text-left text-[var(--color-muted)] hover:bg-[var(--color-surface)]">
              Sign out
            </button>
          </form>
        </div>
      </nav>
      <main className="min-w-0 flex-1">{children}</main>
    </div>
  );
}

function NavLink({ href, icon: Icon, children }: { href: string; icon: LucideIcon; children: React.ReactNode }) {
  return (
    <li>
      <Link href={href} className="flex items-center gap-2 rounded-lg px-3 py-2 hover:bg-[var(--color-surface)]">
        <Icon className="h-4 w-4 shrink-0 text-[var(--color-muted)]" />
        <span className="min-w-0 flex-1">{children}</span>
      </Link>
    </li>
  );
}
