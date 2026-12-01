import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Archive, ArchiveRestore, ArrowLeft, ChevronRight, FileText, ImageOff, Images, Link2, LockKeyhole,
  LockKeyholeOpen, LogOut, MessageSquareX, Pencil, Search, Trash2, UserRound,
  UserRoundCheck, UserRoundX, X,
} from "lucide-react";
import MessageAttachments from "./MessageAttachments";

const mediaFilters = ["Media", "Links", "Docs"];
const focusClass = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500";
const rowClass = `flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium hover:bg-slate-500/10 disabled:opacity-50 ${focusClass}`;

function getSharedItems(messages, filter) {
  const items = new Map();
  for (const message of [...messages].reverse()) {
    if (message.isDeletedForEveryone) continue;
    if (filter === "Links") {
      for (const match of (message.text ?? "").matchAll(/https?:\/\/[^\s<>"']+/gi)) {
        try {
          const url = new URL(match[0].replace(/[.,;!?)\]]+$/, ""));
          if (url.protocol === "https:" || url.protocol === "http:") items.set(url.href, url.href);
        } catch {
          // Ignore text that looks like a URL but cannot be opened.
        }
      }
    } else {
      for (const attachment of message.attachments ?? []) {
        const isMedia = /^(image|audio|video)\//.test(attachment.contentType ?? "");
        if ((filter === "Media") === isMedia) items.set(attachment.id, attachment);
      }
    }
  }
  return [...items.values()];
}

export default function ContactInfoPanel({
  id,
  conversation, displayName, contactName, history, isDark, onClose,
  onSaveContactName, onAction, onUnblock, onBack, onLoadOlder, onRetryHistory, onJumpToMessage,
  actionBusy, blocked, blockBusy, blockError,
}) {
  const titleId = useId();
  const nameId = useId();
  const titleRef = useRef(null);
  const editRef = useRef(null);
  const searchRef = useRef(null);
  const contentRef = useRef(null);
  const [view, setView] = useState("details");
  const [filter, setFilter] = useState("Media");
  const [name, setName] = useState(contactName ?? "");
  const [query, setQuery] = useState("");
  const [saveError, setSaveError] = useState("");
  const shared = useMemo(() => Object.fromEntries(mediaFilters.map((type) => [type, getSharedItems(history.messages, type)])), [history.messages]);
  const items = shared[filter];
  const sharedCount = shared.Media.length + shared.Links.length + shared.Docs.length;
  const previews = [
    ...shared.Media.slice(0, 3).map((item) => ({ type: "Media", item })),
    ...shared.Docs.slice(0, 3).map((item) => ({ type: "Docs", item })),
    ...shared.Links.slice(0, 3).map((item) => ({ type: "Links", item })),
  ].slice(0, 3);
  const term = query.trim().toLocaleLowerCase();
  const matches = useMemo(() => view === "search" && term
    ? history.messages.filter((message) => !message.isDeletedForEveryone &&
      message.text?.toLocaleLowerCase().includes(term)).reverse()
    : [], [view, history.messages, term]);

  useLayoutEffect(() => {
    contentRef.current.scrollTop = 0;
    const focus = view === "edit" ? editRef : view === "search" ? searchRef : titleRef;
    focus.current?.focus({ preventScroll: true });
  }, [view]);

  const openShared = (type = "Media") => {
    setFilter(type);
    setView("shared");
  };
  const runAction = (action) => {
    onClose();
    action();
  };
  const saveName = (event) => {
    event.preventDefault();
    if (onSaveContactName(conversation.otherUserId, name)) setView("details");
    else setSaveError("Could not save the contact name in this browser.");
  };
  const BlockIcon = blocked ? UserRoundCheck : UserRoundX;
  const ArchiveIcon = conversation.isArchived ? ArchiveRestore : Archive;
  const LockIcon = conversation.isLocked ? LockKeyholeOpen : LockKeyhole;
  const muted = isDark ? "text-slate-400" : "text-slate-600";
  const border = isDark ? "border-[#293854]" : "border-slate-200";
  const historyBusy = history.isLoading || history.isLoadingOlder;
  const title = { details: "Contact info", edit: "Edit contact", shared: "Media, links and docs", search: "Search chat" }[view];
  const iconButton = `grid size-11 shrink-0 place-items-center rounded-xl hover:bg-slate-500/10 ${focusClass}`;
  const historyControls = (olderLabel) => (
    <>
      {historyBusy && <p role="status" className={`text-sm ${muted}`}>Loading chat history…</p>}
      {history.error ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-red-500">{history.error}</p>
          {!history.requiresSignIn && <button type="button" onClick={onRetryHistory} disabled={historyBusy} className={rowClass}>Retry loading history</button>}
        </div>
      ) : history.hasMore && (
        <button type="button" onClick={onLoadOlder} disabled={historyBusy} className={rowClass}>{olderLabel}</button>
      )}
    </>
  );

  return (
    <aside id={id} aria-labelledby={titleId} onKeyDown={(event) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        if (view === "details") onClose();
        else setView("details");
      }
    }} className={`absolute inset-0 z-20 flex min-h-0 min-w-0 flex-col border-l min-[1100px]:static min-[1100px]:w-[clamp(18rem,30vw,27rem)] min-[1100px]:shrink-0 ${border} ${isDark ? "bg-[#111d31] text-white" : "bg-white text-slate-900"}`}>
      <header className={`flex shrink-0 items-center gap-2 border-b px-3 py-2 md:h-17 md:py-0 ${border}`}>
        {view === "details" ? (
          <button type="button" aria-label="Close contact info" onClick={onClose} className={iconButton}>
            <X size={21} aria-hidden="true" />
          </button>
        ) : (
          <button type="button" aria-label="Back to contact info" onClick={() => setView("details")} className={iconButton}>
            <ArrowLeft size={21} aria-hidden="true" />
          </button>
        )}
        <h2 id={titleId} ref={titleRef} tabIndex={-1} className="min-w-0 flex-1 text-base font-semibold outline-none">{title}</h2>
        {view === "details" && onSaveContactName && (
          <button type="button" aria-label="Edit contact" title="Edit contact" className={iconButton}
            onClick={() => { setName(contactName ?? ""); setSaveError(""); setView("edit"); }}>
            <Pencil size={21} aria-hidden="true" />
          </button>
        )}
      </header>
      <div ref={contentRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">

        {view === "edit" ? (
          <form onSubmit={saveName} className="space-y-4 px-5 py-6">
            <label htmlFor={nameId} className="block text-sm font-medium">Contact name</label>
            <input ref={editRef} id={nameId} value={name} maxLength={80} placeholder={displayName}
              onChange={(event) => { setName(event.target.value); setSaveError(""); }}
              className={`w-full rounded-xl border bg-transparent px-3 py-2.5 ${border} ${focusClass}`} />
            <p className={`text-sm ${muted}`}>Saved in this browser for your account. Clear the field to use the contact’s original name.</p>
            {saveError && <p role="alert" className="text-sm text-red-500">{saveError}</p>}
            <button type="submit" className={`min-h-11 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 ${focusClass}`}>
              Save name
            </button>
          </form>
        ) : view === "shared" ? (
          <div className="space-y-4 p-4">
            <div role="group" aria-label="Shared content type" className="flex gap-2">
              {mediaFilters.map((label) => (
                <button key={label} type="button" aria-pressed={filter === label} onClick={() => setFilter(label)}
                  className={`min-h-11 flex-1 rounded-xl px-2 text-sm font-medium ${focusClass} ${filter === label ? "bg-blue-600 text-white" : "hover:bg-slate-500/10"}`}>
                  {label}
                </button>
              ))}
            </div>
            {filter === "Links" ? (
              <ul className="space-y-2">
                {items.map((href) => (
                  <li key={href}><a href={href} target="_blank" rel="noopener noreferrer"
                    className={`block break-all rounded-xl bg-slate-500/10 p-3 text-sm underline ${focusClass}`}>{href}</a></li>
                ))}
              </ul>
            ) : <MessageAttachments attachments={items} groupedImages={filter === "Media"} imageBorder={border} />}
            {!historyBusy && !history.error && items.length === 0 && (
              <p className={`text-sm ${muted}`}>{history.hasMore ? "No items on the loaded pages." : "No shared items in this category."}</p>
            )}
            {historyControls("Load older shared items")}
          </div>
        ) : view === "search" ? (
          <div className="space-y-4 p-4">
            <label className={`flex min-h-11 items-center gap-2 rounded-xl border px-3 ${border}`}>
              <Search size={18} aria-hidden="true" />
              <input ref={searchRef} type="search" aria-label="Search messages" placeholder="Search messages"
                value={query} onChange={(event) => setQuery(event.target.value)}
                className={`min-w-0 flex-1 rounded bg-transparent py-2 text-sm ${focusClass}`} />
            </label>
            {matches.length > 0 && <ul className="divide-y divide-slate-500/20">
              {matches.map((message) => (
                <li key={message.id}>
                  <button type="button" className={rowClass} onClick={() => onJumpToMessage(message.id)}>
                    <span className="line-clamp-2 min-w-0 break-words">{message.text}</span>
                  </button>
                </li>
              ))}
            </ul>}
            {term && !matches.length && !historyBusy && !history.error && (
              <p role="status" className={`text-sm ${muted}`}>{history.hasMore ? "No matches on the loaded pages." : "No matching messages."}</p>
            )}
            {term && historyControls("Load older messages")}
          </div>
        ) : (
          <>
            <div className={`flex flex-col items-center gap-2 border-b px-5 py-6 text-center ${border}`}>
              <span className={`mb-2 grid size-24 place-items-center rounded-full ${isDark ? "bg-blue-600/20 text-blue-200" : "bg-blue-50 text-blue-700"}`}>
                <UserRound size={43} aria-hidden="true" />
              </span>
              <p className="max-w-full break-words text-2xl font-semibold">{displayName}</p>
              {conversation.otherUserMobileNumber && <p className={`text-sm ${muted}`}>{conversation.otherUserMobileNumber}</p>}
              <button type="button" onClick={() => setView("search")}
                className={`mt-2 flex min-h-10 items-center gap-2 rounded-full border px-4 text-sm font-medium hover:bg-slate-500/10 ${border} ${focusClass}`}>
                <Search size={17} aria-hidden="true" /> Search chat
              </button>
            </div>
            <div className={`space-y-1 border-b p-3 ${border}`}>
              <button type="button" className={rowClass} onClick={() => openShared()}>
                <Images size={18} className="shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1">Media, links and docs</span>
                {sharedCount > 0 && <span className={`text-xs tabular-nums ${muted}`} aria-hidden="true">{sharedCount}{history.hasMore ? "+" : ""}</span>}
                <ChevronRight size={16} className="shrink-0" aria-hidden="true" />
              </button>
              {previews.length > 0 && <div className="grid grid-cols-3 gap-2 px-3 pb-2 pt-1">
                {previews.map(({ type, item }) => {
                  const label = type === "Links" ? item : item.fileName;
                  const Icon = type === "Links" ? Link2 : type === "Docs" ? FileText : Images;
                  return <button key={`${type}-${type === "Links" ? item : item.id}`} type="button" title={label}
                    aria-label={`Open ${type.toLowerCase()} for ${label}`} onClick={() => openShared(type)}
                    className={`aspect-square min-w-0 overflow-hidden rounded-xl bg-slate-500/10 hover:bg-slate-500/20 ${focusClass}`}>
                    {type === "Media" && item.contentType?.startsWith("image/") ? (
                      <div className="h-full overflow-hidden [&_div]:h-full [&_img]:h-full [&_img]:w-full [&_img]:object-cover">
                        <MessageAttachments attachments={[item]} groupedImages />
                      </div>
                    ) : <span className="flex h-full min-w-0 flex-col items-center justify-center gap-1 px-2">
                      <Icon size={19} aria-hidden="true" /><span className="w-full truncate text-xs">{label}</span>
                    </span>}
                  </button>;
                })}
              </div>}
            </div>
            <div className="space-y-1 p-3">
              {onAction && (
                <>
                  <button type="button" className={rowClass} disabled={actionBusy} onClick={() => runAction(() => onAction("archive"))}>
                    <ArchiveIcon size={18} aria-hidden="true" /> {conversation.isArchived ? "Unarchive chat" : "Archive chat"}
                  </button>
                  <button type="button" className={rowClass} disabled={actionBusy} onClick={() => runAction(() => onAction(conversation.isLocked ? "unlock" : "lock"))}>
                    <LockIcon size={18} aria-hidden="true" /> {conversation.isLocked ? "Remove chat lock" : "Lock chat"}
                  </button>
                  <button type="button" className={rowClass} disabled={actionBusy || blockBusy}
                    onClick={() => blocked ? onUnblock() : runAction(() => onAction("block"))}>
                    <BlockIcon size={18} aria-hidden="true" /> {blocked ? "Unblock user" : "Block user"}
                  </button>
                  {blockError && <p role="alert" className="px-3 text-sm text-red-500">{blockError}</p>}
                  <button type="button" className={rowClass} disabled={actionBusy} onClick={() => runAction(() => onAction("clear-messages"))}>
                    <MessageSquareX size={18} aria-hidden="true" /> Clear chat
                  </button>
                  <button type="button" className={rowClass} disabled={actionBusy} onClick={() => runAction(() => onAction("clear-media"))}>
                    <ImageOff size={18} aria-hidden="true" /> Clear media
                  </button>
                  <button type="button" className={rowClass} disabled={actionBusy} onClick={() => runAction(() => onAction("delete-chat"))}>
                    <Trash2 size={18} aria-hidden="true" /> Delete chat
                  </button>
                </>
              )}
              {onBack && <button type="button" className={rowClass} onClick={() => runAction(onBack)}>
                <LogOut size={18} aria-hidden="true" /> Close chat
              </button>}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
