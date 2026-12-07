import { useEffect, useId, useRef } from "react";
import { CheckCheck, X } from "lucide-react";

function formatReceipt(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  const now = new Date();
  const day = date.toLocaleDateString();
  const today = now.toLocaleDateString();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const prefix = day === today ? "Today" : day === yesterday.toLocaleDateString() ? "Yesterday" : date.toLocaleDateString(undefined, { day: "2-digit", month: "2-digit", year: "numeric" });
  return `${prefix} at ${date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

export default function MessageInfoPanel({ message, isDark, onClose }) {
  const titleId = useId();
  const titleRef = useRef(null);
  useEffect(() => titleRef.current?.focus({ preventScroll: true }), [message?.id]);
  if (!message) return null;
  const border = isDark ? "border-[#293854]" : "border-slate-200";
  const muted = isDark ? "text-slate-400" : "text-slate-500";
  const bubble = isDark ? "bg-[#1b2b45] text-slate-100" : "border border-slate-200 bg-white text-slate-900";
  const attachmentLabel = message.attachments?.length ? `${message.attachments.length} attachment${message.attachments.length === 1 ? "" : "s"}` : null;
  return (
    <aside aria-labelledby={titleId} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } }}
      className={`absolute inset-0 z-20 flex min-h-0 min-w-0 flex-col border-l min-[1100px]:static min-[1100px]:w-[clamp(18rem,30vw,27rem)] min-[1100px]:shrink-0 ${border} ${isDark ? "bg-[#111d31] text-white" : "bg-white text-slate-900"}`}>
      <header className={`flex h-17 shrink-0 items-center gap-2 border-b px-3 ${border}`}>
        <button type="button" aria-label="Close message info" onClick={onClose} className={`grid size-11 shrink-0 place-items-center rounded-xl hover:bg-slate-500/10 focus-visible:outline-2 focus-visible:outline-blue-500`}><X size={21} aria-hidden="true" /></button>
        <h2 id={titleId} ref={titleRef} tabIndex={-1} className="min-w-0 flex-1 text-base font-semibold outline-none">Message info</h2>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6">
        <div className="flex justify-end">
          <div className={`max-w-[92%] rounded-2xl rounded-br-md px-3 py-2 shadow-sm ${bubble}`}>
            {message.text && <p className="whitespace-pre-wrap break-words text-sm leading-5">{message.text}</p>}
            {attachmentLabel && <p className={`text-sm ${message.text ? "mt-2" : ""}`}>{attachmentLabel}</p>}
            {!message.text && !attachmentLabel && <p className={`text-sm ${muted}`}>Message unavailable</p>}
            <time className={`mt-1 block text-right text-[11px] ${muted}`}>{formatReceipt(message.sentAt)}</time>
          </div>
        </div>
        <div className={`mt-8 divide-y border-y ${border}`}>
          <ReceiptRow icon={<CheckCheck size={23} />} label="Read" value={formatReceipt(message.readAt)} color={message.readAt ? "text-blue-400" : muted} isDark={isDark} />
          <ReceiptRow icon={<CheckCheck size={23} />} label="Delivered" value={formatReceipt(message.deliveredAt)} color={message.deliveredAt ? "text-slate-400" : muted} isDark={isDark} />
        </div>
      </div>
    </aside>
  );
}

function ReceiptRow({ icon, label, value, color, isDark }) {
  return <div className="flex items-center gap-4 py-5"><span className={color}>{icon}</span><div><p className="text-sm font-medium">{label}</p><p className={`mt-1 text-sm ${isDark ? "text-slate-400" : "text-slate-500"}`}>{value}</p></div></div>;
}
