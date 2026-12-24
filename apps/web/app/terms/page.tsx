import type { Metadata } from "next";
import { LegalList, LegalPage, LegalSection } from "@/components/legal/LegalPage";
import { routes } from "@/lib/routes";

export const metadata: Metadata = { title: "Terms of Service" };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service">
      <p>
        These terms are an agreement between you and the operator of Printio, made by TachTach Screens (&quot;Printio&quot;, &quot;we&quot;, &quot;us&quot;). They cover
        the Printio website, the print server software, and printing to Printio from any device (together, the &quot;Service&quot;). By signing in to or
        using the Service, you agree to these terms and to the{" "}
        <a className="text-[var(--color-primary)] underline" href={routes.privacy}>Privacy Policy</a>. If you do not agree, do not use the Service.
      </p>

      <LegalSection title="1. Who may use Printio">
        <LegalList>
          <li>You need permission from an organization that uses Printio. Signing in does not by itself give you access.</li>
          <li>If you are under 18, you may use Printio only through your school or organization, and with a parent&apos;s or guardian&apos;s permission where the law requires it.</li>
          <li>If you accept for an organization, you confirm that you have the authority to do so, and &quot;you&quot; includes the organization.</li>
        </LegalList>
      </LegalSection>

      <LegalSection title="2. Your organization's responsibilities">
        <p>
          An organization that uses Printio is responsible for its members and what they do, its administrators, settings, printers, network, computers,
          paper, supplies and costs, its own backups, and following the laws that apply to it. That includes student privacy laws and getting any parental
          consent. It decides who has access and can see its members&apos; print activity and documents.
        </p>
      </LegalSection>

      <LegalSection title="3. Your account">
        <p>
          Give correct information, use your own name, and keep your account, devices and invites private. You are responsible for what is done through your account.
          Tell your administrator right away if you think someone else used it.
        </p>
      </LegalSection>

      <LegalSection title="4. What you may not do">
        <LegalList>
          <li>Print, upload or share anything illegal, harmful, harassing, or that you have no right to copy.</li>
          <li>Get around limits, approvals or security, or use someone else&apos;s account, documents or devices.</li>
          <li>Damage, overload, scan, copy, resell or reverse engineer the Service, or send harmful files, except where the law allows it.</li>
          <li>Use the Service for anything where a failure could cause injury, death or serious damage.</li>
          <li>Break the law or your organization&apos;s rules.</li>
        </LegalList>
      </LegalSection>

      <LegalSection title="5. Your documents">
        <p>
          Your documents stay yours. You give us and your organization permission to store, copy, convert, process, show and print them as needed to
          run, protect and support the Service. You confirm that you have the right to print them. We do not review documents as a rule, but we or your
          organization may refuse, hold or remove any document or job.
        </p>
      </LegalSection>

      <LegalSection title="6. Library and outside content">
        <p>
          The Service may offer texts, translations, links and files that belong to others. They stay the property of their owners and may have their
          own terms. We do not promise that they are correct, complete or available, and you are responsible for having the right to use them. If you
          believe something infringes your rights, tell the organization&apos;s administrator, who can reach us, and we will review it.
        </p>
      </LegalSection>

      <LegalSection title="7. Printing">
        <p>
          Printing depends on printers, networks, computers and software we do not control. Jobs may be late, lost, repeated, incomplete or printed
          incorrectly, and the status, page counts, costs and supply levels shown may be wrong. Check important prints yourself, and keep your own copy of every document. Printio is not a storage or backup
          service. Collect your pages promptly. We are not responsible for pages that others see or take.
        </p>
      </LegalSection>

      <LegalSection title="8. Changes, trial features and fees">
        <p>
          We may change, limit, suspend or end any part of the Service at any time. Some features are trials and may not work properly. If we charge
          for the Service in the future, we will tell the organization before any fee applies.
        </p>
      </LegalSection>

      <LegalSection title="9. Our property and your feedback">
        <p>
          The Service, its software, design and name belong to us or our licensors. We give you a limited, personal right to use it while these terms
          apply, which we can take back. If you send ideas or feedback, we may use them freely without owing you anything.
        </p>
      </LegalSection>

      <LegalSection title="10. Ending access">
        <p>
          You may stop using Printio at any time. We or your organization may suspend or end your access at any time, for any lawful reason, with or
          without notice. Documents and records may then be deleted. Sections that by their nature should continue, including sections 5, 7, 9 and 11
          to 15, still apply.
        </p>
      </LegalSection>

      <LegalSection title="11. No warranties">
        <p className="uppercase">
          The Service is provided &quot;as is&quot; and &quot;as available&quot;, at your own risk. To the fullest extent the law allows, we make no
          warranties of any kind, express, implied or by law, including merchantability, fitness for a particular purpose, title and
          non-infringement. We do not promise that the Service will be uninterrupted, secure, accurate or error-free, or that documents will not be lost.
        </p>
      </LegalSection>

      <LegalSection title="12. Limit of liability">
        <p className="uppercase">
          To the fullest extent the law allows, Printio, TachTach Screens, and their owners, staff, volunteers, contractors, suppliers and
          licensors are not liable for any indirect, incidental, special, consequential, exemplary or punitive damages, or for lost documents, data, profits, business,
          time, paper, supplies or equipment, however caused and even if we were told they could happen. Our total liability for all claims about
          the Service is limited to the greater of what you paid us for it in the 12 months before the claim, or 50 US dollars.
        </p>
        <p>Some places do not allow some of these limits. There, they apply as far as the law allows. Nothing in these terms limits liability that cannot be limited by law.</p>
      </LegalSection>

      <LegalSection title="13. Claims caused by your use">
        <p>
          To the extent the law allows, you will defend and reimburse Printio, TachTach Screens, and their owners, staff, volunteers and contractors for
          claims, losses and costs, including reasonable legal fees, that come from your documents, your use of the Service, or your breaking these
          terms, the law or someone else&apos;s rights. For a student, this applies to the organization and not to the student personally.
        </p>
      </LegalSection>

      <LegalSection title="14. Events outside our control">
        <p>We are not responsible for delays or failures caused by things outside our reasonable control, such as power, internet, equipment or provider failures, attacks, weather, or government action.</p>
      </LegalSection>

      <LegalSection title="15. Law and disputes">
        <p>
          Contact us first, through your organization&apos;s administrator, and give us 30 days to try to solve any problem. Florida law governs these
          terms, without its conflict of law rules, and disputes will be decided only in the state or federal courts in Miami-Dade County, Florida, unless
          the law where you live requires otherwise. To the extent the law allows, a claim must be started within one year after it arises, and each side may bring
          claims only for itself and not as part of a class or group.
        </p>
      </LegalSection>

      <LegalSection title="16. General">
        <p>
          We may update these terms. The date at the top shows the latest version, and using the Service after a change means you accept it. If part of these
          terms cannot be enforced, the rest still applies. If we do not enforce something, we may still do so later. We may transfer this agreement;
          you may not without our permission. These terms and the Privacy Policy are the whole agreement about the Service, unless an organization has signed a
          separate agreement with us, which then comes first.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
