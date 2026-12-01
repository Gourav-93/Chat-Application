import { useLayoutEffect, useRef, useState } from "react";
import { cancelPendingAttachment, getAttachmentCapabilities, pendingAttachmentsUnavailable, uploadAttachment } from "../services/attachmentService";

const imageTypes = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
};
const documentTypes = {
  pdf: "application/pdf", txt: "text/plain",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
export const imageAccept = Object.keys(imageTypes).map((ext) => `.${ext}`).join(",");
export const documentAccept = Object.keys(documentTypes).map((ext) => `.${ext}`).join(",");
const empty = [];
const limitKeys = ["maxImageBytes", "maxDocumentBytes", "maxAttachments", "maxTotalBytes"];

export function formatAttachmentSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`;
  return `${Number((bytes / 1024 ** 2).toFixed(1))} MB`;
}

const fileKey = (file) => JSON.stringify([file.name, file.size, file.lastModified]);

function selectFiles(current, files, capabilities) {
  const next = [...current];
  const keys = new Set(current.map(({ key }) => key));
  const rejected = new Set();
  let bytes = current.reduce((total, { file }) => total + file.size, 0);
  for (const file of files) {
    const key = fileKey(file);
    const extension = file.name.match(/\.([^.]+)$/)?.[1]?.toLowerCase();
    const image = Object.hasOwn(imageTypes, extension);
    const mime = image ? imageTypes[extension] : Object.hasOwn(documentTypes, extension) ? documentTypes[extension] : null;
    const max = image ? capabilities.maxImageBytes : capabilities.maxDocumentBytes;
    if (keys.has(key)) rejected.add(`${file.name} is already selected.`);
    else if (!mime || file.type.split(";", 1)[0].trim().toLowerCase() !== mime) rejected.add(`${file.name}: unsupported file type.`);
    else if (!file.size) rejected.add(`${file.name} is empty.`);
    else if (file.size > max) rejected.add(`${file.name} exceeds the ${formatAttachmentSize(max)} ${image ? "image" : "document"} limit.`);
    else if (next.length >= capabilities.maxAttachments) rejected.add(`You can select a maximum of ${capabilities.maxAttachments} files.`);
    else if (bytes + file.size > capabilities.maxTotalBytes) rejected.add(`The combined attachment size cannot exceed ${formatAttachmentSize(capabilities.maxTotalBytes)}.`);
    else {
      keys.add(key);
      bytes += file.size;
      next.push({ key, file, image, status: "selected" });
    }
  }
  const errors = [...rejected];
  return { next, error: errors.slice(0, 3).join(" ") + (errors.length > 3 ? " Other files were also skipped." : "") };
}

function release(id) {
  if (id) void cancelPendingAttachment(id).catch(() => { /* The pending-upload reaper handles unavailable cleanup. */ });
}

export default function useAttachmentDraft(conversationId, canSend) {
  const [capabilities, setCapabilities] = useState(null);
  const [items, setItems] = useState(empty);
  const [phase, setPhase] = useState(null);
  const [error, setError] = useState("");
  const [unconfirmed, setUnconfirmed] = useState(false);
  const itemsRef = useRef(empty);
  const activeRef = useRef(null);
  const finalRef = useRef(null);
  const sendAllowed = useRef(canSend);
  const mounted = useRef(false);

  useLayoutEffect(() => { sendAllowed.current = canSend; }, [canSend]);
  useLayoutEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    getAttachmentCapabilities(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted && data?.enabled === true &&
            limitKeys.every((key) => Number.isSafeInteger(data[key]) && data[key] > 0)) {
          setCapabilities(data);
        }
      })
      .catch(() => {});
    return () => {
      mounted.current = false;
      controller.abort();
      activeRef.current?.abort();
      // An outstanding send may still claim these IDs. Expiry cleans up any unclaimed ones.
      if (!finalRef.current) itemsRef.current.forEach(({ uploadId }) => release(uploadId));
    };
  }, []);

  const update = (next) => {
    itemsRef.current = next;
    setItems(next);
  };
  const patch = (key, fields) => update(itemsRef.current.map((item) => item.key === key ? { ...item, ...fields } : item));

  const add = (files) => {
    if (!files.length || !capabilities?.enabled || activeRef.current || finalRef.current) return;
    const { next, error: selectionError } = selectFiles(itemsRef.current, files, capabilities);
    update(next);
    setError(selectionError);
  };

  const remove = (key) => {
    if (activeRef.current || finalRef.current) return;
    release(itemsRef.current.find((item) => item.key === key)?.uploadId);
    update(itemsRef.current.filter((item) => item.key !== key));
    setError("");
  };

  const discard = () => {
    if (activeRef.current) return;
    if (!finalRef.current) itemsRef.current.forEach(({ uploadId }) => release(uploadId));
    finalRef.current = null;
    setUnconfirmed(false);
    update(empty);
    setError("");
  };

  const resetUploads = (status) => update(itemsRef.current.map(({ uploadId, ...item }) => {
    release(uploadId);
    return { ...item, status, error: "" };
  }));

  const cancel = () => {
    if (!activeRef.current || activeRef.current.signal.aborted || finalRef.current) return;
    activeRef.current.abort();
    setPhase("cancelling");
    resetUploads("cancelled");
    setError("");
  };

  const send = async (onSend, caption, location) => {
    if (activeRef.current || !itemsRef.current.length) return false;
    const controller = new AbortController();
    const { signal } = controller;
    activeRef.current = controller;
    setError("");
    try {
      if (!finalRef.current) {
        setPhase("upload");
        for (const item of itemsRef.current) {
          if (signal.aborted) return false;
          if (item.uploadId) continue;
          if (!sendAllowed.current) {
            setError("Sending paused. Try again when the chat reconnects.");
            return false;
          }
          patch(item.key, { status: "uploading", error: "" });
          try {
            const attachment = await uploadAttachment(conversationId, item.file, signal);
            if (signal.aborted) {
              release(attachment?.id);
              return false;
            }
            if (!attachment?.id) throw new Error("The upload could not be confirmed.");
            patch(item.key, { status: "uploaded", uploadId: attachment.id });
          } catch (failure) {
            if (!signal.aborted) patch(item.key, { status: "failed", error: failure.response?.data?.message || "Upload failed. Try again." });
            return false;
          }
        }
        if (signal.aborted) return false;
        if (!sendAllowed.current) {
          setError("Files uploaded. Try again when the chat reconnects.");
          return false;
        }
        finalRef.current = {
          ids: itemsRef.current.map(({ uploadId }) => uploadId),
          clientMessageId: crypto.randomUUID(), caption, location,
        };
        setUnconfirmed(true);
      }
      setPhase("send");
      const operation = finalRef.current;
      if (await onSend(operation.ids, operation.clientMessageId, operation.caption, operation.location)) {
        if (!signal.aborted) {
          finalRef.current = null;
          setUnconfirmed(false);
          update(empty);
          return true;
        }
      }
    } catch (failure) {
      if (!signal.aborted && failure.code === pendingAttachmentsUnavailable) {
        finalRef.current = null;
        setUnconfirmed(false);
        // Upload the entire batch again so its ordered sequence also survives history reload.
        resetUploads("selected");
        setError("Pending files are no longer available. Send again to re-upload them.");
      }
    } finally {
      activeRef.current = null;
      if (mounted.current) setPhase(null);
    }
    return false;
  };

  return { capabilities, items, phase, error, unconfirmed, add, remove, discard, cancel, send };
}
