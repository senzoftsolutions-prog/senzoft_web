import { companyAddress, companyEmail, companyGoogleProfile, companyLegalName, companyLinkedIn, companyPhone, companyPhoneHref } from "../content/company";

export const SITE_URL = "https://www.senzoft.com";
export const SITE_NAME = "SENZOFT";
export const HOME_TITLE = "Senzoft Software Solutions | IT Services in Chennai";
export const HOME_DESCRIPTION = `${companyLegalName} builds custom software and provides cloud, data engineering, IT consulting and managed services in Chennai, India.`;
export const BRAND_PAGE_METADATA = {
  services: { title: "Software Engineering, Cloud and IT Services | SENZOFT", description: "Explore Senzoft services for custom software development, application modernization, cloud infrastructure, data engineering and managed IT." },
  industries: { title: "Industries We Serve | SENZOFT", description: "Explore how Senzoft adapts software, cloud and data services to the workflows, customer needs and regulations of different industries." },
  careers: { title: "Careers at Senzoft | Technology Jobs and Internships", description: "Browse open positions at Senzoft, learn about our teams and explore career paths for graduates, interns and experienced professionals." },
  openings: { title: "Current Job Openings | SENZOFT Careers", description: "Find current job openings at Senzoft. Review role requirements, experience and locations, then apply online." },
  insights: { title: "Software Engineering, Cloud and AI Insights | SENZOFT", description: "Read practical perspectives from Senzoft on AI adoption, application modernization, cloud infrastructure and software quality." },
  technology: { title: "Technology and Engineering Platforms | SENZOFT", description: "Explore the technologies Senzoft uses to build applications, modernize infrastructure and manage data." },
  caseStudies: { title: "Technology Case Studies | SENZOFT", description: "Explore Senzoft case studies covering business challenges, technology choices and delivery outcomes." },
  about: {
    title: `About ${companyLegalName}`,
    description: `Learn how ${companyLegalName} delivers technology consulting, software engineering and managed IT services from Chennai.`,
  },
  contact: {
    title: `Contact ${companyLegalName} in Chennai`,
    description: `Contact ${companyLegalName} in Chennai for software engineering and technology consulting. Call ${companyPhone} or email ${companyEmail}.`,
  },
} as const;
export const DEFAULT_SOCIAL_IMAGE = "/media/senzoft-full-lockup-transparent.png";
export const DEFAULT_SOCIAL_IMAGE_WIDTH = "2172";
export const DEFAULT_SOCIAL_IMAGE_HEIGHT = "724";
export const DEFAULT_SOCIAL_IMAGE_ALT = "SENZOFT — Ideas to Impact";

const privateRoutePatterns = [
  /^\/login(?:\/|$)/,
  /^\/register(?:\/|$)/,
  /^\/account(?:\/|$)/,
  /^\/profile(?:\/|$)/,
  /^\/applications(?:\/|$)/,
  /^\/interviews(?:\/|$)/,
  /^\/documents(?:\/|$)/,
  /^\/admin(?:\/|$)/,
  /^\/candidate(?:\/|$)/,
  /^\/careers\/apply(?:\/|$)/,
];

export type BreadcrumbItem = {
  name: string;
  path: string;
};

const routeLabels: Record<string, string> = {
  services: "Services",
  industries: "Industries",
  insights: "Insights",
  technology: "Technology",
  solutions: "Solutions",
  "case-studies": "Case Studies",
  about: "About",
  careers: "Careers",
  openings: "Openings",
  apply: "Apply",
  pathways: "Career Pathways",
  "life-at-senzoft": "Life at SENZOFT",
  benefits: "Benefits",
  contact: "Contact",
  search: "Search",
  "privacy-policy": "Privacy Policy",
  "terms-of-use": "Terms of Use",
  accessibility: "Accessibility",
};

export function absoluteUrl(path = "/") {
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path === "/" ? "/" : `/${path.replace(/^\/+|\/+$/g, "")}`;
  return `${SITE_URL}${normalized}`;
}

export function canonicalPath(pathname: string) {
  const clean = pathname.split(/[?#]/, 1)[0].replace(/\/+$/g, "");
  return clean || "/";
}

export function isNoIndexPath(pathname: string) {
  const path = canonicalPath(pathname).toLowerCase();
  return path === "/search" || privateRoutePatterns.some((pattern) => pattern.test(path));
}

export function titleFromSlug(slug: string) {
  return routeLabels[slug] ?? slug
    .split("-")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function buildBreadcrumbs(pathname: string): BreadcrumbItem[] {
  const parts = canonicalPath(pathname).split("/").filter(Boolean);
  const items: BreadcrumbItem[] = [{ name: "Home", path: "/" }];

  parts.forEach((part, index) => {
    items.push({
      name: titleFromSlug(part),
      path: `/${parts.slice(0, index + 1).join("/")}`,
    });
  });

  return items;
}

export function breadcrumbSchema(items: BreadcrumbItem[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  };
}

export const organizationId = `${absoluteUrl()}#organization`;

export function organizationSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": organizationId,
    name: SITE_NAME,
    legalName: companyLegalName,
    alternateName: "Senzoft Software Solutions",
    url: absoluteUrl(),
    description: HOME_DESCRIPTION,
    logo: absoluteUrl(DEFAULT_SOCIAL_IMAGE),
    email: companyEmail,
    telephone: companyPhoneHref.slice("tel:".length),
    address: {
      "@type": "PostalAddress",
      streetAddress: `${companyAddress.line1}, ${companyAddress.line2}`,
      addressLocality: "Chennai",
      addressRegion: "Tamil Nadu",
      postalCode: "600044",
      addressCountry: "IN",
    },
    sameAs: [companyLinkedIn, companyGoogleProfile],
  };
}

export function homePageSchemas() {
  return [
    organizationSchema(),
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      "@id": `${absoluteUrl()}#website`,
      url: absoluteUrl(),
      name: SITE_NAME,
      alternateName: ["Senzoft Software Solutions", companyLegalName],
      publisher: { "@id": organizationId },
    },
  ];
}
