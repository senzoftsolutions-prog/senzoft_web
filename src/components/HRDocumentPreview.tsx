import { useEffect, useState } from "react";
import { apiRequest } from "../services/api/client";
import { downloadDocument, type HRDocument, type PDFPreview } from "../services/api/hrDocuments";

export function HRDocumentPreview({ record }: { record: HRDocument }) {
  const [preview, setPreview] = useState<PDFPreview>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setPreview(undefined); setError("");
    void apiRequest<PDFPreview>(`hr-documents/${record.id}/?preview=1`).then(data => { if (active) setPreview(data); })
      .catch(reason => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [record, retry]);
  return <div>
    <div className="offer-print-actions"><button className="offer-button secondary" disabled={!preview} onClick={() => preview && downloadDocument(preview.pdf, `${record.kind}_${record.candidate_name}`)}>Download PDF</button></div>
    {error ? <p role="alert">{error} <button onClick={() => setRetry(value => value + 1)}>Retry</button></p> : !preview && <p role="status">Preparing document…</p>}
    {preview && <article className="offer-letter">{preview.pages.map((source, index) => <section className="offer-policy-page" key={index}><img src={source} alt={`${record.kind} page ${index + 1}`} /></section>)}</article>}
  </div>;
}
