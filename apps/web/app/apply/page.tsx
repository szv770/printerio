import type { Metadata } from "next";
import { displayFont } from "@/components/landing/landing-font";
import styles from "@/components/landing/landing.module.css";
import { formStamp } from "@/lib/apply/bot-check";
import { takingApplications } from "@/lib/apply/open";
import { ApplyFrame, NotOpen } from "./ApplyFrame";
import { ApplyForm } from "./ApplyForm";

export const metadata: Metadata = { title: "Apply for your school", description: "Ask for Printio at your school." };
// Whether the form is open, and the stamp inside it, are different on every visit.
export const dynamic = "force-dynamic";

export default async function ApplyPage() {
  const open = await takingApplications();
  return (
    <div className={`${styles.root} ${displayFont.variable} min-h-dvh`}>
      <ApplyFrame>
        {open ? (
          <ApplyForm stamp={formStamp()} />
        ) : (
          <NotOpen />
        )}
      </ApplyFrame>
    </div>
  );
}
