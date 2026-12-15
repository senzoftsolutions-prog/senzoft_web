import { ProfileGuide } from "./ProfileGuide";
import { useEffect, useState } from "react";
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Bell, BriefcaseBusiness, CalendarDays, FileText, LayoutDashboard, LogOut, Menu, UserRound, X } from "lucide-react";
import { PortalBrand } from "../components/ui/PortalBrand";
import { useCandidateAuth } from "./CandidateAuth";

const tabs = [
  ["/candidate/dashboard", "Overview", LayoutDashboard],
  ["/candidate/applications", "Applications", BriefcaseBusiness],
  ["/candidate/notifications", "Updates", Bell],
  ["/candidate/events", "Events", CalendarDays],
  ["/candidate/hr-documents", "HR documents", FileText],
  ["/candidate/documents", "Documents", FileText],
  ["/candidate/offers", "Offer letters", FileText],
  ["/candidate/profile", "Profile", UserRound],
] as const;

export function CandidateProtected() {
  const { user, loading } = useCandidateAuth();
  const location = useLocation();
  if (loading) return <div className="candidate-state" role="status">Checking your session…</div>;
  if (!user) return <Navigate to="/candidate/login" replace state={{ returnTo: location.pathname + location.search }} />;
  return <CandidateLayout />;
}

export function CandidateSupportLayout() {
  const { user, loading } = useCandidateAuth();
  if (loading) return <div className="candidate-state" role="status">Checking your session…</div>;
  return user ? <CandidateLayout /> : <Outlet />;
}

function CandidateLayout() {
  const { user, logout } = useCandidateAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, []);
  return <div className="candidate-shell candidate-portal-shell">
    <header className="candidate-topbar candidate-portal-topbar">
      <button className="candidate-icon candidate-portal-menu-toggle" aria-label={menuOpen ? "Close navigation" : "Open navigation"} aria-expanded={menuOpen} aria-controls="candidate-portal-navigation" onClick={() => setMenuOpen((open) => !open)}>{menuOpen ? <X /> : <Menu />}</button>
      <PortalBrand to="/candidate/dashboard" label="SENZOFT" />
      <div className="candidate-user">
        <NavLink className="candidate-careers-link" to="/careers/openings">Careers</NavLink>
        <NavLink className="candidate-btn secondary" to="/candidate/help" onClick={() => setMenuOpen(false)}>Help</NavLink>
        <NavLink className="candidate-notification-link" to="/candidate/notifications" onClick={() => setMenuOpen(false)} aria-label="Updates"><Bell /></NavLink>
        <span>{user?.first_name || user?.email}</span>
        <button className="candidate-icon" aria-label="Sign out" onClick={() => { logout(); navigate("/candidate/login", { replace: true }); }}><LogOut /></button>
      </div>
    </header>
    {menuOpen && <button className="candidate-portal-backdrop" aria-label="Close navigation" onClick={() => setMenuOpen(false)} />}
    <aside id="candidate-portal-navigation" className={`candidate-sidebar candidate-portal-sidebar${menuOpen ? " open" : ""}`} aria-label="Candidate navigation">
      <nav>
        {tabs.map(([to,text,Icon])=><NavLink key={to} to={to} onClick={() => setMenuOpen(false)} className={({isActive})=>isActive?"active":""}><Icon/><span>{text}</span></NavLink>)}
      </nav>
    </aside>
    <ProfileGuide />
    <main className="candidate-main candidate-portal-main"><Outlet /></main>
  </div>;
}
