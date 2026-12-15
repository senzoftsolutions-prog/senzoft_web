import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowRight, CheckCircle2, Circle, X } from "lucide-react";
import { getProfile } from "../services/api/candidate";

const sections = [
  ["Contact details", "name email phone location"],
  ["Addresses", "address_line1 city state postal_code country permanent_address_line1 permanent_city permanent_state permanent_postal_code permanent_country"],
  ["Identity", "aadhaar_number pan_number passport_number"],
  ["Education and skills", "education skills professional_summary"],
  ["Experience", "experience_type current_role years_of_experience relevant_years_experience relevant_experience_summary experience"],
  ["Resume", "resume"],
];
const labels: Record<string, string> = {
  resume: "Upload your latest resume", name: "Full name", phone: "Mobile number", email: "Contact email", address_line1: "Street address",
  permanent_address_line1: "Permanent street address", aadhaar_number: "Aadhaar number",
  pan_number: "PAN number", experience_type: "Experience level", experience: "Work history",
  relevant_years_experience: "Relevant years of experience",
};

export function fieldLabel(field: string) {
  return labels[field] || field.replaceAll("_", " ").replace(/^./, letter => letter.toUpperCase());
}

export function ProfileChecklist({ missing }: { missing: string[] }) {
  return <ul className="profile-checklist">
    {sections.map(([title, keys]) => {
      const items = keys.split(" ").filter(key => missing.includes(key));
      if (title === "Identity" && !items.length) return null;
      return <li key={title}>
        {items.length ? <Circle aria-hidden="true" /> : <CheckCircle2 className="done" aria-hidden="true" />}
        <div><strong>{title}</strong><span>{items.length ? items.map(fieldLabel).join(", ") : title === "Contact details" ? "Name, mobile number, email and location complete" : "Complete"}</span></div>
      </li>;
    })}
  </ul>;
}

export function ProfileGuide() {
  const { pathname } = useLocation();
  const [entry] = useState(pathname);
  const dialog = useRef<HTMLDialogElement>(null);
  const [missing, setMissing] = useState<string[]>([]);
  useEffect(() => {
    if (entry === "/candidate/profile") return;
    let active = true;
    getProfile().then(profile => {
      if (active) setMissing(profile.missing_application_fields);
    }).catch(() => { /* The dashboard and application page have their own retry controls. */ });
    return () => { active = false; };
  }, [entry]);
  useEffect(() => {
    if (missing.length && window.location.pathname === entry) dialog.current?.showModal();
  }, [missing, entry]);
  const job = pathname.match(/^\/candidate\/apply\/([^/]+)/)?.[1];
  const resumeOnly = missing.length === 1 && missing[0] === "resume";
  const query = new URLSearchParams({ step: resumeOnly ? "resume" : "edit" });
  if (job) query.set("apply", job);
  return <dialog ref={dialog} aria-labelledby="profile-guide-title" className="profile-guide">
    <button className="profile-guide-close" aria-label="Close guide" onClick={() => dialog.current?.close()}><X /></button>
    <p className="candidate-kicker">Welcome to the candidate portal</p>
    <h2 id="profile-guide-title">Complete your profile before applying</h2>
    <p>You can browse roles now. Update these details in Profile to submit an application.</p>
    <ProfileChecklist missing={missing} />
    <footer>
      <button className="candidate-btn secondary" onClick={() => dialog.current?.close()}>Later</button>
      <Link className="candidate-btn primary" to={`/candidate/profile?${query}`} onClick={() => dialog.current?.close()}>
        {resumeOnly ? "Upload resume" : "Complete profile"} <ArrowRight size={17} />
      </Link>
    </footer>
  </dialog>;
}
