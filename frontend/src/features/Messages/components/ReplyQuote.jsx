export default function ReplyQuote({ preview, userId, onJump }) {
  const own = preview?.senderId?.toLowerCase() === userId?.toLowerCase();
  const content = (
    <>
      {preview?.senderId && <span className="block truncate font-semibold">{own ? "You" : preview.senderName}</span>}
      <span className="block truncate opacity-80">{preview?.text || preview?.kind || "Message unavailable"}</span>
    </>
  );
  const className = "block w-full min-w-0 rounded-lg border-l-[3px] border-sky-400 bg-slate-500/15 px-2.5 py-1.5 text-left text-xs";
  return onJump
    ? <button type="button" onClick={onJump} aria-label="Jump to original message"
        className={className + " hover:bg-slate-500/25 focus-visible:outline-2 focus-visible:outline-sky-400"}>{content}</button>
    : <div className={className}>{content}</div>;
}
