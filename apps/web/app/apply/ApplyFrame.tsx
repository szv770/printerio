import Link from "next/link";
import styles from "@/components/landing/landing.module.css";
import { routes } from "@/lib/routes";

/** The home page's header and one narrow column, for /apply. */
export function ApplyFrame({ children }: { children: React.ReactNode }) {
  return (
    <>
      <header className="mx-auto flex max-w-xl items-center justify-between px-4 py-4 sm:px-6">
        <Link href={routes.home} className={`${styles.display} py-2 text-xl font-extrabold`} aria-label="Printio home">
          Printio
        </Link>
      </header>
      <main className="mx-auto max-w-xl px-4 pt-4 pb-16 sm:px-6">{children}</main>
    </>
  );
}

export function NotOpen() {
  return (
    <>
      <h1 className={`${styles.display} text-3xl font-extrabold leading-tight`}>Not open yet</h1>
      <p className="mt-3 text-[var(--ink-2)]">We are not taking applications from new schools right now.</p>
      <p className="mt-6">
        <Link href={routes.home} className="inline-block py-2 underline">
          Back to the home page
        </Link>
      </p>
    </>
  );
}
