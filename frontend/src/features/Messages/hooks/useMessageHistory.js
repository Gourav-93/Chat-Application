/**
 * File: useMessageHistory.js
 * Purpose: Loads selected-conversation history through the existing SignalR service.
 * Responsibilities:
 * 1. Consume the dashboard's shared session without creating another connection.
 * 2. Ignore stale selections and retain successful pages during older-page retries.
 * 3. Merge confirmed receipts without downgrading history/live message status.
 * 4. Deduplicate and order messages, with 30-message pages and explicit UI states.
 */

import { previewFromMessage } from "../components/replyPreview";
import { useCallback, useEffect, useMemo, useState } from "react";
import { mergeMessageContent, mergeMessageReceipts } from "../services/MessageHistoryService";
// import { preserveReactionUpdates } from "./useChatSession";

const PAGE_SIZE = 30;
const EMPTY_MESSAGES = [];

function parseServerTime(value) {
  const normalized = typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(value)
    ? `${value}Z` : value;
  return Date.parse(normalized);
}

// Selection is the dashboard's { conversation, generation } object.
export default function useMessageHistory(selection, session) {
  const { owner, userId, requiresSignIn } = session;
  const validSession = !requiresSignIn;
  const expired = requiresSignIn;
  const [result, setResult] = useState(null);
  const [ticket, setTicket] = useState(null);

  const ownerReady = Boolean(owner) && !requiresSignIn;
  const conversationId = selection?.conversation?.conversationId;
  const selectionKey = conversationId
    ? conversationId + ":" + (selection.generation ?? 0) + ":" +
      (session.visibility?.conversationId === conversationId ? session.visibility.version : 0)
      + ":" + session.historyEpoch
    : null;
  const ticketMatches = ownerReady &&
    ticket?.owner === owner && ticket.selectionKey === selectionKey;
  const page = ticketMatches ? ticket.page : 1;
  const attempt = ticketMatches ? ticket.attempt : 0;
  const requestKey = selectionKey + ":" + page + ":" + attempt;

  useEffect(() => {
    if (!ownerReady || expired || !conversationId) return undefined;
    let active = true;

    owner.service.request(conversationId, page, PAGE_SIZE, () => active).then(
      (messages) => {
        if (!active) return;
        setResult((previous) => {
          const same = previous?.owner === owner &&
            previous.selectionKey === selectionKey;
          const prior = page > 1 && same
            ? previous.messages
            : EMPTY_MESSAGES;
          const unique = new Map();
          for (const message of [...messages, ...prior]) {
            unique.set(message.id, { ...mergeMessageContent(unique.get(message.id), message),
              ...mergeMessageReceipts(unique.get(message.id), message) });
          }
          // const stable = preserveReactionUpdates(unique, new Map([...session.messages].filter(([, item]) => item.conversationId === conversationId)));
          return {
            owner,
            selectionKey,
            requestKey,
            messages: [...unique.values()].sort((a, b) =>
              Date.parse(a.sentAt) - Date.parse(b.sentAt) || a.id - b.id,
            ),
            loadedPage: page,
            hasMore: messages.length === PAGE_SIZE,
            error: "",
          };
        });
      },
      (error) => {
        if (!active) return;
        setResult((previous) => {
          const same = previous?.owner === owner &&
            previous.selectionKey === selectionKey;
          return {
            owner,
            selectionKey,
            requestKey,
            messages: same && page > 1
              ? previous.messages
              : EMPTY_MESSAGES,
            loadedPage: same && page > 1 ? previous.loadedPage : 0,
            hasMore: same && page > 1 ? previous.hasMore : false,
            error: error?.message || "Unable to load message history.",
          };
        });
      },
    );

    // Drain invoked requests in the service, but never display stale results.
    return () => { active = false; };
  }, [
    ownerReady, owner, expired, conversationId,
    selectionKey, requestKey, page, 
  ]);

  const sameSelection = Boolean(
    ownerReady && selectionKey && result?.owner === owner &&
    result.selectionKey === selectionKey,
  );
  const complete = sameSelection && result.requestKey === requestKey;
  const loading = Boolean(
    validSession && conversationId && !expired &&
    (!ownerReady || !complete),
  );
  // Live/startup events remain outside page-result replacement, so a history
  // response cannot erase a confirmed message received while it was loading.
  const pageMessages = sameSelection && !expired ? result.messages : EMPTY_MESSAGES;
  const messages = useMemo(() => {
    if (!ownerReady || !conversationId) return EMPTY_MESSAGES;
    const visibility = session.visibility?.conversationId === conversationId ? session.visibility : null;
    const isWithinCutoff = (message, clearedAt, throughMessageId) => {
      const cutoff = clearedAt ? parseServerTime(clearedAt) : null;
      const sentAt = parseServerTime(message.sentAt);
      return cutoff !== null && (sentAt < cutoff ||
        (sentAt === cutoff && message.id <= throughMessageId));
    };
    const filterVisibility = (message) => {
      if (!visibility) return message;
      if (isWithinCutoff(message, visibility.messagesClearedAt, visibility.messagesThroughMessageId)) return null;
      if (isWithinCutoff(message, visibility.mediaClearedAt, visibility.mediaThroughMessageId)) {
        if (!message.text && !message.location) return null;
        return { ...message, attachments: [] };
      }
      return message;
    };
    const unique = new Map(pageMessages.filter((message) => session.deleted.get(message.id) !== "me")
      .map(filterVisibility).filter(Boolean).map((message) => [message.id,
      { ...mergeMessageContent(null, message), ...mergeMessageReceipts(null, message) }]));
    for (const message of session.messages.values()) {
      if (message.conversationId === conversationId && session.deleted.get(message.id) !== "me") {
        const visible = filterVisibility(message);
        if (visible) {
          const pageMessage = unique.get(message.id);
          const content = mergeMessageContent(pageMessage, visible);
          // The server's history preview has been checked for this viewer.
          // A cached live message can predate a visibility change.
          if (pageMessage?.replyPreview) content.replyPreview = pageMessage.replyPreview;
          unique.set(message.id, { ...content, ...mergeMessageReceipts(pageMessage, visible) });
        }
      }
    }
    for (const [id, deletion] of session.deleted) {
      if (deletion !== "everyone") continue;
      const message = unique.get(id);
      if (message) unique.set(id, { ...message, text: "This message was deleted", location: null,
        attachments: [], reactions: [], editedAt: null, type: 0, isDeletedForEveryone: true });
    }
    // Receipts may arrive before their message. Apply the session cache last,
    // matching participant and conversation identity before merging timestamps.
    for (const [id, message] of unique) {
      const receipt = session.receipts.get(id);
      if (receipt && receipt.conversationId === message.conversationId &&
          receipt.senderId.toLowerCase() === message.senderId.toLowerCase() &&
          receipt.receiverId.toLowerCase() === message.receiverId.toLowerCase()) {
        unique.set(id, { ...message, ...mergeMessageReceipts(message, receipt) });
      }
    }
    for (const [id, message] of unique) {
    const update = session.reactionUpdates?.get(id);

    if (
        update &&
        update.conversationId === message.conversationId &&
        !message.isDeletedForEveryone &&
        !session.deleted.has(id)
    ) {
        unique.set(id, {
            ...message,
            reactions: update.reactions
        });
    }
}
    return [...unique.values()].map((message) => {
      
      if (!message.replyToMessageId || message.isDeletedForEveryone) return message;
      const deletion = session.deleted.get(message.replyToMessageId);
      const original = unique.get(message.replyToMessageId);
      const preview = message.replyPreview;
      let replyPreview = preview;
      if (deletion === "me" || (preview?.sentAt && isWithinCutoff(
        { id: message.replyToMessageId, sentAt: preview.sentAt },
        visibility?.messagesClearedAt, visibility?.messagesThroughMessageId))) {
        replyPreview = { text: "Message unavailable" };
      } else if (deletion === "everyone") {
        replyPreview = { text: "This message was deleted" };
      } else if (original && preview?.senderId) {
        replyPreview = previewFromMessage(original);
      } else if (preview?.sentAt && isWithinCutoff(
        { id: message.replyToMessageId, sentAt: preview.sentAt },
        visibility?.mediaClearedAt, visibility?.mediaThroughMessageId)) {
        replyPreview = preview.text ? { ...preview, kind: null } : { text: "Message unavailable" };
      }
      return { ...message, replyPreview };
    }).sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt) || a.id - b.id);
  }, [ownerReady, conversationId, pageMessages, session.messages, session.receipts, session.deleted, session.visibility, session.reactionUpdates]);
  const error = !validSession
    ? "Your session could not be authorized. Please sign in again."
    : expired
      ? "Your session has expired. Please sign in again."
      : complete ? result.error : "";

  const retry = useCallback(() => {
    if (!ownerReady || expired || !conversationId || loading) return;
    // Preserve the failed page while assigning a new request attempt.
    setTicket((previous) => ({
      owner,
      selectionKey,
      page,
      attempt: previous?.owner === owner &&
        previous.selectionKey === selectionKey
        ? previous.attempt + 1
        : 1,
    }));
  }, [ownerReady, expired, conversationId, loading, owner, selectionKey, page]);

  const loadOlder = useCallback(() => {
    if (!loading && !expired && sameSelection &&
        result.hasMore && !result.error) {
      setTicket({
        owner,
        selectionKey,
        page: result.loadedPage + 1,
        attempt: 0,
      });
    }
  }, [loading, expired, sameSelection, result, owner, selectionKey]);

  return {
    messages,
    // Activity/read coordination can distinguish loaded history from live-only data.
    hasLoadedHistory: Boolean(sameSelection && result.loadedPage >= 1 && !expired),
    isLoading: loading && page === 1,
    isLoadingOlder: loading && page > 1,
    isEmpty: Boolean(conversationId && complete && !expired &&
      !error && messages.length === 0),
    hasMore: sameSelection && !expired ? result.hasMore : false,
    // Session state determines sign-in guidance without parsing error messages.
    requiresSignIn: !validSession || expired,
    error,
    page,
    retry,
    loadOlder,
    userId,
  };
}
