import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ChatPanel from "../src/features/Messages/components/ChatPanel";
import useMessageHistory from "../src/features/Messages/hooks/useMessageHistory";
import { previewFromMessage } from "../src/features/Messages/components/replyPreview";

vi.mock("../src/features/Messages/services/attachmentService", () => ({
  getAttachmentCapabilities: vi.fn().mockResolvedValue({ enabled: false }),
}));

afterEach(() => cleanup());

const selection = {
  conversation: { conversationId: 1, otherUserId: "b", otherUserName: "Contact" },
  generation: 0,
};
const original = {
  id: 1, conversationId: 1, senderId: "b", receiverId: "a", senderName: "Contact",
  text: "Original", sentAt: "2026-11-25T10:00:00Z",
};
const cachedPreview = { ...previewFromMessage(original), sentAt: original.sentAt };
const reply = {
  id: 2, conversationId: 1, senderId: "a", receiverId: "b", senderName: "Me",
  text: "Reply body", sentAt: "2026-11-25T10:01:00Z",
  replyToMessageId: 1, replyPreview: cachedPreview,
};

function panel(messages, onSend = vi.fn(), draft = "") {
  return render(<ChatPanel selection={selection} history={{ messages, userId: "a" }}
    session={{ status: "connected", userId: "a", presence: new Map() }}
    activity={{}} draft={draft} onDraftChange={vi.fn()} onSend={onSend} />);
}

async function selectReply() {
  fireEvent.click(screen.getByRole("button", { name: "Actions for message: Original" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Reply" }));
}

it.each([
  ["text", { text: "Original" }, "Original"],
  ["image", { attachments: [{ contentType: "image/png" }] }, "Image"],
  ["document", { attachments: [{ contentType: "application/pdf" }] }, "Document"],
  ["location", { location: { latitude: 0, longitude: 0 } }, "Location"],
])("creates the appropriate %s quote without file or coordinate data", (_type, content, label) => {
  expect(previewFromMessage({ ...original, text: "", ...content })).toEqual({
    senderId: "b", senderName: "Contact",
    text: label === "Original" ? label : "",
    kind: label === "Original" ? null : label,
  });
});

it("focuses the composer, puts a quote above the input, and cancels without losing the draft", async () => {
  panel([original], vi.fn(), "Draft");
  await selectReply();
  const input = screen.getByRole("textbox", { name: "Message" });
  const quote = within(input.closest("form")).getByText("Original");
  expect(quote.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(document.activeElement).toBe(input);
  fireEvent.click(screen.getByRole("button", { name: "Cancel reply" }));
  expect(within(input.closest("form")).queryByText("Original")).toBeNull();
  expect(input.value).toBe("Draft");
});

it("retains the selected reply and operation ID after a failed send", async () => {
  const send = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  panel([original], send, "Draft");
  await selectReply();
  const submit = screen.getByRole("button", { name: "Send message" });
  await act(async () => { fireEvent.click(submit); });
  expect(send).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Cancel reply" })).toBeTruthy();
  await act(async () => { fireEvent.click(submit); });
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  expect(send.mock.calls[0][1]).toEqual(expect.any(String));
  expect(send.mock.calls[0][4]).toBe(original.id);
  expect(screen.queryByRole("button", { name: "Cancel reply" })).toBeNull();
});

it("scrolls and focuses the original when it is loaded", () => {
  const { container } = panel([original, reply]);
  const target = container.querySelector('[data-message-id="1"]');
  target.scrollIntoView = vi.fn();
  fireEvent.click(screen.getByRole("button", { name: "Jump to original message" }));
  expect(target.scrollIntoView).toHaveBeenCalledWith({ block: "center" });
  expect(document.activeElement).toBe(target);
});

it("shows an unavailable status when the quoted original is outside the loaded pages", () => {
  panel([reply]);
  fireEvent.click(screen.getByRole("button", { name: "Jump to original message" }));
  expect(screen.getByText("Message unavailable")).toBeTruthy();
});

function history(page, overrides = {}) {
  const session = {
    owner: { service: { request: vi.fn().mockResolvedValue(page) } },
    userId: "a", messages: new Map(), receipts: new Map(), deleted: new Map(),
    ...overrides,
  };
  return renderHook(() => useMessageHistory(selection, session));
}

it.each([
  ["edit", [{ ...original, text: "Edited", editedAt: reply.sentAt }, reply], {}, "Edited"],
  ["delete for everyone", [reply], { deleted: new Map([[1, "everyone"]]) }, "This message was deleted"],
  ["delete for me", [reply], { deleted: new Map([[1, "me"]]) }, "Message unavailable"],
  ["clear chat", [reply], { visibility: { conversationId: 1, version: 1,
    messagesClearedAt: original.sentAt, messagesThroughMessageId: 1 } }, "Message unavailable"],
  ["viewer-specific history after reconnect", [{ ...reply, replyPreview: { text: "Message unavailable" } }],
    { messages: new Map([[2, reply]]) }, "Message unavailable"],
])("keeps reply history safe after %s", async (_scenario, page, session, expected) => {
  const { result } = history(page, session);
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current.messages.find((message) => message.id === 2)?.replyPreview.text).toBe(expected);
});
