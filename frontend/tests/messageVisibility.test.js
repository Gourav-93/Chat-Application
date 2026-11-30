import { describe, expect, it } from "vitest";
import { applyVisibility } from "../src/features/Messages/hooks/useChatSession";

const message = (id, conversationId, sentAt, extra = {}) => ({
  id, conversationId, sentAt, text: `message ${id}`, location: null,
  attachments: [], ...extra,
});

describe("per-user conversation visibility cutoffs", () => {
  it("hides only messages through the cutoff without changing the active history generation", () => {
    const state = {
      messages: new Map([
        [1, message(1, 10, "2026-11-29T10:00:00")],
        [2, message(2, 10, "2026-11-29T10:01:00")],
        [3, message(3, 10, "2026-11-29T10:01:00Z")],
        [4, message(4, 11, "2026-11-29T10:01:00Z")],
      ]),
      visibility: { conversationId: 10, version: 2 }, revision: 4,
    };
    const result = applyVisibility(state, {
      conversationId: 10, mediaOnly: false,
      clearedAt: "2026-11-29T10:01:00Z", throughMessageId: 2,
    });
    expect([...result.messages.keys()]).toEqual([3, 4]);
    expect(result.visibility.version).toBe(2);
  });

  it("clears old attachments while keeping text and media sent after the cutoff", () => {
    const state = {
      messages: new Map([
        [1, message(1, 10, "2026-11-29T10:00:00Z", { attachments: [{ id: "old" }] })],
        [2, message(2, 10, "2026-11-29T10:01:00Z", { attachments: [{ id: "new" }] })],
      ]),
      visibility: { conversationId: 10, version: 1 }, revision: 0,
    };
    const result = applyVisibility(state, {
      conversationId: 10, mediaOnly: true,
      clearedAt: "2026-11-29T10:00:00Z", throughMessageId: 1,
    });
    expect(result.messages.get(1).attachments).toEqual([]);
    expect(result.messages.get(1).text).toBe("message 1");
    expect(result.messages.get(2).attachments).toEqual([{ id: "new" }]);
  });
});
