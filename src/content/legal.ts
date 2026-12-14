import { companyEmail, companyLegalName } from "./company";

type Policy = { title: string; description: string; sections: [string, string][] };

export const privacy: Policy = {
  title: "Privacy policy",
  description: "How we use your information on the website, in the Careers portal and during recruitment.",
  sections: [
    [
      "Who handles your information",
      `${companyLegalName} operates this website and the Careers portal. We collect information directly from you, from your use of these services and from recruitment staff who record decisions and verification results. Our registered office and contact details appear below.`,
    ],
    [
      "Enquiries and support",
      "We use your name, contact details, organisation, enquiry, support messages and any attachments to route your request, respond and keep a record of the issue. Please do not put identity documents, passwords, one-time codes or payment details in an enquiry.",
    ],
    [
      "Accounts and applications",
      "We use contact details, account credentials and verification codes to register you, verify access and protect your account. Your profile, location, CV, education, skills, experience, availability and application history help us assess suitability and contact you about recruitment. We keep a snapshot of your application, so editing your profile may not change an earlier submission.",
    ],
    [
      "Assessments and interviews",
      "We use answers, transcripts, timing, assessment results and session integrity events to evaluate applications. Automated tools may use job details, your skills, experience, education, profile summary and CV metadata to generate questions, score answers and prepare summaries for recruiter review. The camera preview in the AI pre-screen stays on your device. That feature does not record or upload video. Contact us if you need an accommodation or want a recruiter to review an assessment concern.",
    ],
    [
      "Verification and employment records",
      "When relevant to recruitment or onboarding, we may request identity, address and education documents, including PAN, Aadhaar or passport details. We use these to check information you supplied and prepare employment records. Use the designated portal fields. Ask recruitment about an alternative document or a masked copy before sharing an identifier if you have concerns. Do not send Aadhaar numbers by ordinary email.",
    ],
    [
      "Offer letters and signatures",
      "We process role, compensation, joining and reporting details to prepare offers, revisions, appointment letters and onboarding records. Offer emails may include compensation and joining details. When you accept, we record your decision, name, time and place of signing, the offer version and any signed PDF you upload. Authorised HR staff can retrieve these records. We also use the details you provide for employee ID cards and joining arrangements.",
    ],
    [
      "Browser storage and technical data",
      "We use session storage for sign-in tokens and return links. Local storage remembers your cookie choices until cleared or replaced. We may record the preference identifier, policy version, choices, time and signed-in account. Our infrastructure may process IP addresses, browser details and access logs for delivery, security and troubleshooting. Loading Google Fonts sends a request from your browser to Google.",
    ],
    [
      "Optional cookies",
      "Functional, analytics and marketing categories are optional. They cover convenience features, usage measurement and campaign measurement respectively. When you enable both analytics and marketing, public pages load Google Tag Manager. Google receives browser and network information when the script loads. Tags may use page visits, interactions and browser identifiers to measure usage and campaigns. We exclude the candidate and admin portals, Offer Studio and online application forms. You can reject optional cookies or change individual choices using Cookie Preferences below. Clearing browser storage may sign you out or prompt you to choose again. Changing a preference does not remove records already processed.",
    ],
    [
      "Your choices and consent",
      "We use information for the purposes described here, with your consent where required or as otherwise permitted by law. You may decline to provide information or withdraw consent by writing to us. Without necessary details we may be unable to verify your account, respond, assess an application or complete onboarding. Withdrawal applies going forward and does not prevent processing that the law requires or otherwise permits.",
    ],
    [
      "Who receives information",
      "Relevant recruitment, HR, support and technical staff may access information for their work. Providers of hosting, databases, private file storage, communications and assessment services may process information for us. We may disclose records to authorities when lawfully required. Where permission is required before disclosure, we must obtain it. External job sites and links have their own privacy notices.",
    ],
    [
      "Storage, transfers and security",
      "Providers may process information in India or abroad. Transfers are subject to applicable Indian restrictions. Where the sensitive personal data rules apply, a recipient must provide equivalent protection and the transfer must be necessary for the relevant contract or have your consent. We use sign-in checks, role-based access and restricted document downloads. Report unexpected account activity promptly.",
    ],
    [
      "How long records are needed",
      "Retention depends on the purpose of the record. Enquiries and support records may be needed until follow-up is complete. Applications, checks and assessments may be needed during recruitment and to address disputes. Accepted offers and joining records may become employment records. Legal, audit and security duties may require longer retention. You may ask how long a specific record is kept or request deletion.",
    ],
    [
      "Children",
      "The Careers portal is intended for adult applicants. If you are under 18, contact us before submitting any personal information. A parent or guardian can contact us to report information submitted by a child and request its removal.",
    ],
    [
      "Requests and grievances",
      `Email ${companyEmail} with the subject “Privacy grievance” or write to our registered office. Identify the account or request and explain what you want us to review, correct, update or erase. You can also ask about access, sharing, consent withdrawal or nomination where applicable. We may verify your identity. Do not include passwords or identity scans. Where the 2011 sensitive personal data rules apply, grievances must be addressed within one month of receipt.`,
    ],
    [
      "Indian privacy law",
      "The Information Technology Act, 2000 and the 2011 rules on reasonable security practices and sensitive personal data apply to the extent in force and relevant. The Digital Personal Data Protection Act, 2023 and Rules, 2025 take effect in stages. Their rights and duties apply from the respective commencement dates. When available under that framework, you may approach the Data Protection Board of India after exhausting the applicable grievance process. Other remedies available by law remain open.",
    ],
  ],
};

export const terms: Policy = {
  title: "Terms of use",
  description: "Conditions for using the SENZOFT website, Careers portal and online recruitment services.",
  sections: [
    [
      "Scope and eligibility",
      `${companyLegalName} operates these services. Please read these terms and the privacy policy before using an account or submitting information. To enter into an agreement, you must have legal capacity under applicable law. Only act for an organisation if you have authority to do so.`,
    ],
    [
      "Information and service agreements",
      "Website descriptions, examples and illustrative media explain our capabilities. They do not guarantee an outcome, vacancy or engagement. A separate agreement sets out the work, price and responsibilities for a client engagement. Specific agreed terms govern that engagement if they conflict with these website terms.",
    ],
    [
      "Accounts and acceptable use",
      "Use your own account, protect your password and verification codes, and report suspected misuse promptly. Do not impersonate someone else, submit forged records, access another person's data without authority, interfere with the service or bypass access controls. We may restrict access where reasonably necessary to protect users, investigate misuse or comply with law.",
    ],
    [
      "Recruitment and assessments",
      "Submit accurate, current information and only material you have permission to provide. Complete assessments yourself and follow the stated instructions. Applying, completing an assessment, receiving a selection update or submitting documents does not guarantee an offer. Contact recruitment if you need to correct a submission or request an accommodation.",
    ],
    [
      "Offers and acceptance",
      "Review the latest released letter, annexures, conditions and response deadline before deciding. Saving a private draft does not release an offer. Selecting Sign and accept offer or Upload and accept offer records your acceptance of the displayed version. Choosing a file alone does not accept it. You can download the letter for your records. A typed name records your decision and is not a claim of a certified digital signature. The agreed employment documents and applicable law govern employment.",
    ],
    [
      "Intellectual property and submissions",
      "SENZOFT and its licensors retain their rights in the website, software, names and materials. You may view the site, keep your own application and offer records, and use material as allowed by law. Obtain permission for other copying or redistribution. You retain your rights in submitted material and allow us to process it for the service you requested.",
    ],
    [
      "Availability and external services",
      "Service interruptions and errors can occur. If a technical issue affects an application or deadline, contact us promptly with the relevant reference and time. Third-party sites, including external recruitment services, have their own terms. Nothing here excludes liability or rights that cannot legally be excluded.",
    ],
    [
      "Indian law and disputes",
      "These terms are governed by Indian law, including the Indian Contract Act, 1872 and the Information Technology Act, 2000, as applicable. You may contact us first to seek a resolution. Courts, tribunals, consumer commissions and other authorities with jurisdiction under applicable law remain available. These terms do not restrict mandatory remedies or statutory filing rights.",
    ],
    [
      "Changes and contact",
      "We will post updates here with a revised date and seek fresh agreement or consent where legally required. Changes to these website terms do not by themselves amend an accepted offer or signed agreement. Use the contact details below for questions about these terms.",
    ],
  ],
};
