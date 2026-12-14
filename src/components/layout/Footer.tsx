import { ArrowUpRight, Linkedin, Mail, MapPin, Phone } from "lucide-react";
import { Link } from "react-router-dom";
import { companyAddress, companyEmail, companyLegalName, companyLinkedIn, companyPhone, companyPhoneHref } from "../../content/company";
import { CookieSettingsButton } from "../../features/consent/CookieSettingsButton";

const socials = [
  { label: "LinkedIn", icon: <Linkedin size={19}/>, href: companyLinkedIn },
];

export function Footer() {
  return <footer className="enterprise-footer">
    <div className="container-shell footer-main footer-main-compact">
      <div className="footer-brand"><Link to="/" className="footer-logo-link" aria-label="SENZOFT home"><img className="footer-logo" src="/media/senzoftweblogo-transparent.webp" alt="SENZOFT Software Solutions Private Limited" width="2171" height="724"/></Link><p>{companyLegalName}<br /><small style={{ overflowWrap: "anywhere" }}>CIN: U62013TN2026PTC200833</small></p></div>
      <div className="footer-contact-details"><span className="footer-label">Contact</span><a href={`mailto:${companyEmail}`}><Mail size={18} aria-hidden="true" />{companyEmail}</a><a href={companyPhoneHref}><Phone size={18} aria-hidden="true" />{companyPhone}</a><address className="company-address"><MapPin size={18} aria-hidden="true"/><span>{companyAddress.line1}<br />{companyAddress.line2}<br />{companyAddress.line3}</span></address><Link to="/contact">Start a conversation <ArrowUpRight size={17}/></Link></div>
      <div className="footer-social-block"><span className="footer-label">Follow SENZOFT</span><div className="footer-socials">{socials.map(({label, icon, href}) => <a key={label} href={href} target="_blank" rel="noreferrer" aria-label={`SENZOFT on ${label}`}>{icon}</a>)}</div></div>
    </div>
    <div className="footer-legal"><div className="container-shell"><p>© {new Date().getFullYear()} SENZOFT</p><nav aria-label="Legal"><Link to="/privacy-policy">Privacy</Link><Link to="/terms-of-use">Terms</Link><Link to="/accessibility">Accessibility</Link><CookieSettingsButton /></nav></div></div>
  </footer>;
}
