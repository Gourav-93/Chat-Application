export function previewFromMessage(message) {
  if (message.isDeletedForEveryone) return { text: "This message was deleted" };
  const attachments = message.attachments ?? [];
  const kind = message.location ? "Location" : attachments.length
    ? attachments.every((attachment) => attachment.contentType?.startsWith("image/"))
      ? "Image" : "Document"
    : null;
  const text = message.text ?? "";
  return {
    senderId: message.senderId,
    senderName: message.senderName,
    text: text.length > 120 ? text.slice(0, 120) + "…" : text,
    kind,
  };
}
