import { useState } from "react";
import { Download, Eye } from "lucide-react";

export function PrivateFileActions({ load, buttonClass, mimeType, disabled = false }: {
  load: (preview: boolean) => Promise<{ download_url: string }>;
  buttonClass: string;
  mimeType?: string;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canPreview = !mimeType || ["application/pdf", "image/jpeg", "image/png"].includes(mimeType);

  async function openFile(preview: boolean) {
    setError("");
    const tab = preview ? window.open("about:blank", "_blank") : null;
    if (preview && !tab) {
      setError("Allow pop-ups to view this document.");
      return;
    }
    if (tab) {
      tab.opener = null;
      tab.document.body.textContent = "Opening document?";
    }
    setBusy(true);
    try {
      const file = await load(preview);
      if (tab) tab.location.replace(file.download_url);
      else window.location.assign(file.download_url);
    } catch (reason) {
      tab?.close();
      setError(reason instanceof Error ? reason.message : "Unable to open this file.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="private-file-actions">
      {canPreview && <button type="button" className={buttonClass} disabled={busy || disabled} onClick={() => void openFile(true)}><Eye /> View file</button>}
      <button type="button" className={buttonClass} disabled={busy || disabled} onClick={() => void openFile(false)}><Download /> Download</button>
      {busy && <span role="status">Opening file?</span>}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
