import { notFound, redirect } from "next/navigation";
import { OrganizerPanel, type OrganizerSection } from "../../../../components/skyline/organizer-panel";

const sections: OrganizerSection[] = ["settings", "teams", "stations", "access"];

export default async function Page({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (section === "events") redirect("/admin/lobby/settings");
  if (!sections.includes(section as OrganizerSection)) notFound();
  return <OrganizerPanel section={section as OrganizerSection} />;
}
