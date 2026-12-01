/**
 * File: MessageAttachments.jsx
 * Purpose: Renders inline message images and downloadable document cards.
 * Responsibilities: Load protected images and manage attachment availability and downloads.
 */
import { useContext, useEffect, useRef, useState } from "react";
import { Download, FileText, X } from "lucide-react";
import { ThemeContext } from "../../../app/ThemeContext";
import { readAttachment } from "../services/attachmentService";

function ImagePreviewDialog({ url, fileName, onClose }) {
  const ref = useRef(null);
  const isDark = useContext(ThemeContext)?.isDark ?? true;
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog.open) dialog.showModal();
  }, []);
  const controlClass = "grid size-11 shrink-0 place-items-center rounded-xl hover:bg-slate-500/15 focus-visible:outline-2 focus-visible:outline-blue-500";
  return (
    <dialog ref={ref} aria-label={`Preview ${fileName}`} onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) ref.current.close(); }}
      className={`m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-4xl rounded-2xl border border-slate-500/30 p-0 backdrop:bg-black/65 ${isDark ? "bg-[#111d31] text-white" : "bg-white text-slate-900"}`}>
      <div className="p-2 sm:p-3">
        <div className="mb-2 flex items-center gap-1">
          <p className="min-w-0 flex-1 truncate px-2 text-sm font-semibold">{fileName}</p>
          <a href={url} download={fileName} className={controlClass} aria-label={`Download ${fileName}`}>
            <Download size={19} aria-hidden="true" />
          </a>
          <button type="button" onClick={() => ref.current.close()} className={controlClass} aria-label="Close image preview">
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <img src={url} alt={fileName} className="mx-auto block max-h-[70dvh] max-w-full object-contain" />
      </div>
    </dialog>
  );
}

function Attachment({ attachment, imageFrameClassName, canOpenImage, tileImage }) {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [missingId, setMissingId] = useState(null);
  const [viewerOpen, setViewerOpen] = useState(false);
  const downloadRef = useRef(null);
  const image = attachment.contentType?.startsWith("image/");
  const unavailable = attachment.isAvailable === false || missingId === attachment.id;
  useEffect(() => {
    if (!image || unavailable) return;
    const controller = new AbortController();
    let url;
    readAttachment(attachment.id, controller.signal).then(blob => {
      if (!controller.signal.aborted) { url = URL.createObjectURL(blob); setPreview(url); }
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (error.response?.status === 404) setMissingId(attachment.id);
      else setError("Image preview could not load.");
    });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [attachment.id, image, unavailable]);
  useEffect(() => () => downloadRef.current?.abort(), []);
  const download = async () => {
    if (unavailable || busy) return;
    const controller = new AbortController();
    downloadRef.current = controller; setBusy(true); setError("");
    try {
      const blob = await readAttachment(attachment.id, controller.signal);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = attachment.fileName;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error.response?.status === 404) setMissingId(attachment.id);
        else setError("Download failed. Please try again.");
      }
    }
    finally { if (!controller.signal.aborted) setBusy(false); }
  };
  if (image) {
    const imageElement = <img src={preview} alt={attachment.fileName || "Image attachment"}
      className={tileImage ? "block h-full w-full object-cover" : "mx-auto block h-auto max-h-64 w-auto max-w-full object-contain"} />;
    return <div className={imageFrameClassName}>
      {unavailable ? <p role="status" className="w-40 max-w-full px-2 py-1.5 text-xs">File unavailable. Please send it again.</p>
        : error ? <p role="alert" className="w-40 max-w-full px-2 py-1.5 text-xs">{error}</p>
        : preview ? canOpenImage ? <>
          <button type="button" aria-label={`Open ${attachment.fileName}`} aria-haspopup="dialog" onClick={() => setViewerOpen(true)}
            className="block h-full max-w-full cursor-zoom-in rounded focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-400">
            {imageElement}
          </button>
          {viewerOpen && <ImagePreviewDialog url={preview} fileName={attachment.fileName} onClose={() => setViewerOpen(false)} />}
        </> : imageElement
        : <p role="status" className="w-40 max-w-full px-2 py-1.5 text-xs">Loading image...</p>}
    </div>;
  }
  return <div className="mb-2 rounded-lg bg-black/10 p-2">
    <div className="flex items-center gap-2 text-sm"><FileText size={20} className="shrink-0" />
      <div className="min-w-0 flex-1"><div className="break-all">{attachment.fileName}</div><div className="text-xs opacity-75">{Math.ceil(attachment.fileSize / 1024)} KB</div></div>
      {!unavailable && <button type="button" disabled={busy} onClick={download} aria-label={`Download ${attachment.fileName}`} className="rounded-lg p-2 hover:bg-white/20"><Download size={18} /></button>}
    </div>{unavailable ? <p role="status" className="mt-1 text-xs">File unavailable. Please send it again.</p> : error && <p role="alert" className="text-xs">{error}</p>}
  </div>;
}
export default function MessageAttachments({ attachments, groupedImages = false, imageBorder, messageLayout = false }) {
  const imageFrameClassName = groupedImages ? undefined : "mb-2 w-fit max-w-full overflow-hidden rounded-lg border " + imageBorder;
  if (messageLayout) {
    // Only adjacent images go in a grid so mixed batches keep their send order.
    const runs = [];
    for (const attachment of attachments ?? []) {
      const isImage = attachment.contentType?.startsWith("image/");
      if (isImage && runs.at(-1)?.images) runs.at(-1).items.push(attachment);
      else runs.push({ images: isImage, items: [attachment] });
    }
    return runs.map(({ images, items }) => images && items.length > 1 ? (
      <div key={items[0].id} className={`mb-1 grid gap-1 ${items.length >= 5 ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2"}`}>
        {items.map((attachment) => (
          <Attachment key={attachment.id} attachment={attachment} canOpenImage tileImage
            imageFrameClassName="aspect-square min-w-0 overflow-hidden rounded-md bg-slate-500/10 [&>button]:w-full" />
        ))}
      </div>
    ) : <Attachment key={items[0].id} attachment={items[0]} imageFrameClassName={imageFrameClassName} canOpenImage />);
  }
  const items = (attachments ?? []).map(attachment =>
    <Attachment key={attachment.id} attachment={attachment} imageFrameClassName={imageFrameClassName} />);
  return groupedImages ? <div className="flex flex-col gap-1">{items}</div> : items;
}
