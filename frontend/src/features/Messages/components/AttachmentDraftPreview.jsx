import { memo, useEffect, useRef } from "react";
import { FileText, Plus, X } from "lucide-react";
import { formatAttachmentSize } from "../hooks/useAttachmentDraft";

const statusLabels = {
  selected: "Ready", uploading: "Uploading…", uploaded: "Uploaded",
  failed: "Upload failed", cancelled: "Cancelled · ready to retry",
};
const buttonClass = "inline-flex min-h-9 items-center gap-1 rounded-lg px-2 hover:bg-blue-500/10 focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50";

const Thumbnail = memo(function Thumbnail({ file }) {
  const ref = useRef(null);
  useEffect(() => {
    const img = ref.current;
    if (!URL.createObjectURL) return undefined;
    const source = URL.createObjectURL(file);
    img.src = source;
    return () => { img.removeAttribute("src"); URL.revokeObjectURL(source); };
  }, [file]);
  return <img ref={ref} alt="" className="h-full w-full object-cover" />;
});

export default function AttachmentDraftPreview({ draft, canAdd, onAddMore, busy, isDark }) {
  const { capabilities, items, phase, unconfirmed, remove, discard, cancel } = draft;
  const showAddMore = capabilities && items.length < capabilities.maxAttachments;
  const uploaded = items.filter(({ status }) => status === "uploaded").length;
  const totalBytes = items.reduce((total, item) => total + item.file.size, 0);
  const progress = phase === "upload" ? `Uploading ${Math.min(uploaded + 1, items.length)} of ${items.length} files…`
    : phase === "cancelling" ? "Cancelling uploads…" : phase === "send" ? "Confirming message…" : "";
  const statusClass = isDark ? "text-red-300" : "text-red-700";

  return (
    <section aria-label="Selected attachments" className="mb-2 min-w-0 rounded-xl border border-slate-500/30 p-2 sm:p-3">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2 text-sm">
        <p className="font-semibold">{items.length} {items.length === 1 ? "file" : "files"} selected · {formatAttachmentSize(totalBytes)}</p>
        {phase === "upload" ? <button type="button" className={buttonClass} onClick={cancel}>Cancel upload</button>
          : <button type="button" className={buttonClass} disabled={busy} onClick={discard}>{unconfirmed ? "Discard batch" : "Remove all"}</button>}
      </div>
      <ul className="flex max-h-36 gap-2 overflow-auto px-0.5 py-1 sm:max-h-44" aria-label="Attachment previews">
        {items.map(({ key, file, image, status }) => (
          <li key={key} className="relative w-28 shrink-0 overflow-hidden rounded-lg border border-slate-500/30 sm:w-32">
            <div className="grid h-16 place-items-center overflow-hidden bg-slate-500/10 sm:h-20">
              {image ? <Thumbnail file={file} /> : <FileText size={25} aria-hidden="true" />}
            </div>
            {!busy && !unconfirmed && (
              <button type="button" aria-label={`Remove ${file.name}`} onClick={() => remove(key)}
                className="absolute right-1 top-1 grid size-8 place-items-center rounded-full bg-slate-950/80 text-white hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-blue-500">
                <X size={16} aria-hidden="true" />
              </button>
            )}
            <div className="space-y-0.5 p-1.5 text-xs">
              <p title={file.name} className="truncate font-medium">{file.name}</p>
              <p className={status === "failed" ? statusClass : "opacity-75"}>{formatAttachmentSize(file.size)} · {statusLabels[status]}</p>
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-x-2 text-sm">
        {showAddMore && (
          <button type="button" onClick={onAddMore} disabled={!canAdd} className={buttonClass}>
            <Plus size={16} aria-hidden="true" /> Add more files
          </button>
        )}
        <p role="status" className="text-xs opacity-80">{progress}</p>
      </div>
      {items.filter(({ error }) => error).map(({ key, file, error }) => (
        <p key={key} role="alert" className={`text-xs ${statusClass}`}>{file.name}: {error}</p>
      ))}
      {unconfirmed && !busy && <p className="text-xs opacity-80">Retry to confirm the same message. Check chat history before discarding it.</p>}
    </section>
  );
}
