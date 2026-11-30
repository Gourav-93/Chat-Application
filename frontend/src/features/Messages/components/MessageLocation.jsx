/**
 * File: MessageLocation.jsx
 * Purpose: Renders a shared location preview in the composer or message history.
 * Responsibilities: Validate coordinates, show history preview states, and preserve map actions and attribution.
 */

import { useContext, useState, useCallback } from "react";
import { MapPin, MapPinOff, ExternalLink } from "lucide-react";
import { ThemeContext } from "../../../app/ThemeContext";

function MapPreview({ previewUrl, embedded, isDark }) {
  const [status, setStatus] = useState(embedded ? "loading" : "idle");
  const loading = status === "loading";
  const failed = status === "failed";
  const previewRef = useCallback((frame) => {
    if (!frame) return;
    // iframe errors are not consistently surfaced by browsers. Keep the
    // coordinates/action outside the frame even when no error event arrives.
    const fail = () => setStatus("failed");
    frame.addEventListener("error", fail);
    return () => frame.removeEventListener("error", fail);
  }, []);
  // A cross-origin load event ends the placeholder even if the browser displays an error page.
  const endLoading = () => setStatus(current => current === "loading" ? "idle" : current);
  return <div className={"relative flex h-36 items-center justify-center overflow-hidden " +
    (embedded && isDark ? "bg-slate-800 text-slate-300" : "bg-slate-200 text-slate-600")}>
    <div role={embedded ? "status" : undefined} className="pointer-events-none flex flex-col items-center gap-2 text-xs">
      {(!embedded || loading || failed) && <>
        <MapPin size={embedded ? 22 : 30} aria-hidden="true" />
        <span>{failed ? "Map preview unavailable" : loading ? "Loading map preview..." : "Current location"}</span>
      </>}
    </div>
    {!failed && <iframe ref={previewRef} title="Current location map preview" src={previewUrl} loading="lazy"
      referrerPolicy="no-referrer" tabIndex={-1} aria-hidden="true"
      onLoad={embedded ? endLoading : undefined} onError={() => setStatus("failed")}
      className={"pointer-events-none absolute inset-0 h-full w-full border-0" + (loading ? " opacity-0" : "")} />}
  </div>;
}

export default function MessageLocation({ location, embedded = false }) {
  const theme = useContext(ThemeContext);
  if (location == null) return null;
  if (!Number.isFinite(location.latitude) || !Number.isFinite(location.longitude) ||
      Math.abs(location.latitude) > 90 || Math.abs(location.longitude) > 180) {
    if (!embedded) return null;
    return <div className="flex min-w-0 items-start gap-2.5 p-3">
      <MapPinOff size={20} aria-hidden="true" className="mt-0.5 shrink-0 opacity-75" />
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <h3 className="text-sm font-semibold">Location unavailable</h3>
        <p className="mt-0.5 text-xs leading-4 opacity-80">This location could not be displayed.</p>
      </div>
    </div>;
  }
  const { latitude, longitude } = location;
  const coordinates = `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${latitude},${longitude}`)}`;
  const bbox = [Math.max(-180, longitude - 0.006), Math.max(-90, latitude - 0.004),
    Math.min(180, longitude + 0.006), Math.min(90, latitude + 0.004)].join(",");
  const previewUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(bbox)}&layer=mapnik&marker=${latitude},${longitude}`;
  return <div className={embedded ? "min-w-0" : "mb-2 w-72 max-w-full overflow-hidden rounded-xl border " +
    ((theme?.isDark ?? true) ? "border-slate-600 bg-slate-900 text-slate-100" : "border-slate-200 bg-white text-slate-900")}>
    <a href={mapsUrl} target="_blank" rel="noopener noreferrer" aria-label="Open current location in Maps"
      className={"block focus-visible:outline-2 focus-visible:outline-blue-500" +
        (embedded ? " focus-visible:-outline-offset-2" : "")}>
      <MapPreview key={previewUrl} previewUrl={previewUrl} embedded={embedded} isDark={theme?.isDark ?? true} />
      <div className={embedded ? "px-2.5 py-2 [overflow-wrap:anywhere]" : "p-3"}>
        <div className="flex items-center gap-2 text-sm font-semibold"><MapPin size={18} className="text-emerald-500" /> Current location</div>
        <p className="mt-1 text-xs opacity-75">{coordinates}</p>
        <p className="mt-2 flex items-center gap-1 text-xs font-semibold">Open in Maps <ExternalLink size={13} /></p>
      </div>
    </a>
    <div className={(embedded ? "px-2.5 [overflow-wrap:anywhere]" : "px-3") + " pb-2 text-[10px] opacity-75"}>Map preview: <a href="https://www.openstreetmap.org/copyright"
      target="_blank" rel="noopener noreferrer" className={"underline" +
        (embedded ? " rounded-sm focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-blue-500" : "")}>© OpenStreetMap contributors</a></div>
  </div>;
}
