import { NavLink } from "react-router-dom";
import { FileText, History, Check, CalendarDays, CreditCard, FilePenLine } from "lucide-react";

const sections = [
  ["created-offers", "Created Offers", History], ["signed-offers", "Signed Offers", Check],
  ["onboarding", "Onboarding Confirmation", CalendarDays], ["id-cards", "ID Cards", CreditCard],
  ["create-appointment", "Create Appointment", FilePenLine],
  ["created-appointments", "Created Appointments", History], ["signed-appointments", "Signed Appointments", Check],
] as const;

export function OfferNavigation({ creating = false, createdCount }: { creating?: boolean; createdCount?: number }) {
  return <nav className="offer-workspace-links" aria-label="HR workspace">
    <NavLink to="/offer-app" className={creating ? "offer-button" : ""}><FileText />Create Offer</NavLink>
    {sections.map(([path, label, Icon]) => <NavLink key={path} to={`/offer-app/workflows/${path}`} className={({ isActive }) => isActive ? "offer-button" : ""}><Icon />{label}{path === "created-offers" && createdCount !== undefined && <span className="created-count">{createdCount}</span>}</NavLink>)}
  </nav>;
}
