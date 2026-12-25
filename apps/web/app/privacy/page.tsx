import type { Metadata } from "next";
import { LegalList, LegalContact, LegalPage, LegalSection } from "@/components/legal/LegalPage";
import { routes } from "@/lib/routes";

export const metadata: Metadata = { title: "Privacy Policy" };

// Every statement here must stay true of the code. Adding a service, tracking or a new kind of data means updating this page.
export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy">
      <p>
        Printio (&quot;Printio&quot;, &quot;we&quot;, &quot;us&quot;) is a print management service made by TachTach Screens. This policy covers the Printio
        website, the print server software, and printing to Printio from a computer, phone or tablet (together, the &quot;Service&quot;). By using
        the Service you agree to this policy and to the <a className="text-[var(--color-primary)] underline" href={routes.terms}>Terms of Service</a>.
      </p>

      <LegalSection title="1. Your organization is in charge">
        <p>
          Schools and other organizations use Printio to run their own printing. Your organization decides who may join, what its administrators
          can see, and how long documents are kept. We handle its information on its behalf. Your organization&apos;s own policies also apply, and
          it is responsible for them.
        </p>
      </LegalSection>

      <LegalSection title="2. What we collect">
        <LegalList>
          <li><strong>Account:</strong> email address, display name, profile picture link if your sign-in provides one, organization, role, groups and print code.</li>
          <li><strong>Documents:</strong> the files you print, upload or import, copies made to print them, and items you save such as presets and fonts.</li>
          <li><strong>Print activity:</strong> file name, pages, copies, settings, printer, cost or allowance, times, approvals, results and errors.</li>
          <li><strong>Devices and technical information:</strong> connected devices, browser and system type, IP address, sign-in times, and security, error and activity logs.</li>
          <li><strong>Print server and printers:</strong> computer name, network addresses, software version, printer status and supplies.</li>
          <li><strong>What you tell us:</strong> messages and feedback, including when you ask for help.</li>
          <li>
            <strong>School applications:</strong> if you apply for your school, the school&apos;s name, your name, email, phone number if you give it, about
            how many people and printers there are, your note, and our own notes about the application. To stop misuse we also keep a scrambled form of
            your network address, not the address itself.
          </li>
          <li>
            <strong>Billing, if your organization has a paid plan:</strong> billing contact, plan and payment records. Card details go to a payment
            company, not to us.
          </li>
        </LegalList>
      </LegalSection>

      <LegalSection title="3. Signing in with Google">
        <p>
          If you sign in with Google, we receive your name, email address and profile picture, and use them only to sign you in and set up your
          account. We do not get access to your Gmail, Drive, contacts, calendar or anything else in your Google account, and we do not post to it. We
          do not sell this information, use it for advertising, or use it to train artificial intelligence models.
        </p>
      </LegalSection>

      <LegalSection title="4. How we use information">
        <LegalList>
          <li>To provide, maintain, troubleshoot and improve the Service, and to print what you send.</li>
          <li>To apply your organization&apos;s rules, limits, approvals and reports.</li>
          <li>To send sign-in emails and service messages, such as a notice that a print server is offline.</li>
          <li>To answer school applications, set up schools, and handle billing where it applies.</li>
          <li>
            To find and fix faults early. Automated tools, including artificial intelligence, may check technical information such as server status and
            kinds of errors. We do not give them your documents, file names or people&apos;s names for this.
          </li>
          <li>To keep the Service safe, prevent misuse, and enforce our terms.</li>
          <li>To follow the law and protect the rights, property and safety of people, organizations and the Service.</li>
          <li>To understand use in combined form that does not identify you.</li>
        </LegalList>
      </LegalSection>

      <LegalSection title="5. Who can see it">
        <LegalList>
          <li>
            <strong>Your organization.</strong> Its administrators and approvers can see its people, devices and print jobs, and can open documents
            sent in it, including from the print dialog. Do not print anything through Printio that you would not want them to see.
          </li>
          <li><strong>People near the printer.</strong> Printed pages can be seen or taken by others, and may carry your print code.</li>
          <li>
            <strong>Us.</strong> Our team sees basic numbers for each organization, such as whether its print server is online and how many jobs were printed or
            failed. Our support pages also show technical details, such as settings and logs, unless your organization&apos;s administrator turns that
            off. They show people or documents only after an administrator allows it, for up to 24 hours, and what
            our team opens or changes there is recorded for the administrator to see. Outside those pages, we may still access information, including
            documents, when reasonably needed to run, secure or fix the Service, or to follow the law.
          </li>
          <li>
            <strong>Service providers.</strong> Companies that supply hosting, databases, network security, backups, email delivery, sign-in, fault checking and
            payments, such as Supabase, Cloudflare, Google and our email provider. They may process information to provide those services. We may change providers.
          </li>
          <li><strong>Legal and safety reasons.</strong> When we believe in good faith that the law requires it, or that it is needed to prevent harm, fraud or misuse.</li>
          <li><strong>A change of ownership.</strong> If Printio is merged, sold, reorganized or moved to another operator, information may move with it, still protected as this policy says.</li>
          <li><strong>With permission.</strong> When you or your organization ask or agree.</li>
        </LegalList>
        <p>Other organizations using Printio cannot see yours. We do not sell personal information, and we do not show advertising.</p>
      </LegalSection>

      <LegalSection title="6. Students and children">
        <p>
          Students may use Printio only through their school or organization. The school is responsible for giving or getting any notice, permission or
          parental consent the law requires, and confirms that it has the authority to let its students use the Service. We use student information
          only to provide and protect the Service, never for advertising or to build a profile for any other purpose. A parent or guardian who wants to see, correct
          or delete a child&apos;s information should contact the school, and we will help the school respond. If we learn that we hold a child&apos;s
          information without the needed permission, we will delete it.
        </p>
      </LegalSection>

      <LegalSection title="7. Where it is kept and for how long">
        <p>
          Accounts and job records are kept with our database provider in the United States. Documents are kept mainly on a print server, a computer
          that may be at your organization, and some may be held by our storage provider. Documents are removed after the period your
          organization sets. Accounts, job records and logs may be kept longer, for reporting, security, disputes and legal duties. We keep
          school applications while we answer them and set up the school, and afterwards for our records; you can ask us to delete yours. Deleted
          information can stay in backups for up to about a year, and in logs for a time. If you use the Service from outside the United States, your information is processed
          in the United States.
        </p>
      </LegalSection>

      <LegalSection title="8. Cookies">
        <p>
          We use cookies and similar browser storage to keep you signed in, carry an invite through sign-in, and remember your choices. We do not use
          advertising cookies. If you block cookies, the Service may not work.
        </p>
      </LegalSection>

      <LegalSection title="9. Security">
        <p>
          We use reasonable measures to protect information, including encrypted connections and access limits. No system is completely secure, and
          we cannot guarantee that information will never be lost, seen or changed without permission. Keep your account and devices safe, and tell your
          administrator right away if something looks wrong. If a breach happens, we will give the notices the law requires.
        </p>
      </LegalSection>

      <LegalSection title="10. Your choices">
        <p>
          You can change your display name in your profile, remove devices, and delete documents from your own jobs. To see, correct, export or delete
          other information, ask your organization&apos;s administrator. If you applied for a school, email us. Depending on where you live, you may have more rights by law, and we will
          honor them. We may need to confirm who you are, and may keep what the law allows or requires.
        </p>
      </LegalSection>

      <LegalSection title="11. Other websites and services">
        <p>The Service can link to or fetch files from other websites. Their own policies apply, and we are not responsible for them.</p>
      </LegalSection>

      <LegalSection title="12. Changes and questions">
        <p>
          We may update this policy. The date at the top shows the latest version, and we will give extra notice of important changes where the law
          requires it. For questions or requests, contact your organization&apos;s Printio administrator or email <LegalContact />.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
