import { createPortal } from "react-dom";
import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import { apiRequest } from "../services/api/client";
import type { OfferTerms } from "./OfferLetter";

type DocumentPreview = { pdf: string };

export function TemplateOfferLetter({ letter, offerId, signedName, draft = false, downloadSlot }: { downloadSlot?: HTMLDivElement | null; letter: OfferTerms; offerId?: string; signedName?: string; draft?: boolean }) {
  const [result, setResult] = useState<{ key: string; document: DocumentPreview }>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [updating, setUpdating] = useState(true);
  const [pdfUrl, setPdfUrl] = useState("");
  const body = JSON.stringify(offerId ? { offer_id: offerId } : { letter, draft });
  const requestKey = `${body}:${signedName ?? ""}`;
  const document = result?.document;
  const current = result?.key === requestKey;
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setUpdating(true);
    setError("");
    const timer = window.setTimeout(() => { void apiRequest<DocumentPreview>("offer-document/", {
      method: "POST", signal: controller.signal, body,
    }).then(document => { if (active) setResult({ key: requestKey, document }); })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Could not prepare the offer letter."); })
      .finally(() => { if (active) setUpdating(false); }); }, 400);
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [body, requestKey, retry]);

  useEffect(() => {
    if (!document?.pdf) return;
    const bytes = Uint8Array.from(atob(document.pdf), character => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    setPdfUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [document]);

  const download = () => {
    if (!pdfUrl || !current || updating || draft || error) return;
    const anchor = window.document.createElement("a");
    anchor.href = pdfUrl;
    anchor.download = `Senzoft_Offer_Letter_${letter.name.replace(/[^\p{L}\p{N}_-]/gu, "_")}.pdf`;
    anchor.click();
  };

  const downloadButton = <button type="button" className={downloadSlot ? "offer-button" : "offer-button secondary"}
    onClick={download} disabled={!pdfUrl || !current || updating || draft || !!error}>
    <Download />{downloadSlot ? "Download offer" : "Download offer PDF"}
  </button>;

  return <>
    <div className="offer-print-actions">
      {downloadSlot ? createPortal(downloadButton, downloadSlot) : downloadButton}
      {document && (updating || !current) && <span role="status">Updating preview…</span>}
      {!document && !error && <p role="status">Preparing all 10 pages…</p>}
      {error && <p role="alert">{error} <button type="button" className="offer-button secondary" onClick={() => setRetry(value => value + 1)}>Retry</button></p>}
    </div>
    {pdfUrl && <article className="offer-letter" aria-busy={updating || !current} aria-label={`Offer letter for ${letter.name}`}>
      {current && !updating && !error && <a className="offer-mobile-preview offer-button secondary" href={pdfUrl} target="_blank" rel="noreferrer">Open full PDF preview</a>}
      <object className="offer-pdf-preview" data={`${pdfUrl}#view=FitH&toolbar=0`} type="application/pdf" aria-label="Offer letter PDF preview">
        <p><a href={pdfUrl} target="_blank" rel="noreferrer">Open offer preview in a new tab</a></p>
      </object>
    </article>}
  </>;
}
