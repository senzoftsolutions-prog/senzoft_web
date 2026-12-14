import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { LogOut } from "lucide-react";
import { useAdminAuth } from "../AdminAuth";

const workspace = "/offer-app";
type InstallEvent = Event & { prompt: () => Promise<unknown> };

export function InstallOfferApp() {
  const [install, setInstall] = useState<InstallEvent>();
  useEffect(() => {
    const existingManifest = document.querySelector('link[rel="manifest"]');
    const manifest = existingManifest ? null : document.createElement("link");
    if (manifest) {
      manifest.rel = "manifest";
      manifest.href = "/offer-app.webmanifest";
      document.head.appendChild(manifest);
    }
    const handleInstall = (event: Event) => { event.preventDefault(); setInstall(event as InstallEvent); };
    window.addEventListener("beforeinstallprompt", handleInstall);
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/offer-app-sw.js", { scope: workspace }).catch(() => {});
    }
    return () => { manifest?.remove(); window.removeEventListener("beforeinstallprompt", handleInstall); };
  }, []);
  if (window.matchMedia("(display-mode: standalone)").matches) return null;
  return install
    ? <button className="offer-button secondary" onClick={() => { void install.prompt(); setInstall(undefined); }}>Install app</button>
    : <details className="offer-install-help"><summary>Install app</summary><p>Use the browser’s install option. On iPhone or iPad, open in Safari, tap Share, then Add to Home Screen.</p></details>;
}

export function OfferStudioHeader() {
  const { logout } = useAdminAuth();
  return <header className="offer-toolbar">
    <Link className="studio-brand" to={workspace}>
      <img src="/offer-app-192.png" alt="" />
      <div><span>Senzoft &middot; HR Operations</span><h1>HR Letter Studio</h1></div>
    </Link>
    <div className="offer-toolbar-actions">
      <InstallOfferApp />
      <button className="offer-button secondary" onClick={logout}><LogOut size={17} />Sign out</button>
    </div>
  </header>;
}
