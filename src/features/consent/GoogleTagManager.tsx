import { useLayoutEffect } from "react";
import { useLocation } from "react-router-dom";
import type { StoredConsent } from "./types";

const containerId = "GTM-WFR84PFL";
const privatePage = /^\/(admin|candidate|offer-app(?:\.html)?|careers\/apply)(?:\/|$)/i;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

function loadContainer() {
  if (document.getElementById(containerId)) return;
  const queue = window.dataLayer ??= [];
  window.gtag ??= function () {
    // eslint-disable-next-line prefer-rest-params -- gtag commands use the Arguments object rather than an array.
    queue.push(arguments);
  };
  window.gtag("consent", "default", {
    analytics_storage: "granted",
    ad_storage: "granted",
    ad_user_data: "denied",
    ad_personalization: "denied",
  });
  window.gtag("js", new Date());
  queue.push({ "gtm.start": Date.now(), event: "gtm.js" });
  const script = document.createElement("script");
  script.id = containerId;
  script.async = true;
  script.src = "https://www.googletagmanager.com/gtm.js?id=" + containerId;
  document.head.appendChild(script);
}

export function GoogleTagManager({ consent }: { consent: StoredConsent | null }) {
  const { pathname } = useLocation();
  const enabled = consent?.analytics === true && consent.marketing === true && !privatePage.test(pathname);
  useLayoutEffect(() => {
    if (enabled) {
      loadContainer();
    } else if (document.getElementById(containerId)) {
      // Removing a script element alone leaves its listeners running.
      window.gtag?.("consent", "update", {
        analytics_storage: "denied", ad_storage: "denied",
        ad_user_data: "denied", ad_personalization: "denied",
      });
      window.location.reload();
    }
  }, [enabled]);
  return null;
}
