/**
 * File: ChatPanel.jsx
 * Purpose: Presents conversation history, live messages, and the controlled composer.
 * Responsibilities:
 * 1. Render presence, typing feedback, receipts, and date-grouped messages with compact image, location, and emoji layouts.
 * 2. Show history load states and actionable session or activity errors.
 * 3. Support both themes, mobile Back navigation, and accessible focus.
 * 4. Preserve scroll position and keyboard focus during older-message pagination.
 */

import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { ArrowLeft, Check, CheckCheck, ChevronDown, Info, LoaderCircle, MessageCircleMore, Pencil, Plus, Reply, Smile, Trash2, UserRound, X } from "lucide-react";
import { ThemeContext } from "../../../app/ThemeContext";
import emojiRegex from "emoji-regex";
import { getDisplayName } from "../../../shared/lib/displayIdentity";
import ContactInfoPanel from "./ContactInfoPanel";
import MessageInfoPanel from "./MessageInfoPanel";
import MessageComposer from "./MessageComposer";
import ReplyQuote from "./ReplyQuote";
import { previewFromMessage } from "./replyPreview";
import MessageAttachments from "./MessageAttachments";
import MessageLocation from "./MessageLocation";
import EmojiPickerPopover from "./EmojiPickerPopover";
import { ChatActions } from "../../Conversations/Components/ConversationList";

const OLDER_HISTORY_THRESHOLD = 120;
const emojiPattern = emojiRegex();

function isEmojiOnly(text) {
  if (!text.trim()) return false;
  // Text-default symbols such as a bare copyright sign keep their text appearance.
  return !text
    .replace(emojiPattern, (emoji) =>
      /^\p{Emoji}$/u.test(emoji) && !/\p{Emoji_Presentation}/u.test(emoji)
        ? emoji
        : "",
    )
    .trim();
}

// Compare local calendar dates, including across DST changes and pagination.
function getLocalDateKey(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function formatMessageTimestamp(value) {
  const date = value ? new Date(value) : null;
  if (!date || !Number.isFinite(date.getTime())) return null;
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const dayKey = getLocalDateKey(date);
  return {
    iso: date.toISOString(),
    label: date.toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }),
    full: date.toLocaleString(),
    dayKey,
    dayLabel:
      dayKey === getLocalDateKey(today)
        ? "Today"
        : dayKey === getLocalDateKey(yesterday)
          ? "Yesterday"
          : date.toLocaleDateString(undefined, {
              day: "numeric",
              month: "long",
              year: "numeric",
            }),
  };
}

// Presence never determines receipts: only valid persisted/event timestamps do.
function getReceiptStatus(message) {
  const confirmed = (value) =>
    typeof value === "string" && Number.isFinite(Date.parse(value));
  if (confirmed(message.readAt)) return "Read";
  if (confirmed(message.deliveredAt)) return "Delivered";
  return "Sent";
}

// History comes from the dashboard-owned hook; this component never fetches.
export default function ChatPanel({
  selection,
  history,
  onBack,
  session,
  activity,
  draft,
  onDraftChange,
  onSend,
  onTypingInput,
  stopTyping,
  isTyping = false,
  onConversationAction,
  actionBusy = false,
  pendingConversationId,
  blocks,
  contactName,
  onSaveContactName,
}) {
  const theme = useContext(ThemeContext);
  const isDark = theme?.isDark ?? true;
  const headingId = useId();
  const contactInfoId = useId();
  const headingRef = useRef(null);
  const viewportRef = useRef(null);
  const anchorRef = useRef(null);
  const scrollTopRef = useRef(0);
  const touchStartRef = useRef(null);
  const messageTouchStartRef = useRef(null);
  const reactionDismissTimerRef = useRef(null);
  const positionedRef = useRef(null);
  const paginationFocusRef = useRef(null);
  const retryButtonRef = useRef(null);
  const followBottomRef = useRef(true);
  const lastMessageRef = useRef(null);
  const [editing, setEditing] = useState(null);
  const [editText, setEditText] = useState("");
  const [editError, setEditError] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  const [messageMenu, setMessageMenu] = useState(null);
  const [touchMessageId, setTouchMessageId] = useState(null);
  const [messageInfoSelection, setMessageInfoSelection] = useState(null);
  const [reactionTarget, setReactionTarget] = useState(null);
  const [reactionError, setReactionError] = useState("");
  const [reactionDialog, setReactionDialog] = useState(null);
  const [reactionSaving, setReactionSaving] = useState(null);
  const reactionAnchorRef = useRef(null);
  const reactionDialogRef = useRef(null);
  const reactionDialogAnchorRef = useRef(null);
  const bubbleRefs = useRef(new Map());
  const [reactionPosition, setReactionPosition] = useState(null);
  const [reactionBarPosition, setReactionBarPosition] = useState(null);
  const [reactionTriggerPosition, setReactionTriggerPosition] = useState(null);
  const [reactionDialogPosition, setReactionDialogPosition] = useState(null);
  const [contactInfoKey, setContactInfoKey] = useState(null);
  const messageMenuRef = useRef(null);
  const [replySelection, setReplySelection] = useState(null);
  const [replyNotice, setReplyNotice] = useState(null);
  const replyRetryRef = useRef(null);
  const [deleteDialog, setDeleteDialog] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const deleteRequestRef = useRef(false);
  const [deleteError, setDeleteError] = useState("");
  const deleteDialogRef = useRef(null);
  const deleteCancelRef = useRef(null);
  const closeDelete = useCallback(() => {
    const focus = deleteDialog?.returnFocus;
    setDeleteDialog(null);
    window.requestAnimationFrame(() =>
      (focus?.isConnected ? focus : headingRef.current)?.focus?.({
        preventScroll: true,
      }),
    );
  }, [deleteDialog]);
  useEffect(() => {
    if (!deleteDialog) return undefined;
    (deleteBusy ? deleteDialogRef.current : deleteCancelRef.current)?.focus({
      preventScroll: true,
    });
    const onKeyDown = (event) => {
      if (event.key === "Escape" && !deleteBusy) {
        event.preventDefault();
        closeDelete();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [deleteDialog, deleteBusy, closeDelete]);
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const conversation = selection?.conversation;
  const messages = history.messages;
  const selectionKey = conversation
    ? conversation.conversationId + ":" + (selection.generation ?? 0)
    : null;
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      setReactionTarget(null);
      setReactionDialog(null);
      const anchor = reactionDialogAnchorRef.current;
      if (anchor?.isConnected) window.requestAnimationFrame(() => anchor.focus?.({ preventScroll: true }));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (!reactionTarget || reactionTarget.mode === "picker") return undefined;
    const onPointerDown = (event) => {
      const bubble = bubbleRefs.current.get(reactionTarget.id);
      const toolbar = document.querySelector('[role="toolbar"][aria-label="Quick reactions"]');
      const trigger = document.querySelector(`[data-reaction-trigger="${reactionTarget.id}"]`);
      if (!bubble?.contains(event.target) && !toolbar?.contains(event.target) && !trigger?.contains(event.target)) setReactionTarget(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [reactionTarget]);
  const displayName = contactName || getDisplayName(conversation?.otherUserName);
  const contactInfoOpen = Boolean(selectionKey && contactInfoKey === selectionKey);
  const messageInfoMessage = messageInfoSelection?.selectionKey === selectionKey &&
    !session.requiresSignIn && !history.requiresSignIn && history.userId
    ? messages.find((message) => message.id === messageInfoSelection.id &&
      !message.isDeletedForEveryone &&
      String(message.senderId).toLowerCase() === String(history.userId).toLowerCase())
    : null;
  const messageInfoOpen = Boolean(messageInfoMessage && selectionKey);
  const react = async (message, emoji) => {
    if (message.isDeletedForEveryone) return false;
    if (reactionSaving === message.id) return false;
    setReactionSaving(message.id);
    setReactionError("");
    try { await session.reactToMessage?.(message.id, emoji); setReactionTarget(null); return true; }
    catch (error) { setReactionError(error?.message || "Unable to save reaction."); return false; }
    finally { setReactionSaving(null); }
  };
  const openReactionDetails = (message, anchor) => {
    reactionDialogAnchorRef.current = anchor;
    setReactionDialogPosition(null);
    setReactionDialog({ messageId: message.id });
  };
  const openReactionPicker = (id, anchor) => {
    window.clearTimeout(reactionDismissTimerRef.current);
    reactionAnchorRef.current = bubbleRefs.current.get(id) || anchor;
    setReactionPosition(null);
    setReactionTarget({ id, mode: "picker" });
  };
  const activeReactionTarget = reactionTarget && !messageMenu && selectionKey && !session.requiresSignIn &&
    messages.some((m) => m.id === reactionTarget.id && !m.isDeletedForEveryone)
    ? reactionTarget : null;
  const reactionDialogMessage = reactionDialog && messages.find((m) => m.id === reactionDialog.messageId && !m.isDeletedForEveryone);
  const totalReactionCount = reactionDialogMessage?.reactions?.reduce((sum, reaction) => sum + reaction.count, 0) || 0;
  const reactionDialogParticipants = reactionDialogMessage?.reactions?.flatMap((reaction) => {
    const people = reaction.reactors?.length
      ? reaction.reactors
      : reaction.names?.map((name, index) => ({ name, isViewer: reaction.reactedByMe && index === 0 })) || [];
    return people.map((participant) => ({ ...participant, emoji: reaction.emoji }));
  }) || [];
  useEffect(() => {
    if (!reactionDialog) return undefined;
    const onPointerDown = (event) => {
      if (!reactionDialogRef.current?.contains(event.target) && !reactionDialogAnchorRef.current?.contains(event.target))
        setReactionDialog(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [reactionDialog]);
  useLayoutEffect(() => {
    if (!reactionDialog || !reactionDialogMessage) return undefined;
    let anchor = reactionDialogAnchorRef.current;
    const viewport = viewportRef.current;
    const update = () => {
      if (!anchor?.isConnected) {
        anchor = bubbleRefs.current.get(reactionDialog.messageId);
        reactionDialogAnchorRef.current = anchor;
      }
      if (!anchor?.isConnected) { setReactionDialog(null); return; }
      const a = anchor.getBoundingClientRect();
      const chat = viewport?.getBoundingClientRect();
      const chatWidth = chat?.width > 0 ? chat.width : window.innerWidth;
      const chatHeight = chat?.height > 0 ? chat.height : window.innerHeight;
      const width = Math.max(1, Math.min(400, window.innerWidth - 24, chatWidth - 24));
      const height = Math.max(1, Math.min(280, window.innerHeight - 24, chatHeight - 24));
      const minLeft = Math.max(12, chat?.left ?? 12);
      const maxRight = Math.min(window.innerWidth - 12, chat?.right ?? window.innerWidth - 12);
      const left = Math.max(minLeft, Math.min(maxRight - width, a.left));
      const visibleTop = Math.max(12, chat?.top ?? 12);
      const visibleBottom = Math.min(window.innerHeight - 12, chat?.bottom ?? window.innerHeight - 12);
      const top = a.bottom + 8 + height <= visibleBottom
        ? a.bottom + 8 : Math.max(visibleTop, a.top - height - 8);
      setReactionDialogPosition({ left, top, width, height });
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(anchor);
    window.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update, true);
    };
  }, [reactionDialog, reactionDialogMessage]);
  useLayoutEffect(() => {
    if (!reactionTarget || reactionTarget.mode === "picker") return undefined;
    const bubble = bubbleRefs.current.get(reactionTarget.id);
    const viewport = viewportRef.current;
    if (!bubble || !viewport) return undefined;
    const update = () => {
      const r = bubble.getBoundingClientRect();
      const chat = viewport.getBoundingClientRect();
      if (reactionTarget.mode === "trigger") {
        const size = 36;
        const own = String(messages.find((m) => m.id === reactionTarget.id)?.senderId || "").toLowerCase() === String(history.userId || "").toLowerCase();
        const preferred = own ? r.left - size - 8 : r.right + 8;
        const left = Math.max(chat.left + 8, Math.min(chat.right - size - 8, preferred));
        const top = Math.max(chat.top + 8, Math.min(chat.bottom - size - 8, r.top + (r.height - size) / 2));
        setReactionTriggerPosition({ left, top });
        return;
      }
      const safeLeft = Math.max(8, chat.left + 8);
      const safeRight = Math.min(window.innerWidth - 8, chat.right - 8);
      const width = Math.max(0, Math.min(296, safeRight - safeLeft));
      const left = Math.max(safeLeft, Math.min(safeRight - width,
        String(messages.find((m) => m.id === reactionTarget.id)?.senderId || "").toLowerCase() === String(history.userId || "").toLowerCase()
          ? r.right - width : r.left));
      const above = r.top - 52;
      const below = r.bottom + 8;
      const safeTop = Math.max(8, chat.top + 8);
      const safeBottom = Math.min(window.innerHeight - 8, chat.bottom - 8);
      const top = Math.max(safeTop, Math.min(above >= safeTop ? above : below, safeBottom - 44));
      setReactionBarPosition({ left, top, width });
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(bubble);
    window.addEventListener("resize", update);
    viewport.addEventListener("scroll", update, true);
    return () => { observer?.disconnect(); window.removeEventListener("resize", update); viewport.removeEventListener("scroll", update, true); };
  }, [reactionTarget, messages, history.userId]);
  useLayoutEffect(() => {
    if (!reactionTarget || reactionTarget.mode !== "picker") return undefined;
    const viewport = viewportRef.current;
    const bubble = bubbleRefs.current.get(reactionTarget.id);
    if (!bubble) { setReactionTarget(null); return undefined; }
    const update = () => {
      const r = bubble.getBoundingClientRect();
      const chatBounds = viewport?.getBoundingClientRect();
      const chatWidth = chatBounds?.width > 0 ? chatBounds.width : window.innerWidth;
      const chatHeight = chatBounds?.height > 0 ? chatBounds.height : window.innerHeight;
      const width = Math.max(1, Math.min(352, window.innerWidth - 16, chatWidth - 16));
      const height = Math.max(1, Math.min(400, window.innerHeight - 16, chatHeight - 16));
      const minLeft = Math.max(8, chatBounds?.left ?? 8);
      const maxRight = Math.min(window.innerWidth - 8, chatBounds?.right ?? window.innerWidth - 8);
      const left = Math.max(minLeft, Math.min(maxRight - width, r.left));
      const visibleTop = Math.max(8, chatBounds?.top ?? 8);
      const visibleBottom = Math.min(window.innerHeight - 8, chatBounds?.bottom ?? window.innerHeight - 8);
      const top = r.bottom + 8 + height <= visibleBottom
        ? r.bottom + 8 : Math.max(visibleTop, r.top - height - 8);
      setReactionPosition({ left, top, width, height });
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(bubble);
    window.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update, true);
    };
  }, [reactionTarget]);
  const emojiOnlyByMessage = useMemo(() => messages.map(({ text, attachments, location }) =>
    !location && !attachments?.length && isEmojiOnly(text ?? ""),
  ), [messages]);
  const busy = history.isLoading || history.isLoadingOlder;
  const muted = isDark ? "text-slate-400" : "text-slate-500";
  const imageBorder = isDark ? "border-[#293854]" : "border-slate-200";
  const activityAvailable =
    session.status === "connected" && !session.requiresSignIn;
  const blocked = blocks?.isBlocked(conversation?.otherUserId) ?? false;
  const showTyping = activityAvailable && isTyping && !blocked;
  let recipientActivity = activityAvailable
    ? activity.label
    : "Activity unavailable";
  if (recipientActivity === "typing...") {
    const presence = session.presence.get(
      conversation?.otherUserId?.toLowerCase(),
    );
    recipientActivity = presence?.isOnline === true ? "Online" : null;
  }
  const activityError = activity.error || session.receiptError;
  const canLoadOlder = Boolean(
    selectionKey &&
    history.hasMore &&
    !busy &&
    !history.error &&
    !history.requiresSignIn,
  );
  const menuMessage = messageMenu?.message;
  const canEditMenuMessage = Boolean(
    menuMessage &&
    messageMenu.own &&
    !blocked &&
    !menuMessage.isDeletedForEveryone &&
    menuMessage.type === 0 &&
    !menuMessage.attachments?.length &&
    currentTime <= Date.parse(menuMessage.sentAt) + 15 * 60 * 1000,
  );
  const canDeleteForEveryone = Boolean(
    menuMessage &&
    messageMenu.own &&
    !menuMessage.isDeletedForEveryone &&
    currentTime <= Date.parse(menuMessage.sentAt) + 48 * 60 * 60 * 1000,
  );

  const activeEdit =
    editing?.selectionKey === selectionKey &&
    !blocked &&
    !session.requiresSignIn
      ? editing.message
      : null;

  const beginEdit = (message) => {
    setEditing({ message, selectionKey });
    setEditText(message.text);
    setEditError("");
  };
  const cancelEdit = () => {
    if (editBusy) return;
    setEditing(null);
    setEditError("");
  };
  const requestDelete = (
    message,
    everyone,
    returnFocus = document.activeElement,
  ) => {
    setDeleteError("");
    setDeleteDialog({ message, everyone, returnFocus });
  };
  const closeMessageMenu = () => {
    setMessageMenu(null);
    setReactionTarget(null);
    setTouchMessageId(null);
  };
  const toggleMessageMenu = (event, message, own) => {
    const anchor = event.currentTarget;
    window.clearTimeout(reactionDismissTimerRef.current);
    setReactionTarget(null);
    if (messageMenu?.id === message.id) {
      closeMessageMenu();
      return;
    }
    setMessageMenu({
      id: message.id,
      message,
      own,
      anchor,
      left: 8,
      top: 8,
      maxHeight: window.innerHeight - 16,
      visible: false,
    });
  };
  useLayoutEffect(() => {
    if (!messageMenu) return undefined;
    const menu = messageMenuRef.current;
    const anchor = messageMenu.anchor;
    const bubble = anchor
      ?.closest("[data-message-bubble]")
      ?.getBoundingClientRect();
    const messageBounds = anchor
      ?.closest("[data-message-bubble]")
      ?.parentElement?.getBoundingClientRect();
    if (!menu || !bubble) return undefined;
    const margin = 8;
    const gap = 6;
    const bounds = menu.getBoundingClientRect();
    const visible = viewportRef.current?.getBoundingClientRect();
    const narrow = window.innerWidth < 1100;
    const visual = window.visualViewport;
    const screenLeft = (visual?.offsetLeft ?? 0) + margin;
    const screenRight = (visual?.offsetLeft ?? 0) + (visual?.width ?? window.innerWidth) - margin;
    const safeLeft = Math.max(screenLeft, narrow && visible ? visible.left + margin : screenLeft);
    const safeRight = Math.min(screenRight, narrow && visible ? visible.right - margin : screenRight);
    const width = Math.max(1, Math.min(240, safeRight - safeLeft));
    const screenTop = (visual?.offsetTop ?? 0) + margin;
    const screenBottom = (visual?.offsetTop ?? 0) + (visual?.height ?? window.innerHeight) - margin;
    const safeTop = Math.max(screenTop, visible?.top ?? screenTop);
    const safeBottom = Math.max(safeTop + 1, Math.min(screenBottom, visible?.bottom ?? screenBottom));
    const height = Math.min(Math.max(bounds.height, menu.scrollHeight), safeBottom - safeTop);
    const fitsLeft = bubble.left - gap - width >= safeLeft;
    const fitsRight = bubble.right + gap + width <= safeRight;
    let left;
    let top;
    let maxHeight = safeBottom - safeTop;
    if ((messageMenu.own && fitsLeft) || !fitsRight && fitsLeft) {
      left = bubble.left - gap - width;
      top = anchor.getBoundingClientRect().top;
    } else if (fitsRight) {
      left = bubble.right + gap;
      top = anchor.getBoundingClientRect().top;
    } else {
      const below = safeBottom - (messageBounds?.bottom ?? bubble.bottom) - gap;
      const above = (messageBounds?.top ?? bubble.top) - safeTop - gap;
      const openBelow = below >= height || below >= above;
      const available = openBelow ? below : above;
      // On short screens, allow the scrollable menu to overlap the bubble instead
      // of squeezing the menu down to one unusable row.
      maxHeight = available >= Math.min(height, 96) ? Math.min(height, available) : safeBottom - safeTop;
      left = messageMenu.own ? bubble.right - width : bubble.left;
      top = available >= Math.min(height, 96)
        ? (openBelow ? (messageBounds?.bottom ?? bubble.bottom) + gap : (messageBounds?.top ?? bubble.top) - maxHeight - gap)
        : anchor.getBoundingClientRect().top;
    }
    left = Math.max(safeLeft, Math.min(left, safeRight - width));
    top = Math.max(safeTop, Math.min(top, safeBottom - Math.min(height, maxHeight)));
    if (messageMenu.left !== left || messageMenu.top !== top || messageMenu.maxHeight !== maxHeight || messageMenu.width !== width) {
      setMessageMenu((current) => current?.id === messageMenu.id
        ? { ...current, left, top, maxHeight, width } : current);
    }
    const frame = !messageMenu.visible
      ? window.requestAnimationFrame(() =>
          setMessageMenu((current) =>
            current?.id === messageMenu.id
              ? { ...current, visible: true }
              : current,
          ),
        )
      : null;
    if (!messageMenu.visible) menu.querySelector("button")?.focus({ preventScroll: true });
    return () => { if (frame !== null) window.cancelAnimationFrame(frame); };
  }, [messageMenu]);
  useEffect(() => {
    if (!messageMenu) return undefined;
    const closeOutside = (event) => {
      if (
        !messageMenuRef.current?.contains(event.target) &&
        !messageMenu.anchor?.contains(event.target)
      ) {
        setMessageMenu(null);
        setTouchMessageId(null);
      }
    };
    const onKeyDown = (event) => {
      const items = [
        ...(messageMenuRef.current?.querySelectorAll(
          "button[role='menuitem']",
        ) ?? []),
      ];
      const index = items.indexOf(document.activeElement);
      if (event.key === "Escape") {
        event.preventDefault();
        const anchor = messageMenu.anchor;
        setMessageMenu(null);
        window.requestAnimationFrame(() =>
          anchor?.focus?.({ preventScroll: true }),
        );
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        items[
          (index + (event.key === "ArrowDown" ? 1 : items.length - 1)) %
            items.length
        ]?.focus();
      } else if (event.key === "Home") {
        event.preventDefault();
        items[0]?.focus();
      } else if (event.key === "End") {
        event.preventDefault();
        items.at(-1)?.focus();
      } else if (event.key === "Tab") setMessageMenu(null);
    };
    const viewport = viewportRef.current;
    const closeOnScroll = () => { setMessageMenu(null); setTouchMessageId(null); setReactionTarget(null); };
    const closeOnResize = () => setMessageMenu(null);
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", onKeyDown);
    viewport?.addEventListener("scroll", closeOnScroll, { passive: true });
    window.addEventListener("resize", closeOnResize);
    window.visualViewport?.addEventListener("resize", closeOnResize);
    window.visualViewport?.addEventListener("scroll", closeOnResize);
    return () => {
      window.visualViewport?.removeEventListener("resize", closeOnResize);
      window.visualViewport?.removeEventListener("scroll", closeOnResize);
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", onKeyDown);
      viewport?.removeEventListener("scroll", closeOnScroll);
      window.removeEventListener("resize", closeOnResize);
    };
  }, [messageMenu]);
  const confirmDelete = async () => {
    if (!deleteDialog || deleteRequestRef.current) return;
    deleteRequestRef.current = true;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      if (deleteDialog.everyone)
        await session.deleteMessageForEveryone(deleteDialog.message.id);
      else await session.deleteMessageForMe(deleteDialog.message.id);
      if (editing?.message?.id === deleteDialog.message.id) cancelEdit();
      session.applyMessageDeletion(deleteDialog.message, deleteDialog.everyone);
      closeDelete();
    } catch (error) {
      setDeleteError(
        error?.message || "Unable to delete this message. Try again.",
      );
    } finally {
      deleteRequestRef.current = false;
      setDeleteBusy(false);
    }
  };
  const saveEdit = async () => {
    if (!activeEdit || editBusy) return;
    const text = editText.trim();
    if (!text || text.length > 5000) {
      setEditError("Message must contain 1 to 5,000 characters.");
      return;
    }
    setEditBusy(true);
    setEditError("");
    try {
      await session.editMessage(activeEdit.id, text);
      setEditing(null);
    } catch (error) {
      setEditError(
        error?.message || "Unable to edit this message. You can retry.",
      );
    } finally {
      setEditBusy(false);
    }
  };

  useEffect(() => {
    paginationFocusRef.current = null;
    followBottomRef.current = true;
    if (selectionKey) headingRef.current?.focus();

    const handleFocusChange = (event) => {
      const pending = paginationFocusRef.current;
      // Leave intentional navigation alone, including controls outside this panel.
      if (
        pending &&
        event.target !== pending.button &&
        event.target !== document.body &&
        event.target !== document.documentElement
      ) {
        paginationFocusRef.current = null;
      }
    };
    document.addEventListener("focusin", handleFocusChange);
    return () => {
      paginationFocusRef.current = null;
      document.removeEventListener("focusin", handleFocusChange);
    };
  }, [selectionKey]);

  useLayoutEffect(() => {
    if (paginationFocusRef.current?.selectionKey !== selectionKey) {
      paginationFocusRef.current = null;
    }
    if (anchorRef.current?.selectionKey !== selectionKey)
      anchorRef.current = null;
    const viewport = viewportRef.current;
    if (!viewport || busy) return;

    const anchor = anchorRef.current;
    const last = messages.at(-1);
    const previousLast = lastMessageRef.current;
    const needsInitialPosition =
      messages.length > 0 && positionedRef.current !== selectionKey;
    const shouldFollowBottom =
      positionedRef.current === selectionKey &&
      (followBottomRef.current ||
        (previousLast?.selectionKey === selectionKey &&
          previousLast.id !== last?.id &&
          last?.senderId.toLowerCase() ===
            String(history.userId).toLowerCase()));

    if (anchor) {
      const item = Array.from(
        viewport.querySelectorAll("[data-message-id]"),
      ).find((node) => node.dataset.messageId === anchor.id);

      // Anchor to an existing bubble so status/control height changes are safe.
      if (item) {
        const offset =
          item.getBoundingClientRect().top -
          viewport.getBoundingClientRect().top;
        viewport.scrollTop += offset - anchor.offset;
      } else {
        viewport.scrollTop = anchor.top;
      }
      anchorRef.current = null;
    } else if (needsInitialPosition || shouldFollowBottom) {
      // Delay initial positioning until messages arrive, including after retry.
      viewport.scrollTop = viewport.scrollHeight;
      positionedRef.current = selectionKey;
      followBottomRef.current = true;
    }
    if (anchor || needsInitialPosition || shouldFollowBottom) {
      // Ignore the scroll event queued by our own positioning.
      scrollTopRef.current = Math.max(0, viewport.scrollTop);
    }
    lastMessageRef.current = { selectionKey, id: last?.id };
    const pending = paginationFocusRef.current;
    paginationFocusRef.current = null;
    const activeElement = document.activeElement;
    const focusWasLost =
      !activeElement ||
      activeElement === document.body ||
      activeElement === document.documentElement ||
      activeElement === pending?.button;

    // Restore only a removed pagination control's focus, after scroll correction.
    if (pending && !pending.button.isConnected && focusWasLost) {
      const target =
        history.error && !history.requiresSignIn
          ? retryButtonRef.current
          : viewport;
      (target || viewport).focus({ preventScroll: true });
    }
  }, [messages, history.error, history.requiresSignIn, history.userId, busy, selectionKey, contactInfoOpen, messageInfoOpen]);

  const captureScrollAnchor = (viewport) => {
    const bounds = viewport.getBoundingClientRect();
    const item = Array.from(
      viewport.querySelectorAll("[data-message-id]"),
    ).find((node) => node.getBoundingClientRect().bottom > bounds.top);

    anchorRef.current = {
      selectionKey,
      id: item?.dataset.messageId,
      offset: item ? item.getBoundingClientRect().top - bounds.top : 0,
      top: viewport.scrollTop,
    };
  };

  const handleRetry = (event) => {
    if (
      busy ||
      history.requiresSignIn ||
      anchorRef.current?.selectionKey === selectionKey
    )
      return;
    const viewport = viewportRef.current;
    if (history.page > 1 && viewport) {
      const button = event.currentTarget;
      paginationFocusRef.current =
        document.activeElement === button ? { button, selectionKey } : null;
      captureScrollAnchor(viewport);
    }
    history.retry();
  };

  const requestOlder = (viewport) => {
    if (
      !canLoadOlder ||
      positionedRef.current !== selectionKey ||
      anchorRef.current?.selectionKey === selectionKey
    )
      return;

    // The anchor also guards against duplicate events before the loading render.
    captureScrollAnchor(viewport);
    followBottomRef.current = false;
    history.loadOlder();
  };

  const handleScroll = (event) => {
    const viewport = event.currentTarget;
    const top = Math.max(0, viewport.scrollTop);
    const previousTop = scrollTopRef.current;
    if (top === previousTop) return;

    scrollTopRef.current = top;
    const movingUp = top < previousTop;
    const pendingPage = anchorRef.current?.selectionKey === selectionKey;
    followBottomRef.current =
      !(pendingPage && movingUp) &&
      viewport.scrollHeight - viewport.clientHeight - top < 80;

    if (pendingPage) {
      // If the reader keeps scrolling, preserve the position they reach.
      captureScrollAnchor(viewport);
    } else if (movingUp && top <= OLDER_HISTORY_THRESHOLD) {
      requestOlder(viewport);
    }
  };

  const requestOlderWithoutOverflow = (viewport) => {
    // An upward gesture on short history may not produce a scroll event.
    if (
      viewport.clientHeight > 0 &&
      viewport.scrollHeight <= viewport.clientHeight
    ) {
      requestOlder(viewport);
    }
  };

  if (!conversation) return null;

  const closeContactInfo = () => {
    // Restore focus before opening another action dialog, including on narrow screens.
    flushSync(() => setContactInfoKey(null));
    headingRef.current?.focus({ preventScroll: true });
  };

  const jumpToMessage = (id, highlight = false) => {
    if (!window.matchMedia?.("(min-width: 1100px)").matches) {
      flushSync(() => setContactInfoKey(null));
    }
    const viewport = viewportRef.current;
    const target = Array.from(
      viewport?.querySelectorAll("[data-message-id]") ?? [],
    ).find((node) => node.dataset.messageId === String(id));
    if (!target) return false;
    target.scrollIntoView?.({ block: "center" });
    target.focus({ preventScroll: true });
    scrollTopRef.current = Math.max(0, viewport.scrollTop);
    followBottomRef.current = false;
    if (highlight) {
      target.animate?.(
        [
          { backgroundColor: "rgb(59 130 246 / 0.27)" },
          { backgroundColor: "transparent" },
        ],
        { duration: 1400 },
      );
    }
    return true;
  };

  const reply =
    replySelection?.selectionKey === selectionKey && !session.requiresSignIn
      ? replySelection
      : null;
  if (replySelection && !reply) setReplySelection(null);
  const replyOriginal =
    reply && messages.find((message) => message.id === reply.id);
  const sendReply = async (attachmentIds, operationId, caption, location) => {
    if (!reply) return onSend(attachmentIds, operationId, caption, location);
    if (!operationId) {
      const previous = replyRetryRef.current;
      operationId =
        previous?.reply === reply && previous.draft === draft
          ? previous.operationId
          : crypto.randomUUID();
      replyRetryRef.current = { reply, draft, operationId };
    }
    const sent = await onSend(
      attachmentIds,
      operationId,
      caption,
      location,
      reply.id,
    );
    if (sent) {
      replyRetryRef.current = null;
      setReplySelection((current) => (current === reply ? null : current));
    }
    return sent;
  };

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
    <span className="sr-only" aria-live="polite">{reactionError}</span>
    <section
      aria-labelledby={headingId}
      className={"flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden " +
        (contactInfoOpen || messageInfoOpen ? "invisible min-[1100px]:visible " : "") +
        (isDark ? "bg-[#080e1c] text-white" : "bg-slate-50 text-slate-900")}
    >
      <header
        className={"flex min-h-16 shrink-0 items-center gap-2 border-b px-2 py-2 sm:gap-3 sm:px-4 md:h-17 md:py-0 lg:px-6 " +
          (isDark
            ? "border-[#293854] bg-[#111d31]"
            : "border-slate-200 bg-white")}
      >
        {typeof onBack === "function" && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to conversations"
            className={"flex size-11 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 md:hidden " +
              (isDark ? "hover:bg-white/10" : "hover:bg-slate-100")}
          >
            <ArrowLeft size={21} aria-hidden="true" />
          </button>
        )}
        <div className="relative flex min-w-0 flex-1 items-center gap-2 rounded-xl sm:gap-3">
          <button ref={headingRef} type="button" aria-expanded={contactInfoOpen} aria-controls={contactInfoOpen ? contactInfoId : undefined}
            aria-label={`Contact info for ${displayName}`} onClick={() => {
              if (contactInfoOpen) closeContactInfo();
              else { setMessageInfoSelection(null); closeMessageMenu(); setContactInfoKey(selectionKey); }
            }}
            className="absolute inset-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500" />
          <span aria-hidden="true"
            className={"pointer-events-none z-10 flex size-10 shrink-0 items-center justify-center rounded-full sm:size-11 " +
              (isDark ? "bg-blue-600/20 text-blue-200" : "bg-blue-50 text-blue-700")}>
            <UserRound size={22} />
          </span>
          <div className="pointer-events-none z-10 min-w-0 flex-1">
            <h2 id={headingId} className="truncate text-base font-semibold">{displayName}</h2>
            <p role="status"
              className={"mt-0.5 min-h-4 text-xs [overflow-wrap:anywhere] md:truncate " +
                (recipientActivity === "Online" ? isDark ? "text-blue-300" : "text-blue-600" : muted)}>
              {recipientActivity}
            </p>
          </div>
        </div>
        {typeof onBack === "function" && (
          <ChatActions key={selectionKey} onClose={onBack} conversation={conversation} contactName={contactName} onAction={onConversationAction} actionBusy={actionBusy} pendingConversationId={pendingConversationId}
            isBlocked={blocked} blockBusy={blocks?.busy || blocks?.loading}
            onBlock={() => blocked ? blocks.setBlocked(conversation, false) : onConversationAction("block", conversation)} />
        )}
      </header>
      {session.error && !session.failure?.retryable && !history.requiresSignIn && (
        <p role="alert" className={"px-4 pb-2 text-xs " + muted}>{session.error}</p>
      )}
      {activityError && activityAvailable && (
        <div className={"flex shrink-0 flex-wrap items-center gap-2 px-4 py-2 text-xs " + muted}>
          <p role="alert">{activityError}</p>
          <button type="button" disabled={!activityAvailable}
            onClick={() => {
              if (!activityAvailable) return;
              if (activity.error) activity.retry();
              if (session.receiptError) session.retryReceipts();
            }}
            className="min-h-11 rounded px-2 text-blue-500 focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50">
            Retry activity updates
          </button>
        </div>
      )}

      <span role="status" className="sr-only">
        {history.isLoadingOlder ? "Loading older messages" : ""}
      </span>
      <div
        onScroll={handleScroll}
        onWheel={(event) => {
          if (!event.ctrlKey && event.deltaY < 0) requestOlderWithoutOverflow(event.currentTarget);
        }}
        onKeyDown={(event) => {
          const scrollsUp = ["ArrowUp", "PageUp", "Home"].includes(event.key) ||
            (event.key === " " && event.shiftKey);
          if (event.target === event.currentTarget && scrollsUp && !event.repeat) {
            requestOlderWithoutOverflow(event.currentTarget);
          }
        }}
        onTouchStart={(event) => {
          const touch = event.touches.length === 1 ? event.touches[0] : null;
          touchStartRef.current = touch && { selectionKey, id: touch.identifier, y: touch.clientY };
        }}
        onTouchEnd={(event) => {
          const start = touchStartRef.current;
          touchStartRef.current = null;
          const touch = event.changedTouches[0];
          if (start?.selectionKey === selectionKey && touch?.identifier === start.id &&
              touch.clientY - start.y >= 24) {
            requestOlderWithoutOverflow(event.currentTarget);
          }
        }}
        onTouchCancel={() => { touchStartRef.current = null; }}
        ref={viewportRef}
        role="region"
        aria-label="Message history"
        aria-busy={busy}
        tabIndex={0}
        className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-3 pt-4 pb-3 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-500 sm:px-4 sm:pt-5 lg:px-6"
      >
        {history.isLoadingOlder && (
          <div aria-hidden="true" className="pointer-events-none sticky top-0 z-10 flex h-0 justify-center">
            <span className={"absolute flex size-7 items-center justify-center rounded-full shadow-sm " +
              (isDark ? "bg-[#18243a] text-blue-300" : "bg-white text-blue-600")}>
              <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" />
            </span>
          </div>
        )}
        {history.isLoading && (
          <p
            role="status"
            className={"flex items-center justify-center gap-3 py-10 text-sm " + muted}
          >
            <LoaderCircle
              size={20}
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
            />
            Loading messages...
          </p>
        )}

        {!history.isLoading && history.error && (session.status === "connected" || history.requiresSignIn) && (
          <div className="mb-5 rounded-2xl px-4 py-5 text-center">
            <p
              role="alert"
              className={"text-sm leading-6 " +
                (isDark ? "text-red-300" : "text-red-600")}
            >
              {history.error}
            </p>
            {history.requiresSignIn ? (
              <p className={"mt-3 text-sm leading-6 " + muted}>
                Open your profile menu and choose Logout, then sign in again.
                On mobile, use Back to conversations first.
              </p>
            ) : (
              <button
                ref={retryButtonRef}
                type="button"
                onClick={handleRetry}
                disabled={busy}
                className="mt-3 min-h-11 rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-wait disabled:opacity-60"
              >
                Try again
              </button>
            )}
          </div>
        )}

        {!busy && !history.error && messages.length === 0 && (
          <div role="status" className="flex flex-col items-center py-12 text-center">
            <MessageCircleMore size={38} aria-hidden="true" className={"mb-4 " + muted} />
            <h3 className="font-semibold">No messages yet</h3>
            <p className={"mt-2 text-sm leading-6 " + muted}>
              This conversation has no messages.
            </p>
          </div>
        )}

        <ol aria-label="Messages" className="space-y-2">
          {messages.map((message, index) => {
            const own = Boolean(history.userId) &&
              message.senderId.toLowerCase() === String(history.userId).toLowerCase();
            const emojiOnly = !message.replyToMessageId && emojiOnlyByMessage[index];
            const attachmentBatch = message.attachments?.length > 1;
            const groupedImages = !message.location && message.attachments?.length > 0 &&
              message.attachments.every(attachment => attachment.contentType?.startsWith("image/"));
            const photoAlbum = groupedImages && attachmentBatch;
            const mediaSurface = isDark
              ? "bg-[#111d31] text-slate-100"
              : "bg-white text-slate-900";
            const albumSurface = own
              ? isDark
                ? "bg-[#152642] text-slate-100"
                : "bg-blue-50 text-slate-900"
              : mediaSurface;
            const locationOnly = Boolean(message.location && !message.attachments?.length);
            const compactMedia = groupedImages || locationOnly;
            const receiptStatus = own ? getReceiptStatus(message) : null;
            const ReceiptIcon = receiptStatus === "Sent" ? Check : CheckCheck;
            const timestamp = formatMessageTimestamp(message.sentAt);
            const previousTimestamp = index > 0
              ? formatMessageTimestamp(messages[index - 1].sentAt) : null;
            // Derive boundaries from the merged list, never from individual pages.
            const showDate = timestamp && timestamp.dayKey !== previousTimestamp?.dayKey;

            return (
              <Fragment key={message.id}>
                {showDate && (
                  <li className="flex justify-center py-2">
                    <time dateTime={timestamp.dayKey}
                      className={"rounded-full border px-3 py-1 text-[11px] font-medium " +
                        (isDark ? "border-[#293854] bg-[#111d31] text-slate-300" :
                          "border-slate-200 bg-slate-100 text-slate-600")}>
                      {timestamp.dayLabel}
                    </time>
                  </li>
                )}
                <li data-message-id={message.id} tabIndex={-1}
                  onFocusCapture={() => { if (!message.isDeletedForEveryone) setReactionTarget((current) => current?.mode === "picker" || (current?.id === message.id && current.mode === "bar") ? current : { id: message.id, mode: "trigger" }); }}
                  onMouseEnter={(event) => { if (event.sourceCapabilities?.firesTouchEvents || messageTouchStartRef.current) return; window.clearTimeout(reactionDismissTimerRef.current); if (!message.isDeletedForEveryone) setReactionTarget((current) => current?.mode === "picker" || (current?.id === message.id && current.mode === "bar") ? current : { id: message.id, mode: "trigger" }); }}
                  onMouseLeave={(event) => { if (event.currentTarget.contains(event.relatedTarget)) return; reactionDismissTimerRef.current = window.setTimeout(() => setReactionTarget((current) => current?.mode === "trigger" && current.id === message.id ? null : current), 180); }}
                  onTouchStart={(event) => {
                    const touch = event.touches.length === 1 ? event.touches[0] : null;
                    setTouchMessageId(touch ? message.id : null);
                    messageTouchStartRef.current = touch && !event.target.closest?.("button, a, input, textarea, audio, video")
                      ? { id: message.id, touchId: touch.identifier, x: touch.clientX, y: touch.clientY, time: Date.now() } : null;
                  }}
                  onTouchMove={(event) => {
                    const start = messageTouchStartRef.current;
                    const touch = event.touches[0];
                    if (start && (event.touches.length !== 1 || !touch || Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10))
                      { messageTouchStartRef.current = null; setReactionTarget(null); }
                  }}
                  onTouchCancel={() => { messageTouchStartRef.current = null; }}
                  onTouchEnd={(event) => {
                    const start = messageTouchStartRef.current;
                    messageTouchStartRef.current = null;
                    const touch = event.changedTouches[0];
                    if (!start || start.id !== message.id || touch?.identifier !== start.touchId ||
                        message.isDeletedForEveryone || Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10) return;
                    if (Date.now() - start.time >= 350) {
                      const anchor = event.currentTarget.querySelector('[aria-haspopup="menu"]');
                      if (anchor) { event.preventDefault(); toggleMessageMenu({ currentTarget: anchor }, message, own); }
                    }
                  }}
                  onContextMenu={(event) => { if (!message.isDeletedForEveryone) { event.preventDefault(); setReactionTarget({ id: message.id, mode: "bar" }); } }}
                  className={"group flex rounded-lg focus-visible:outline-2 focus-visible:outline-blue-500 " + (own ? "justify-end" : "justify-start")}>
                  <div className={"min-w-0 " + (locationOnly ? "w-72 " : attachmentBatch ? "w-84 " : "") + (compactMedia
                    ? "max-w-[min(90%,24rem)] sm:max-w-[min(80%,24rem)] lg:max-w-[min(70%,24rem)]"
                    : "max-w-[90%] sm:max-w-[80%] lg:max-w-[70%]") + (photoAlbum ? ` rounded-xl border ${imageBorder} ${albumSurface}` : "")}>
                    <div ref={(element) => { if (element) bubbleRefs.current.set(message.id, element); else bubbleRefs.current.delete(message.id); }} data-message-bubble className={compactMedia
                      ? `${locationOnly || attachmentBatch ? "w-full" : "w-fit"} relative min-w-0 max-w-full ${own ? "ml-auto" : ""} ${photoAlbum ? "" : `rounded-xl border ${imageBorder} ${mediaSurface}`}`
                      : `${attachmentBatch ? "w-full" : "w-fit"} flex min-w-0 max-w-full items-start gap-1 ` +
                      (emojiOnly ? "" : "rounded-2xl px-3 py-2 shadow-sm " +
                        (own ? "rounded-br-md bg-blue-600 text-white" :
                          isDark ? "rounded-bl-md bg-[#1b2b45] text-slate-100" :
                            "rounded-bl-md border border-slate-200 bg-white text-slate-900"))}>
                      <div className={compactMedia ? "min-w-0 overflow-hidden rounded-xl" : "min-w-0 flex-1"}>
                        <span className="sr-only">{own ? "You" : displayName}: </span>
                        {!message.isDeletedForEveryone && message.replyToMessageId && (
                          <div className={compactMedia ? "p-2" : "mb-1"}>
                            <ReplyQuote preview={message.replyPreview} userId={session.userId}
                              onJump={message.replyPreview?.senderId ? () => {
                                setReplyNotice(jumpToMessage(message.replyToMessageId, true) ? null : message.id);
                              } : undefined} />
                            {replyNotice === message.id && <span role="status" className="text-xs">Message unavailable</span>}
                          </div>
                        )}
                        <MessageAttachments attachments={message.attachments} groupedImages={groupedImages} imageBorder={imageBorder} messageLayout incomingImages={!own} />
                        <MessageLocation location={message.location} embedded={locationOnly} />
                        {/* Keep long captions within the intrinsic width of the image frame. */}
                        {message.text && <p className={"chat-flag-text whitespace-pre-wrap [overflow-wrap:anywhere] " +
                          (emojiOnly ? "text-3xl leading-tight sm:text-4xl" : "text-sm leading-5") +
                          (groupedImages ? " px-2 py-1.5 [contain:inline-size]" : locationOnly ? " px-2.5 py-1.5" : "")}>
                          {message.text}
                        </p>}
                      </div>
                      <button type="button"
                        id={`message-menu-trigger-${message.id}`}
                        aria-label={`Actions for message${message.text ? `: ${message.text.slice(0, 80)}` : ""}`}
                        aria-haspopup="menu" aria-expanded={messageMenu?.id === message.id}
                        onClick={(event) => toggleMessageMenu(event, message, own)}
                        className={(compactMedia
                          ? "absolute right-1 top-1 z-10 bg-black/60 text-white hover:bg-black/80 "
                          : "-mr-1 -mt-1 bg-black/10 text-current hover:bg-black/20 ") +
                          `flex size-7 shrink-0 items-center justify-center self-start rounded-full shadow-sm transition-opacity duration-150 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-blue-400 group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:transition-none ${touchMessageId === message.id || messageMenu?.id === message.id ? "opacity-100" : "opacity-0"}`}>
                        <ChevronDown size={15} aria-hidden="true" />
                      </button>
                    </div>
                    {!message.isDeletedForEveryone && !!message.reactions?.length && <div className={`relative z-10 -mt-2 flex px-2 ${own ? "justify-end" : "justify-start"}`}>
                      <button type="button" onClick={(event) => openReactionDetails(message, event.currentTarget)}
                        aria-label={`${message.reactions.reduce((sum, reaction) => sum + reaction.count, 0)} reactions, view who reacted: ${message.reactions.map((reaction) => `${reaction.emoji} ${reaction.count}`).join(", ")}`}
                        className={`flex items-center rounded-full border px-2 py-0.5 shadow-sm transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 ${isDark ? "border-slate-700/80 bg-[#252a31] text-slate-100 hover:bg-[#30363f]" : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"}`}>
                        <span className="flex items-center">
                          {message.reactions.slice(0, 3).map((reaction, reactionIndex) => <span key={reaction.emoji}
                            className={`relative text-[15px] leading-5 ${reactionIndex ? "-ml-1" : ""}`}>{reaction.emoji}</span>)}
                        </span>
                        <span className="pl-1.5 text-xs font-medium tabular-nums">{message.reactions.reduce((sum, reaction) => sum + reaction.count, 0)}</span>
                      </button>
                    </div>}
                    <div className={"flex min-w-0 flex-wrap items-center justify-end gap-1 text-[11px] " + (photoAlbum ? "px-2 pb-1 " : "mt-1 px-1 ") + muted}>
                      {message.editedAt && <span className="mr-auto">Edited</span>}
                      {timestamp ? (
                        <time dateTime={timestamp.iso} title={timestamp.full} aria-label={timestamp.full}>
                          {timestamp.label}
                        </time>
                      ) : <span>Time unavailable</span>}
                      {own && (
                        <span title={receiptStatus}
                          className={"inline-flex w-4 shrink-0 items-center justify-center " +
                            (receiptStatus === "Read"
                              ? isDark ? "text-blue-400" : "text-blue-600"
                              : muted)}>
                          <span className="sr-only">{receiptStatus}</span>
                          <ReceiptIcon size={15} aria-hidden="true" />
                        </span>
                      )}
                    </div>
                  </div>
                </li>
              </Fragment>
            );
          })}
        </ol>
      </div>
      {/* Reserve room so the typing bubble cannot move the history or composer. */}
      <div role="status" className="flex h-7 shrink-0 items-center px-4 sm:px-6">
        {showTyping && (
          <>
            <span className="sr-only">{displayName} is typing</span>
            <span aria-hidden="true"
              className={"inline-flex items-center gap-1.5 rounded-full rounded-bl-md px-2.5 py-2 " +
                (isDark ? "bg-[#1b2b45] text-slate-400" : "border border-slate-200 bg-white text-slate-500")}>
              <span className="size-1.5 animate-bounce rounded-full bg-current motion-reduce:animate-none" />
              <span className="size-1.5 animate-bounce rounded-full bg-current [animation-delay:120ms] motion-reduce:animate-none" />
              <span className="size-1.5 animate-bounce rounded-full bg-current [animation-delay:240ms] motion-reduce:animate-none" />
            </span>
          </>
        )}
      </div>
      {blocked ? <div className="shrink-0 border-t border-slate-500/20 p-4 text-center">
        <p className={`mb-2 text-sm ${muted}`}>You blocked this contact.</p>
        <button type="button" disabled={blocks.busy} onClick={() => blocks.setBlocked(conversation, false)}
          className="min-h-11 rounded-xl bg-blue-600 px-5 py-2 font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50">Unblock User</button>
      </div> : <MessageComposer key={conversation.conversationId} conversationId={conversation.conversationId}
        value={activeEdit ? editText : draft}
        onChange={activeEdit ? (text) => { setEditText(text); setEditError(""); } : onDraftChange}
        onSend={sendReply} reply={reply} replyPreview={replyOriginal && previewFromMessage(replyOriginal)}
        onCancelReply={() => setReplySelection(null)} userId={session.userId} editing={activeEdit} onSaveEdit={saveEdit} onCancelEdit={cancelEdit}
        onTypingInput={onTypingInput} stopTyping={stopTyping}
        pending={activeEdit ? editBusy : Boolean(session.sending?.pending)}
        disabled={blocks?.loading || blocks?.busy || session.status !== "connected" || session.requiresSignIn || busy || Boolean(history.error)}
        error={activeEdit ? editError : session.sending?.conversationId === conversation.conversationId ? session.sending.error : ""} />}
      {blocks?.error && <p role="alert" className="px-4 py-2 text-sm">{blocks.error} <button type="button" className="min-h-11 underline" onClick={blocks.retry}>Retry</button></p>}
      {messageMenu && createPortal(
        <div ref={messageMenuRef} role="menu" aria-labelledby={`message-menu-trigger-${messageMenu.id}`}
          style={{ left: messageMenu.left, top: messageMenu.top, width: messageMenu.width, maxHeight: messageMenu.maxHeight }}
          className={`fixed z-[100] w-60 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-2xl border p-1.5 shadow-[0_8px_28px_rgba(0,0,0,.35)] transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none ${messageMenu.visible ? "scale-100 opacity-100" : "scale-95 opacity-0"} ${isDark ? "border-[#303b45] bg-[#202c33] text-[#e9edef]" : "border-slate-200 bg-white text-slate-700 [&>button:hover]:bg-slate-100"}`}>
          {messageMenu.own && menuMessage && messages.some((message) => message.id === menuMessage.id && !message.isDeletedForEveryone) &&
            !blocked && !activeEdit && !session.sending?.pending &&
            session.status === "connected" && !session.requiresSignIn && <button type="button" role="menuitem"
              onClick={() => { closeMessageMenu(); setReactionDialog(null); setContactInfoKey(null); setMessageInfoSelection({ id: menuMessage.id, selectionKey }); }}
              className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3.5 text-left text-[15px] hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-blue-500">
              <Info size={17} aria-hidden="true" /> Message info
            </button>}
          {menuMessage && messages.some((message) => message.id === menuMessage.id && !message.isDeletedForEveryone) &&
            !blocked && !activeEdit && !session.sending?.pending &&
            session.status === "connected" && !session.requiresSignIn && <button type="button" role="menuitem"
              onClick={() => {
                setMessageMenu(null);
                setReplySelection({ id: menuMessage.id, selectionKey });
              }}
              className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3.5 text-left text-[15px] hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-blue-500">
              <Reply size={15} aria-hidden="true" /> Reply
            </button>}
          {menuMessage && !menuMessage.isDeletedForEveryone && <button type="button" role="menuitem" onClick={() => { setMessageMenu(null); openReactionPicker(menuMessage.id, messageMenu.anchor); }} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3.5 text-left text-[15px] hover:bg-white/10"><span className="text-lg">{String.fromCodePoint(0x1f60a)}</span> React</button>}
          {canEditMenuMessage && <button type="button" role="menuitem"
            onClick={() => { setMessageMenu(null); beginEdit(menuMessage); }}
            className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3.5 text-left text-[15px] hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-blue-500">
            <Pencil size={15} aria-hidden="true" /> Edit
          </button>}
          {canEditMenuMessage && <div role="separator" className="my-1 border-t border-slate-500/20" />}
          <button type="button" role="menuitem"
            onClick={() => { setMessageMenu(null); requestDelete(menuMessage, false, messageMenu.anchor); }}
            className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3.5 text-left text-[15px] hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-blue-500">
            <Trash2 size={15} aria-hidden="true" /> Delete for Me
          </button>
          {canDeleteForEveryone && <button type="button" role="menuitem"
            onClick={() => { setMessageMenu(null); requestDelete(menuMessage, true, messageMenu.anchor); }}
            className="flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-slate-500/10 focus-visible:outline-2 focus-visible:outline-blue-500">
            <Trash2 size={15} aria-hidden="true" /> Delete for Everyone
          </button>}
        </div>, document.body,
      )}
      {reactionError && <div role="alert" className="fixed bottom-20 left-1/2 z-[120] -translate-x-1/2 rounded-xl bg-red-700 px-4 py-2 text-sm text-white">{reactionError}</div>}
      {reactionDialog && reactionDialogMessage && reactionDialogPosition && createPortal(
        <section ref={reactionDialogRef} role="dialog" aria-label="Message reactions"
          className={`fixed z-[130] flex flex-col overflow-hidden rounded-2xl border shadow-2xl ${isDark ? "border-[#303030] bg-[#202020] text-white" : "border-slate-200 bg-white text-slate-900"}`}
          style={{ left: reactionDialogPosition.left, top: reactionDialogPosition.top, width: reactionDialogPosition.width, height: reactionDialogPosition.height }}>
          <header className="flex shrink-0 items-center justify-between px-4 py-2.5">
            <h2 className="text-base font-semibold">{totalReactionCount} {totalReactionCount === 1 ? "reaction" : "reactions"}</h2>
            <button type="button" aria-label="Close reactions" onClick={() => setReactionDialog(null)} className="flex size-8 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-blue-500"><X size={18} aria-hidden="true" /></button>
          </header>
          <div role="group" aria-label="All reaction types" className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b px-3 pb-2.5 [scrollbar-width:none]">
            <button type="button" aria-label="Add reaction" title="Add reaction" onClick={() => { const id = reactionDialog.messageId; setReactionDialog(null); openReactionPicker(id); }} className={`flex size-9 shrink-0 items-center justify-center rounded-full border ${isDark ? "border-[#3a3a3a] text-slate-300 hover:bg-white/10" : "border-slate-200 text-slate-600 hover:bg-slate-100"}`}><Plus size={18} aria-hidden="true" /></button>
            {reactionDialogMessage.reactions.map((reaction) => <span key={reaction.emoji} aria-label={`${reaction.emoji}, ${reaction.count}`} className={`flex h-9 shrink-0 items-center gap-1 rounded-full border px-2.5 text-sm ${isDark ? "border-transparent bg-white/5" : "border-slate-200 bg-slate-50"}`}><span>{reaction.emoji}</span><span className="font-semibold">{reaction.count}</span></span>)}
          </div>
          <ul aria-label="All reactors" className="min-h-0 flex-1 divide-y overflow-y-auto px-3">
            {reactionDialogParticipants.map((participant, index) => {
              const name = participant.isViewer ? "You" : participant.name;
              const content = <><span className={`flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${isDark ? "bg-[#363636] text-slate-200" : "bg-slate-200 text-slate-700"}`}>{name.slice(0, 1).toUpperCase()}</span><span className="min-w-0 flex-1 text-left"><span className="block truncate text-sm font-medium">{name}</span>{participant.isViewer && <span className="block text-xs text-slate-400">Click to remove</span>}</span><span className="text-xl" aria-hidden="true">{participant.emoji}</span></>;
              return <li key={`${participant.name}-${participant.emoji}-${index}`} className="flex min-h-14 items-center">{participant.isViewer
                ? <button type="button" aria-label={`Remove your ${participant.emoji} reaction`} onClick={() => void react(reactionDialogMessage, null)} className="flex w-full items-center gap-3 rounded-lg py-2 focus-visible:outline-2 focus-visible:outline-blue-500">{content}</button>
                : <div className="flex w-full items-center gap-3 py-2">{content}</div>}</li>;
            })}
            {!reactionDialogParticipants.length && <li className="py-5 text-sm text-slate-400">No reactions yet.</li>}
          </ul>
        </section>, document.body)}
      {deleteDialog && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
        <div ref={deleteDialogRef} role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby="delete-message-title"
          onKeyDown={(event) => {
            if (event.key !== "Tab") return;
            const controls = [...deleteDialogRef.current.querySelectorAll("button:not(:disabled)")];
            if (!controls.length) { event.preventDefault(); deleteDialogRef.current.focus(); return; }
            if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1)?.focus(); }
            else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus(); }
          }}
          className={`max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-2xl border p-4 shadow-2xl sm:p-5 ${isDark ? "border-[#293854] bg-[#111d31] text-white" : "border-slate-200 bg-white text-slate-900"}`}>
          <h2 id="delete-message-title" className="text-lg font-semibold">{deleteDialog.everyone ? "Delete for everyone?" : "Delete for me?"}</h2>
          <p className="mt-3 text-sm leading-6 opacity-80">{deleteDialog.everyone ? "This message and its attachments will be replaced by a deletion notice for both participants." : "This message and its attachments will disappear from your view only. The other participant will keep them."}</p>
          {deleteError && <p role="alert" className="mt-3 text-sm text-red-500">{deleteError}</p>}
          <div className="mt-5 flex justify-end gap-2"><button ref={deleteCancelRef} type="button" disabled={deleteBusy} onClick={closeDelete} className="min-h-11 rounded-xl px-4 text-sm focus-visible:outline-2 focus-visible:outline-blue-500">Cancel</button><button type="button" disabled={deleteBusy} onClick={confirmDelete} className="min-h-11 rounded-xl bg-red-600 px-4 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-60">{deleteBusy ? "Deleting…" : "Delete"}</button></div>
        </div>
      </div>}
    </section>
    {activeReactionTarget?.mode === "picker" && reactionPosition && <EmojiPickerPopover id={`reaction-picker-${activeReactionTarget.id}`} isDark={isDark} anchored position={reactionPosition} anchorRef={reactionAnchorRef} onDismiss={() => setReactionTarget(null)} onSelect={(emoji) => { const message = messages.find((item) => item.id === activeReactionTarget.id); if (message) void react(message, emoji); }} />}
      {activeReactionTarget?.mode === "trigger" && reactionTriggerPosition && createPortal(
        <button type="button" data-reaction-trigger={activeReactionTarget.id} aria-label="Open reaction options" title="React to message"
          onMouseEnter={() => window.clearTimeout(reactionDismissTimerRef.current)}
          onMouseLeave={() => { reactionDismissTimerRef.current = window.setTimeout(() => setReactionTarget((current) => current?.id === activeReactionTarget.id && current.mode === "trigger" ? null : current), 180); }}
          onClick={() => { window.clearTimeout(reactionDismissTimerRef.current); setReactionTarget({ id: activeReactionTarget.id, mode: "bar" }); }}
          className={`fixed z-[106] flex size-9 items-center justify-center text-slate-400 transition-transform duration-150 hover:scale-110 hover:text-blue-400 focus-visible:outline-2 focus-visible:outline-blue-500 motion-reduce:transition-none ${isDark ? "" : "hover:text-blue-600"}`}
          style={{ left: reactionTriggerPosition.left, top: reactionTriggerPosition.top }}>
          <Smile size={21} strokeWidth={1.8} aria-hidden="true" />
        </button>, document.body)}
      {activeReactionTarget?.mode === "bar" && reactionBarPosition && reactionBarPosition.width >= 100 && createPortal(
        <div role="toolbar" aria-label="Quick reactions" onMouseEnter={() => window.clearTimeout(reactionDismissTimerRef.current)} className={`fixed z-[105] flex items-center gap-0.5 overflow-x-auto rounded-full border p-1 [scrollbar-width:none] shadow-[0_4px_18px_rgba(0,0,0,.35)] backdrop-blur-md ${isDark ? "border-[#303b45] bg-[#202c33]/95 text-white" : "border-slate-200 bg-white/95 text-slate-800"}`} style={{ left: reactionBarPosition.left, top: reactionBarPosition.top, width: reactionBarPosition.width }}>
          {["\u{1F44D}","\u2764\uFE0F","\u{1F602}","\u{1F62E}","\u{1F622}","\u{1F64F}"].map((emoji) => <button key={emoji} type="button" aria-label={`React ${emoji}`} onClick={() => { const message = messages.find((m) => m.id === activeReactionTarget.id); if (message) void react(message, emoji); }} className="flex size-9 shrink-0 items-center justify-center rounded-full text-xl transition-transform duration-150 hover:scale-125 hover:bg-slate-500/15 focus-visible:outline-2 focus-visible:outline-blue-500 motion-reduce:transition-none">{emoji}</button>)}
          <span aria-hidden="true" className="mx-0.5 h-6 w-px bg-slate-400/40" />
          <button type="button" aria-label="More reactions" onClick={() => openReactionPicker(activeReactionTarget.id)} className="flex size-9 shrink-0 items-center justify-center rounded-full text-xl hover:bg-slate-500/15 focus-visible:outline-2 focus-visible:outline-blue-500" title="More reactions">+</button>
        </div>, document.body)}
      {messageInfoOpen && (
        <div className="absolute inset-0 z-20 flex min-h-0 min-w-0 flex-col overflow-hidden max-[1099px]:[&>*]:w-full max-[1099px]:[&>*]:max-w-none max-[1099px]:[&>*]:min-w-0 max-[1099px]:[&>*]:min-h-0 max-[1099px]:[&>*]:flex-1 min-[1100px]:contents">
          <MessageInfoPanel message={messageInfoMessage} isDark={isDark} onClose={() => {
            setMessageInfoSelection(null);
            window.requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }));
          }} />
        </div>
      )}
      {contactInfoOpen && (
      <ContactInfoPanel key={selectionKey} id={contactInfoId} conversation={conversation} displayName={displayName}
        contactName={contactName} onSaveContactName={onSaveContactName} history={history} isDark={isDark}
        actionBusy={actionBusy} blocked={blocked} blockBusy={blocks?.busy || blocks?.loading} blockError={blocks?.error}
        onAction={onConversationAction && ((action) => onConversationAction(action, conversation))}
        onUnblock={() => blocks?.setBlocked(conversation, false)} onBack={onBack}
        onLoadOlder={() => { if (viewportRef.current) requestOlder(viewportRef.current); }}
        onRetryHistory={handleRetry} onJumpToMessage={jumpToMessage} onClose={closeContactInfo} />
    )}
    </div>
  );
}
