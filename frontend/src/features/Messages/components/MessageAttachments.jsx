/**
 * File: MessageAttachments.jsx
 * Purpose: Renders inline message images and downloadable document cards.
 * Responsibilities: Load protected images and manage attachment availability and downloads.
 */
import { useContext, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, FileText, Image, LoaderCircle, X } from "lucide-react";
import { ThemeContext } from "../../../app/ThemeContext";
import { formatAttachmentSize } from "../hooks/useAttachmentDraft";
import { readAttachment } from "../services/attachmentService";

function useImagePreview(attachment, enabled, onProgress) {
  const [result, setResult] = useState(null);
  const { id, isAvailable } = attachment;
  useEffect(() => {
    if (!enabled || isAvailable === false) return;
    const controller = new AbortController();
    let url;
    const download = onProgress
      ? readAttachment(id, controller.signal, ({ loaded, total }) => {
        if (!controller.signal.aborted) onProgress({ loaded, total });
      })
      : readAttachment(id, controller.signal);
    download.then((blob) => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setResult({ url });
    }).catch((error) => {
      if (!controller.signal.aborted) setResult({ missing: error.response?.status === 404 });
    });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [id, isAvailable, enabled, onProgress]);
  return isAvailable === false ? { missing: true } : result;
}

const viewerControlClass = "grid size-11 shrink-0 place-items-center rounded-xl hover:bg-slate-500/15 focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-35";

function ImagePreviewContent({ attachment, previewUrl, close }) {
  const result = useImagePreview(attachment, !previewUrl);
  const url = attachment.isAvailable !== false && (previewUrl || result?.url);
  const { fileName } = attachment;
  return (
    <>
      <div className="mb-2 flex items-center gap-1">
        <p className="min-w-0 flex-1 truncate px-2 text-sm font-semibold">{fileName}</p>
        {url && <a href={url} download={fileName} className={viewerControlClass} aria-label={`Download ${fileName}`}>
          <Download size={19} aria-hidden="true" />
        </a>}
        <button type="button" onClick={close} className={viewerControlClass} aria-label="Close image preview">
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      {url ? <img src={url} alt={fileName} className="mx-auto block max-h-[65dvh] max-w-full object-contain" />
        : <p role="status" className="py-10 text-center text-sm">{result?.missing ? "Image unavailable." : result ? "Image could not load." : "Loading image…"}</p>}
    </>
  );
}

function ImagePreviewDialog({ attachment, previewUrl, onClose, navigation }) {
  const ref = useRef(null);
  const isDark = useContext(ThemeContext)?.isDark ?? true;
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog.open) dialog.showModal();
  }, []);
  const close = () => ref.current.close();
  return (
    <dialog ref={ref} aria-label={`Preview ${attachment.fileName}`} onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
      onKeyDown={(event) => {
        if (navigation && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
          event.preventDefault();
          navigation.move(event.key === "ArrowLeft" ? -1 : 1);
        }
      }}
      className={`m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-4xl rounded-2xl border border-slate-500/30 p-0 backdrop:bg-black/65 ${isDark ? "bg-[#111d31] text-white" : "bg-white text-slate-900"}`}>
      <div className="p-2 sm:p-3">
        <ImagePreviewContent key={attachment.id} attachment={attachment} previewUrl={previewUrl} close={close} />
        {navigation && <div className="mt-2 flex items-center justify-center gap-2">
          <button type="button" className={viewerControlClass} aria-label="Previous image" disabled={navigation.index === 0} onClick={() => navigation.move(-1)}>
            <ChevronLeft size={22} aria-hidden="true" />
          </button>
          <span className="text-sm tabular-nums" role="status">{navigation.index + 1} / {navigation.count}</span>
          <button type="button" className={viewerControlClass} aria-label="Next image" disabled={navigation.index === navigation.count - 1} onClick={() => navigation.move(1)}>
            <ChevronRight size={22} aria-hidden="true" />
          </button>
        </div>}
      </div>
    </dialog>
  );
}

function IncomingImageProgress({ fileSize, progress, opening }) {
  const total = progress?.total || fileSize;
  const sizeLabel = fileSize > 0 ? formatAttachmentSize(fileSize) : null;
  const percent = total > 0 && progress?.loaded > 0
    ? Math.min(99, Math.floor((progress.loaded / total) * 100)) : null;
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center overflow-hidden rounded-lg bg-slate-950/20 text-white">
      <div className="absolute inset-0 scale-110 bg-linear-to-br from-slate-500/60 via-slate-700/50 to-blue-950/80 blur-lg" aria-hidden="true" />
      <Image size={32} className="relative -translate-y-3 opacity-60 motion-safe:animate-pulse" aria-hidden="true" />
      <div role="status" aria-live="polite" className="absolute inset-x-1 bottom-2 flex justify-center">
        <span className="flex min-w-0 items-center gap-1 rounded-full bg-slate-950/85 px-2 py-1 text-xs font-medium tabular-nums">
          <LoaderCircle size={13} className="shrink-0 motion-safe:animate-spin" aria-hidden="true" />
          <span className="truncate">{opening ? "Opening image" : "Downloading"}{sizeLabel ? ` · ${sizeLabel}` : ""}</span>
          {!opening && percent !== null && <span aria-hidden="true" className="shrink-0">{percent}%</span>}
        </span>
      </div>
    </div>
  );
}

function Attachment({ attachment, imageFrameClassName, canOpenImage, tileImage, onOpenImage, incomingImage }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [missingId, setMissingId] = useState(null);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [progress, setProgress] = useState(null);
  const [decoded, setDecoded] = useState(null);
  const downloadRef = useRef(null);
  const image = attachment.contentType?.startsWith("image/");
  const imageResult = useImagePreview(attachment, image, incomingImage ? setProgress : undefined);
  const preview = imageResult?.url;
  const unavailable = attachment.isAvailable === false || missingId === attachment.id || imageResult?.missing;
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
    const ready = !incomingImage || (decoded?.url === preview && decoded?.ok);
    const decodeFailed = Boolean(preview && decoded?.url === preview && !decoded.ok);
    const imageElement = <img src={preview} alt={attachment.fileName || "Image attachment"}
      onLoad={incomingImage ? () => setDecoded({ url: preview, ok: true }) : undefined}
      onError={incomingImage ? () => setDecoded({ url: preview, ok: false }) : undefined}
      className={(tileImage ? "block h-full w-full object-cover" : "mx-auto block h-auto max-h-64 w-auto max-w-full object-contain") +
        (incomingImage ? ` motion-safe:transition-[filter,opacity] motion-safe:duration-200 ${ready ? "blur-none opacity-100" : "blur-md opacity-60"}` : "")} />;
    const pending = incomingImage && !unavailable && !decodeFailed && (!imageResult || (preview && !ready));
    return <div className={`${imageFrameClassName ?? ""}${incomingImage ? " relative" : ""}`}>
      {unavailable ? <p role="status" className="w-40 max-w-full px-2 py-1.5 text-xs">File unavailable. Please send it again.</p>
        : decodeFailed ? <p role="alert" className="w-40 max-w-full px-2 py-1.5 text-xs">Image preview could not load.</p>
        : preview ? canOpenImage || onOpenImage ? <>
          <button type="button" aria-label={`Open ${attachment.fileName}`} aria-haspopup="dialog"
            onClick={() => onOpenImage ? onOpenImage(preview) : setViewerOpen(true)}
            disabled={!ready}
            className="block h-full max-w-full cursor-zoom-in rounded focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-400">
            {imageElement}
          </button>
          {viewerOpen && <ImagePreviewDialog attachment={attachment} previewUrl={preview} onClose={() => setViewerOpen(false)} />}
        </> : imageElement
        : pending ? <div aria-hidden="true" className={tileImage ? "h-full" : "aspect-[4/3] w-48 max-w-full sm:w-56"} />
        : <p role="status" className="w-40 max-w-full px-2 py-1.5 text-xs">{imageResult ? "Image preview could not load." : "Loading image…"}</p>}
      {pending && <IncomingImageProgress fileSize={attachment.fileSize} progress={progress} opening={Boolean(preview)} />}
    </div>;
  }
  return <div className="mb-2 rounded-lg bg-black/10 p-2">
    <div className="flex items-center gap-2 text-sm"><FileText size={20} className="shrink-0" />
      <div className="min-w-0 flex-1"><div className="break-all">{attachment.fileName}</div><div className="text-xs opacity-75">{Math.ceil(attachment.fileSize / 1024)} KB</div></div>
      {!unavailable && <button type="button" disabled={busy} onClick={download} aria-label={`Download ${attachment.fileName}`} className="rounded-lg p-2 hover:bg-white/20"><Download size={18} /></button>}
    </div>{unavailable ? <p role="status" className="mt-1 text-xs">File unavailable. Please send it again.</p> : error && <p role="alert" className="text-xs">{error}</p>}
  </div>;
}

function ImageAlbum({ items, incomingImages }) {
  const [active, setActive] = useState(null);
  const extra = items.length > 4 ? items.length - 3 : 0;
  const attachment = active && items[active.index];
  const move = (direction) => setActive((previous) => {
    if (!previous) return previous;
    const index = previous.index + direction;
    return index < 0 || index >= items.length ? previous : { index };
  });
  return (
    <>
      <div className="grid grid-cols-2 gap-1 p-1">
        {items.slice(0, 4).map((image, index) => {
          const showMore = extra > 0 && index === 3;
          const wide = items.length === 3 && index === 2;
          return (
            <div key={image.id} className={`relative min-w-0 overflow-hidden rounded-lg bg-slate-500/10 ${wide ? "col-span-2 aspect-[2/1]" : "aspect-square"}`}>
              <Attachment attachment={image} tileImage incomingImage={incomingImages} imageFrameClassName="h-full [&>button]:w-full"
                onOpenImage={showMore ? undefined : (previewUrl) => setActive({ index, previewUrl })} />
              {showMore && <button type="button" aria-haspopup="dialog" aria-label={`View ${extra} more photos`}
                onClick={() => setActive({ index })}
                className="absolute inset-0 grid place-items-center bg-slate-950/65 text-3xl font-semibold text-white hover:bg-slate-950/75 focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-blue-400 sm:text-4xl">
                +{extra}
              </button>}
            </div>
          );
        })}
      </div>
      {attachment && <ImagePreviewDialog attachment={attachment} previewUrl={active.previewUrl} onClose={() => setActive(null)}
        navigation={{ index: active.index, count: items.length, move }} />}
    </>
  );
}

export default function MessageAttachments({ attachments, groupedImages = false, imageBorder, messageLayout = false, incomingImages = false }) {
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
      <ImageAlbum key={items[0].id} items={items} incomingImages={incomingImages} />
    ) : <Attachment key={items[0].id} attachment={items[0]} imageFrameClassName={imageFrameClassName} canOpenImage incomingImage={images && incomingImages} />);
  }
  const items = (attachments ?? []).map(attachment =>
    <Attachment key={attachment.id} attachment={attachment} imageFrameClassName={imageFrameClassName} />);
  return groupedImages ? <div className="flex flex-col gap-1">{items}</div> : items;
}
