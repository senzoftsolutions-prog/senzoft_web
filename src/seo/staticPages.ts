import { services, industries } from "../content/content";
import { expandedIndustries } from "../content/industryExpansion";
import { insights } from "../content/insights";
import { technologies, caseStudies } from "../content/platform";
import { solutions, solutionUrl } from "../content/solutions";
import { privacy, terms } from "../content/legal";
import { BRAND_PAGE_METADATA as pages, HOME_DESCRIPTION, HOME_TITLE } from "./seo";

type Metadata = { title: string; description: string };
export const staticPages = new Map<string, Metadata>([
  ["/", { title: HOME_TITLE, description: HOME_DESCRIPTION }],
  ["/about", pages.about],
  ["/contact", pages.contact],
  ["/services", pages.services],
  ["/industries", pages.industries],
  ["/insights", pages.insights],
  ["/technology", pages.technology],
  ["/case-studies", pages.caseStudies],
  ["/careers", pages.careers],
  ["/careers/openings", pages.openings],
  ["/careers/life-at-senzoft", { title: "Life at Senzoft | Careers", description: "Explore how Senzoft teams collaborate, learn and grow." }],
  ["/careers/benefits", { title: "Benefits | Senzoft Careers", description: "Explore the working experiences highlighted in Senzoft careers." }],
  ["/careers/pathways/early-careers", { title: "Early Careers | SENZOFT Careers", description: "Build a foundation for a career in software and technology. Explore practical skills for engineering, analysis and quality roles." }],
  ["/careers/pathways/experienced-professionals", { title: "Experienced Professionals | SENZOFT Careers", description: "Explore career paths for experienced professionals who bring technical expertise and team leadership to Senzoft projects." }],
  ["/careers/pathways/internships", { title: "Internship Pathways | SENZOFT Careers", description: "Learn how internships at Senzoft work and how to register your interest in collaborative technology projects." }],
  ["/privacy-policy", { title: privacy.title + " | SENZOFT", description: privacy.description }],
  ["/terms-of-use", { title: terms.title + " | SENZOFT", description: terms.description }],
  ["/accessibility", { title: "Accessibility | SENZOFT", description: "Our commitment to inclusive digital experiences." }],
]);
for (const item of services) staticPages.set("/services/" + item.slug, item.seo);
for (const item of [...industries, ...expandedIndustries]) staticPages.set("/industries/" + item.slug, item.seo);
for (const item of insights) staticPages.set("/insights/" + item.slug, item.seo);
for (const item of technologies) staticPages.set("/technology/" + item.slug, { title: item.title + " | Technology | SENZOFT", description: item.summary });
for (const item of caseStudies) staticPages.set("/case-studies/" + item.slug, { title: item.title + " | Case Study | SENZOFT", description: item.summary });
for (const item of solutions) staticPages.set(solutionUrl(item), { title: item.title + " | SENZOFT", description: item.summary });
