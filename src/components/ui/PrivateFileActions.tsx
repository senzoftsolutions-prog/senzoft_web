import { useEffect, useId, useRef, useState } from "react";
import { Download, Eye, X } from "lucide-react";
import "./PrivateFileActions.css";

type FileLink = { download_url: string; download_mode?: string; file_name?: string };
type FilePreview = { url: string; name: string; image: boolean; temporary: boolean };
const previewTypes = new Set(["application/pdf", "image/jpeg", "image/png"]);

export function PrivateFileActions({ load, buttonClass, mimeType, disabled = false, previewLabel = "View file" }: {
  load: (preview: boolean) => Promise<FileLink>;
  buttonClass: string;
  mimeType?: string;
  disabled?: boolean;
  previewLabel?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<FilePreview | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const canPreview = !mimeType || previewTypes.has(mimeType);

  useEffect(() => {
    if (!preview) return;
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (preview.temporary) URL.revokeObjectURL(preview.url);
    };
  }, [preview]);

  async function openFile(view: boolean) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const file = await load(view);
      const name = file.file_name || "Document";
      let url = file.download_url;
      let type = mimeType || "";
      const temporary = file.download_mode === "blob";

      if (temporary) {
        const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
        if (!response.ok) throw new Error("The stored file could not be opened. Please try again.");
        const data = await response.blob();
        if (!data.size) throw new Error("The stored file is empty.");
        type = previewTypes.has(type) ? type : data.type;
        if (view && !previewTypes.has(type)) throw new Error("This file cannot be previewed. Use Download to open it.");
        url = URL.createObjectURL(data.type === type ? data : data.slice(0, data.size, type));
      }

      if (view) {
        setPreview({ url, name, image: type.startsWith("image/"), temporary });
      } else if (temporary) {
        const link = document.createElement("a");
        link.href = url;
        link.download = name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        window.location.assign(url);
      }
    } catch (reason) {
      setError(reason instanceof Error && reason.name !== "TimeoutError" && reason.message !== "Failed to fetch"
        ? reason.message
        : "The file could not be loaded. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="private-file-actions">
      {canPreview && <button type="button" className={buttonClass} disabled={busy || disabled} onClick={() => void openFile(true)}><Eye /> {previewLabel}</button>}
      <button type="button" className={buttonClass} disabled={busy || disabled} onClick={() => void openFile(false)}><Download /> Download</button>
      {busy && <span role="status">Opening file...</span>}
      {error && <span role="alert">{error}</span>}
      <dialog ref={dialogRef} className="private-file-viewer" aria-labelledby={titleId} onClose={() => setPreview(null)}>
        {preview && <>
          <header className="private-file-viewer-header">
            <h2 id={titleId}>{preview.name}</h2>
            <div>
              <a href={preview.url} target="_blank" rel="noreferrer">Open in new tab</a>
              {preview.temporary
                ? <a href={preview.url} download={preview.name}>Download</a>
                : <button type="button" disabled={busy} onClick={() => void openFile(false)}>Download</button>}
              <button type="button" aria-label="Close preview" onClick={() => dialogRef.current?.close()}><X size={20} /></button>
            </div>
          </header>
          {error && <p role="alert">{error}</p>}
          <div className="private-file-viewer-content">
            {preview.image ? <img src={preview.url} alt={preview.name} /> : <iframe src={preview.url} title={preview.name} />}
          </div>
        </>}
      </dialog>
    </div>
  );
}
