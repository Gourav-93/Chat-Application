/**
 * File: ConversationList.jsx
 * Purpose: Displays searchable conversation summaries with username-first titles.
 * Responsibilities:
 * 1. Render selectable rows with conversation summaries, full-row highlights, and an accessible action chevron.
 * 2. Filter loaded conversations locally by username or mobile number.
 * 3. Keep cached rows and unread counts visible across outages and show access errors quietly.
 * 4. Keep list scrolling independent of the dashboard header and search input.
 * 5. Notify the parent of successful unfiltered list changes and restore focus.
 * 6. Hide the private folder and reveal it only for an exact Secret Code match.
 */

import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  EllipsisVertical,
  ImageOff,
  LoaderCircle,
  LockKeyhole,
  LockKeyholeOpen,
  MessageCircleMore,
  MessageSquareX,
  Search,
  Trash2,
  UserRound,
  UserRoundCheck,
  UserRoundX,
  X,
} from "lucide-react";
import { ThemeContext } from "../../../app/ThemeContext";
import { AuthContext } from "../../../app/AuthContext";
import useConversations from "../Hooks/useConversations";
import useSecretCodeSearch from "../Hooks/useSecretCodeSearch";
import { getDisplayName } from "../../../shared/lib/displayIdentity";

// Shared by the list and chat header. Native popovers escape scroll clipping
// while remaining inside the dashboard's privacy-activity boundary.
export function ChatActions({
  conversation,
  contactName,
  onAction,
  onClose,
  onBlock,
  isBlocked = false,
  blockBusy = false,
  actionBusy = false,
  pendingConversationId,
  triggerVariant = "header",
}) {
  const { isDark = true } = useContext(ThemeContext) || {};
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const id = useId();
  const pending =
    actionBusy && pendingConversationId === conversation.conversationId;
  const listTrigger = triggerVariant === "list";
  const TriggerIcon = listTrigger ? ChevronDown : EllipsisVertical;
  // Hide only the icon on mouse-only devices so the action target keeps its size.
  const triggerIconClass =
    listTrigger && !open
      ? "[@media(hover:hover)_and_(pointer:fine)_and_(not_(any-pointer:coarse))]:opacity-0 group-hover/conversation-row:opacity-100 group-focus-within/conversation-row:opacity-100"
      : undefined;

  useLayoutEffect(() => {
    if (!open) return undefined;
    const panel = panelRef.current;
    const position = () => {
      const anchor = triggerRef.current.getBoundingClientRect();
      const viewport = window.visualViewport;
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? window.innerWidth;
      const height = viewport?.height ?? window.innerHeight;
      panel.style.maxHeight = `${Math.max(44, height - 16)}px`;
      panel.style.maxWidth = `${Math.max(44, width - 16)}px`;
      const bounds = panel.getBoundingClientRect();
      panel.style.left = `${Math.max(left + 8, Math.min(anchor.right - bounds.width, left + width - bounds.width - 8))}px`;
      const below = anchor.bottom + 4;
      panel.style.top = `${Math.max(top + 8, Math.min(below + bounds.height <= top + height - 8 ? below : anchor.top - bounds.height - 4, top + height - bounds.height - 8))}px`;
    };
    position();
    panel
      .querySelector("button:not(:disabled)")
      ?.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    document.addEventListener("scroll", position, true);
    window.visualViewport?.addEventListener("resize", position);
    window.visualViewport?.addEventListener("scroll", position);
    return () => {
      window.removeEventListener("resize", position);
      document.removeEventListener("scroll", position, true);
      window.visualViewport?.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("scroll", position);
    };
  }, [open]);

  const close = () => {
    panelRef.current?.hidePopover();
    triggerRef.current?.focus({ preventScroll: true });
  };
  const act = (action) => {
    if (actionBusy) return;
    close();
    onAction?.(action, conversation);
  };
  const itemClass =
    "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-500/10 focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50";
  const ArchiveIcon = conversation.isArchived ? ArchiveRestore : Archive;
  const LockIcon = conversation.isLocked ? LockKeyholeOpen : LockKeyhole;
  const BlockIcon = isBlocked ? UserRoundCheck : UserRoundX;
  return (
    <div
      className={
        listTrigger ? "absolute right-1 bottom-1" : "shrink-0"
      }
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          panelRef.current?.hidePopover();
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        popoverTarget={id}
        aria-expanded={open}
        aria-controls={id}
        aria-label={
          pending
            ? "Updating chat"
            : `Actions for ${contactName || getDisplayName(conversation.otherUserName, conversation.otherUserMobileNumber)}`
        }
        aria-busy={pending}
        disabled={actionBusy}
        className={`flex items-center justify-center rounded-xl focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50 ${listTrigger ? "h-9 w-11" : "size-11 hover:bg-slate-500/10"} ${isDark ? "text-slate-400" : "text-slate-500"}`}
      >
        {pending ? (
          <LoaderCircle
            size={18}
            className="animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
        ) : (
          <TriggerIcon
            size={listTrigger ? 16 : 18}
            className={triggerIconClass}
            aria-hidden="true"
          />
        )}
      </button>
      <div
        ref={panelRef}
        id={id}
        popover="auto"
        onToggle={(event) => setOpen(event.newState === "open")}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
        className={`fixed m-0 w-48 overflow-y-auto rounded-xl border p-1 shadow-xl ${isDark ? "border-[#293854] bg-[#111d31] text-slate-200" : "border-slate-200 bg-white text-slate-700"}`}
      >
        {listTrigger && (
          <>
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => act("archive")}
              className={itemClass}
            >
              <ArchiveIcon size={18} className="shrink-0" aria-hidden="true" />
              {conversation.isArchived ? "Unarchive chat" : "Archive chat"}
            </button>
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => act(conversation.isLocked ? "unlock" : "lock")}
              className={itemClass}
            >
              <LockIcon size={18} className="shrink-0" aria-hidden="true" />
              {conversation.isLocked ? "Remove chat lock" : "Lock chat"}
            </button>
          </>
        )}
        {onBlock && (
          <button
            type="button"
            disabled={actionBusy || blockBusy}
            onClick={() => {
              close();
              onBlock();
            }}
            className={itemClass}
          >
            <BlockIcon size={18} className="shrink-0" aria-hidden="true" />
            {isBlocked ? "Unblock User" : "Block User"}
          </button>
        )}
        <button
          type="button"
          disabled={actionBusy}
          onClick={() => act("clear-messages")}
          className={itemClass}
        >
          <MessageSquareX size={18} className="shrink-0" aria-hidden="true" />
          Clear messages
        </button>
        <button
          type="button"
          disabled={actionBusy}
          onClick={() => act("clear-media")}
          className={itemClass}
        >
          <ImageOff size={18} className="shrink-0" aria-hidden="true" />
          Clear media
        </button>
        <button
          type="button"
          disabled={actionBusy}
          onClick={() => act("delete-chat")}
          className={itemClass}
        >
          <Trash2 size={18} className="shrink-0" aria-hidden="true" />
          Delete chat
        </button>
        {onClose && (
          <button
            type="button"
            onClick={() => {
              close();
              onClose();
            }}
            className={itemClass}
          >
            <X size={18} className="shrink-0" aria-hidden="true" />
            Close chat
          </button>
        )}
      </div>
    </div>
  );
}

function formatTimestamp(value) {
  if (!value) return null;
  const date = new Date(value);
  // Missing or malformed timestamps should never crash the entire sidebar.
  if (!Number.isFinite(date.getTime())) return null;
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  return {
    iso: date.toISOString(),
    label: new Intl.DateTimeFormat(
      undefined,
      isToday
        ? { hour: "numeric", minute: "2-digit" }
        : {
            month: "short",
            day: "numeric",
            ...(date.getFullYear() !== now.getFullYear()
              ? { year: "numeric" }
              : {}),
          },
    ).format(date),
    full: date.toLocaleString(),
  };
}

export default function ConversationList({
  onSelect,
  getContactName,
  selectedConversationId,
  onConversationsLoaded,
  focusRequest,
  backendUnavailable = false,
  refreshKey = 0,
  section = "normal",
  onAction,
  sections,
  onSectionOpen,
  chatLockSettings,
  onOpenRevealed,
  actionBusy = false,
  pendingConversationId,
  sectionsError = "",
  onRetry,
} = {}) {
  const theme = useContext(ThemeContext);
  const auth = useContext(AuthContext);
  const userId = auth?.isAuthenticated ? auth.user?.userId : null;
  const isDark = theme?.isDark ?? true;
  const {
    conversations,
    isLoading,
    isRefreshing,
    snapshotReady,
    hasSnapshot,
    accessError,
    hasMore,
    loadMore,
  } = useConversations(refreshKey, section);
  const [query, setQuery] = useState("");
  const [composing, setComposing] = useState(false);
  const resultsRef = useRef(null);
  const { revealAvailable, takeGrant } = useSecretCodeSearch(
    query,
    section === "normal" &&
      !!userId &&
      !backendUnavailable &&
      chatLockSettings?.hideLockedChats === true &&
      sections?.hasLockedChats === true,
    composing,
  );
  useLayoutEffect(() => {
    if (revealAvailable && resultsRef.current) resultsRef.current.scrollTop = 0;
  }, [revealAvailable]);
  const searchId = useId();
  const listId = useId();
  const containerRef = useRef(null);
  const searchRef = useRef(null);
  const lastNotifiedRef = useRef(null);

  useEffect(() => {
    // Notify only after a successful server response, even when cached rows are visible.
    if (
      !userId ||
      !snapshotReady ||
      typeof onConversationsLoaded !== "function"
    )
      return;

    const signature = JSON.stringify(conversations);
    const previous = lastNotifiedRef.current;
    if (
      previous?.userId === userId &&
      previous.refreshKey === refreshKey &&
      previous.signature === signature
    )
      return;

    // Record before notifying: callback identity changes cannot cause loops.
    // A refresh must notify even if an existing conversation produced identical data.
    lastNotifiedRef.current = { userId, signature, refreshKey };
    onConversationsLoaded(conversations, refreshKey);
  }, [userId, snapshotReady, conversations, onConversationsLoaded, refreshKey]);

  useEffect(() => {
    if (!focusRequest) return;
    const rows = containerRef.current?.querySelectorAll(
      "[data-conversation-id]",
    );
    const row = Array.from(rows || []).find(
      (button) =>
        !button.disabled &&
        button.dataset.conversationId === String(focusRequest.conversationId),
    );
    // A filtered-out or removed row falls back to the preserved search input.
    (row || searchRef.current)?.focus();
  }, [focusRequest]);

  const muted = isDark ? "text-slate-400" : "text-slate-500";
  const showLockedFolder =
    sections?.hasLockedChats && chatLockSettings?.hideLockedChats === false;
  const mainHasFolders =
    section === "normal" &&
    (sections?.hasArchivedChats || showLockedFolder || revealAvailable);
  const searchQuery = query.trim().toLocaleLowerCase();
  const filtered = conversations.filter(
    (conversation) =>
      getContactName?.(conversation.otherUserId)?.toLocaleLowerCase().includes(searchQuery) ||
      conversation.otherUserName.toLocaleLowerCase().includes(searchQuery) ||
      (conversation.otherUserMobileNumber ?? "")
        .toLocaleLowerCase()
        .includes(searchQuery),
  );

  let content = null;
  if (accessError && !hasSnapshot) {
    content = null;
  } else if (isLoading && !backendUnavailable) {
    content = (
      <div
        role="status"
        className={
          "flex min-h-48 items-center justify-center gap-3 px-6 text-sm " +
          muted
        }
      >
        <LoaderCircle
          size={20}
          className="animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
        Loading conversations...
      </div>
    );
  } else if (conversations.length === 0 && hasSnapshot && !revealAvailable) {
    content = (
      <div
        role="status"
        className="flex min-h-48 flex-col items-center justify-center px-6 py-8 text-center"
      >
        <MessageCircleMore
          size={42}
          className={"mb-4 " + muted}
          aria-hidden="true"
        />
        <h2 className="font-semibold">
          {section === "locked"
            ? "No locked chats"
            : section === "archived"
              ? "No archived chats"
              : mainHasFolders
                ? "No other chats"
                : "No conversations yet"}
        </h2>
        <p className={"mt-2 max-w-xs text-sm leading-6 " + muted}>
          {section === "normal"
            ? mainHasFolders
              ? "Your chats are in the folders above."
              : "Start a new chat to begin."
            : section === "locked"
              ? "Lock a chat from its action menu."
              : "Archive a chat from its action menu."}
        </p>
      </div>
    );
  } else if (
    conversations.length > 0 &&
    filtered.length === 0 &&
    !revealAvailable
  ) {
    content = (
      <div
        role="status"
        className="flex min-h-48 flex-col items-center justify-center px-6 py-8 text-center"
      >
        <h2 className="font-semibold">
          {hasMore || accessError
            ? "No matches in loaded chats"
            : "No matches in this section"}
        </h2>
        <p className={"mt-2 text-sm leading-6 " + muted}>
          {hasMore
            ? "Load more chats or try another search."
            : "Try another name or mobile number."}
        </p>
      </div>
    );
  } else if (filtered.length > 0) {
    content = (
      <ul aria-label="Conversations" className="px-2 pb-3">
        {filtered.map((conversation) => {
          const contactName = getContactName?.(conversation.otherUserId);
          const displayName = contactName || getDisplayName(
            conversation.otherUserName,
            conversation.otherUserMobileNumber,
          );
          const timestamp = formatTimestamp(conversation.lastMessageAt);
          const unreadCount = conversation.unreadCount;
          const showUnread = unreadCount > 0;
          const unreadLabel = showUnread
            ? `, ${unreadCount} unread ${unreadCount === 1 ? "message" : "messages"}`
            : "";
          const selected =
            selectedConversationId === conversation.conversationId;
          const selectable = typeof onSelect === "function";
          const rowBackground = selected
            ? isDark
              ? "bg-blue-600/20"
              : "bg-blue-50"
            : selectable
              ? isDark
                ? "hover:bg-white/5"
                : "hover:bg-slate-50"
              : "";
          return (
            <li
              key={conversation.conversationId}
              className={
                "group/conversation-row relative rounded-xl border-b transition-colors " +
                (isDark ? "border-[#293854] " : "border-slate-200 ") +
                rowBackground
              }
            >
              <button
                type="button"
                data-conversation-id={conversation.conversationId}
                aria-label={
                  "Open conversation with " + displayName + unreadLabel
                }
                aria-pressed={selected}
                aria-disabled={backendUnavailable || undefined}
                disabled={!selectable}
                onClick={() => onSelect?.(conversation)}
                className="flex w-full min-w-0 gap-3 rounded-xl px-3 py-4 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-500 disabled:cursor-default"
              >
                <span
                  aria-hidden="true"
                  className={
                    "flex size-11 shrink-0 items-center justify-center rounded-full text-sm font-semibold " +
                    (isDark
                      ? "bg-blue-600/20 text-blue-200"
                      : "bg-blue-50 text-blue-700")
                  }
                >
                  <UserRound size={22} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span
                      title={displayName}
                      className="min-w-0 flex-1 truncate text-sm font-semibold"
                    >
                      {displayName}
                    </span>
                    {timestamp && (
                      <time
                        dateTime={timestamp.iso}
                        title={timestamp.full}
                        className={"shrink-0 whitespace-nowrap text-xs " + muted}
                      >
                        {timestamp.label}
                      </time>
                    )}
                  </span>
                  <span className="mt-1 flex min-w-0 items-center gap-2 pr-10">
                    <span
                      className={
                        "chat-flag-text min-w-0 flex-1 truncate text-sm " +
                        muted
                      }
                    >
                      {conversation.lastMessage?.trim() || "No messages yet"}
                    </span>
                    {showUnread && (
                      <span
                        aria-hidden="true"
                        className={
                          "inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-xs leading-none font-semibold text-white tabular-nums " +
                          (isDark
                            ? "bg-[#3B82F6] [text-shadow:1px_0_#111827,-1px_0_#111827,0_1px_#111827,0_-1px_#111827]"
                            : "bg-[#2563EB]")
                        }
                      >
                        {unreadCount > 99 ? "99+" : unreadCount}
                      </span>
                    )}
                  </span>
                </span>
              </button>
              <ChatActions
                conversation={conversation}
                contactName={contactName}
                onAction={onAction}
                actionBusy={actionBusy || backendUnavailable}
                pendingConversationId={pendingConversationId}
                triggerVariant="list"
              />
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <section
      ref={containerRef}
      aria-label="Conversation list and search"
      className="flex min-h-0 flex-1 flex-col overflow-clip"
    >
      <div className="shrink-0 px-4 py-4">
        <label htmlFor={searchId} className="sr-only">
          Search conversations by username or mobile number
        </label>
        <div
          className={
            "flex items-center gap-3 rounded-xl border px-3 focus-within:ring-2 focus-within:ring-blue-500 " +
            (isDark
              ? "border-[#293854] bg-[#080e1c] text-slate-400"
              : "border-slate-200 bg-slate-100 text-slate-500")
          }
        >
          <Search size={19} className="shrink-0" aria-hidden="true" />
          <input
            ref={searchRef}
            id={searchId}
            type="text"
            role="searchbox"
            value={query}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(event) => setQuery(event.target.value)}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={(event) => {
              setQuery(event.currentTarget.value);
              setComposing(false);
            }}
            aria-controls={listId}
            placeholder={
              section === "locked"
                ? "Search locked chats"
                : section === "archived"
                  ? "Search archived chats"
                  : "Search chats"
            }
            aria-describedby={
              hasMore || query ? searchId + "-scope" : undefined
            }
            className={
              "min-w-0 flex-1 bg-transparent py-3 text-sm outline-none placeholder:text-slate-500 " +
              (isDark ? "text-white" : "text-slate-900")
            }
          />
          {query && (
            <button
              type="button"
              aria-label="Clear conversation search"
              onClick={() => {
                setQuery("");
                document.getElementById(searchId)?.focus();
              }}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-blue-500"
            >
              <X size={17} aria-hidden="true" />
            </button>
          )}
        </div>
        {(hasMore || query) && (
          <p id={searchId + "-scope"} className={`mt-2 text-xs ${muted}`}>
            Search covers loaded chats in this section.
          </p>
        )}
      </div>
      {(accessError || sectionsError) && !backendUnavailable && (
        <div
          className={`mx-4 mb-2 flex shrink-0 items-center gap-2 rounded-xl border px-3 text-xs ${isDark ? "border-[#293854] text-slate-300" : "border-slate-200 text-slate-600"}`}
        >
          <p role="status" className="min-w-0 flex-1 py-2">
            {accessError || sectionsError}
          </p>
          <button
            type="button"
            onClick={onRetry}
            disabled={isLoading || isRefreshing}
            className="min-h-11 shrink-0 rounded-lg px-2 text-blue-500 focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50"
          >
            {isLoading || isRefreshing ? "Retrying…" : "Retry"}
          </button>
        </div>
      )}
      {isRefreshing && (
        <p role="status" className="sr-only">
          Updating conversations...
        </p>
      )}
      <div
        id={listId}
        ref={resultsRef}
        role="region"
        aria-label="Conversation results"
        aria-busy={isLoading || isRefreshing}
        tabIndex={0}
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-500"
      >
        {section === "normal" && (
          <div className="px-2">
            {[
              ["revealed", "Locked Chats", LockKeyhole, revealAvailable],
              ["archived", "Archived", Archive, sections?.hasArchivedChats],
              ["locked", "Locked Chats", LockKeyhole, showLockedFolder],
            ]
              .filter(([, , , visible]) => visible)
              .map(([value, label, Icon]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    if (value !== "revealed") {
                      onSectionOpen?.(value);
                      return;
                    }
                    const grant = takeGrant();
                    if (grant) {
                      setQuery("");
                      onOpenRevealed(grant);
                    }
                  }}
                  disabled={backendUnavailable || actionBusy}
                  className={`flex min-h-14 w-full min-w-0 items-center gap-3 rounded-xl px-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50 ${isDark ? "hover:bg-white/5" : "hover:bg-slate-50"}`}
                >
                  <span
                    className={`flex size-11 shrink-0 items-center justify-center ${isDark ? "text-blue-300" : "text-blue-600"}`}
                  >
                    <Icon size={22} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                    {label}
                  </span>
                  <ChevronRight
                    size={18}
                    className={`shrink-0 ${muted}`}
                    aria-hidden="true"
                  />
                </button>
              ))}
          </div>
        )}
        {content}
        {hasMore && (
          <button
            type="button"
            disabled={isRefreshing}
            onClick={loadMore}
            className="mx-4 mb-4 min-h-11 rounded-xl border px-4 text-sm"
          >
            Load more chats
          </button>
        )}
      </div>
    </section>
  );
}
