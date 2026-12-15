import "./hiring-progress.css";

const stages = [
  ["Applied", "APPLIED"],
  ["Review", "TALENT_REVIEW", "AI_INTERVIEW_INVITED", "AI_INTERVIEW_IN_PROGRESS", "AI_INTERVIEW_COMPLETED"],
  ["Interviews", "SHORTLISTED", "TECHNICAL_INTERVIEW", "ROUND_2_SHORTLISTED", "HR_INTERVIEW"],
  ["Verification", "SELECTED", "DOCUMENTS_REQUESTED", "DOCUMENTS_SUBMITTED", "BACKGROUND_VERIFICATION", "BGV_COMPLETED"],
  ["Offer", "OFFER_ISSUED", "OFFER_ACCEPTED"],
  ["Joining", "JOINING_PROCESS", "JOINED"],
];

export function HiringProgress({ status }: { status: string }) {
  const current = stages.findIndex(([, ...values]) => values.includes(status));
  if (current < 0) return null;
  return <ol className="hiring-progress" aria-label="Hiring stages">
    {stages.map(([title], index) => (
      <li key={title} aria-current={index === current ? "step" : undefined}
        className={index <= current ? "reached" : ""}>
        <span>{String(index + 1).padStart(2, "0")}</span>{status === "JOINED" && index === current ? "Joined" : title}
      </li>
    ))}
  </ol>;
}
