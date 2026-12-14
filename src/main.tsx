// Dispatch before loading the public site's router and styles. This also handles
// hosts that return index.html for an offer-workspace deep link.
if (/^\/offer-app(?:\/|\.html$|$)/.test(window.location.pathname)) {
  void import("./offers/main");
} else {
  void import("./site-main");
}

export {};
