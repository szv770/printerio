import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth/session";
import { needsWelcome } from "@/lib/auth/welcome";
import { routes } from "@/lib/routes";
import { WelcomeCard } from "./WelcomeCard";

export default async function WelcomePage() {
  const session = await getCurrentSession();
  if (!session) redirect(routes.login);
  if (!session.membership) redirect(routes.noAccess);
  if (!needsWelcome(session.membership)) redirect(routes.start);
  return <WelcomeCard suggestedName={session.profile.display_name ?? ""} />;
}
