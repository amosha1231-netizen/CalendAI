import React, { useState } from "react";
import { X, Check, Loader2, Store, CalendarClock, ExternalLink, CalendarOff } from "lucide-react";

// The AI chat's answer to a business owner's "פתח לי את מחר 16–19":
// what will change, editable times, and a button to confirm. After saving it
// shows the result with links to the business page and to "My business".
// The server reads the request (backend/services/businessHoursCommand.js).

const DAY_HE = { Sunday: "ראשון", Monday: "שני", Tuesday: "שלישי", Wednesday: "רביעי", Thursday: "חמישי", Friday: "שישי", Saturday: "שבת" };
const DAY_EN = { Sunday: "Sunday", Monday: "Monday", Tuesday: "Tuesday", Wednesday: "Wednesday", Thursday: "Thursday", Friday: "Friday", Saturday: "Saturday" };
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function dateLabel(iso, he) {
  const [y, m, d] = String(iso || "").split("-").map(Number);
  if (!y || !m || !d) return iso || "";
  const day = DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return he ? `יום ${DAY_HE[day]}, ${d}.${m}` : `${DAY_EN[day]} ${d}.${m}`;
}

export default function BusinessHoursChatCard({ card, onChange, onClose, onOpenBusiness, apiBase, getAuthHeaders, lang }) {
  const he = lang !== "en";
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { change, text, done, slug } = card;
  const isOpen = change.action === "open" || change.action === "openWeekly";
  const timesOk = !isOpen || (change.start && change.end && change.end > change.start);

  const setTime = (key, value) => onChange({ ...card, change: { ...change, [key]: value } });

  const confirm = async () => {
    if (saving || !timesOk) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`${apiBase}/api/providers/me/hours-change`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify(change),
        credentials: "include"
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || (he ? "השמירה נכשלה. נסה שוב." : "Saving failed. Try again."));
      onChange({ ...card, done: true, doneMessage: data.message, slug: data.slug || slug });
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const title = change.action === "close"
    ? (he ? "לסגור יום לתורים" : "Close a day for bookings")
    : (he ? "לפתוח שעות לתורים" : "Open booking hours");
  const whenLabel = change.action === "openWeekly"
    ? (he ? `כל יום ${DAY_HE[change.day]}` : `Every ${DAY_EN[change.day]}`)
    : dateLabel(change.date, he);
  const inputClass = "px-2 py-1.5 text-sm rounded-lg border border-slate-200 bg-white focus:ring-2 focus:ring-indigo-300 outline-none";

  return (
    <div className="mt-3 space-y-2" dir={he ? "rtl" : "ltr"}>
      {text && (
        <div className={`flex ${he ? "justify-start" : "justify-end"}`}>
          <div className="max-w-[85%] px-3.5 py-2 rounded-2xl bg-indigo-600 text-white text-sm shadow-sm">{text}</div>
        </div>
      )}

      {change.action === "ask" ? (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-2">
          <Store className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
          <p className="flex-1 text-sm text-amber-900">{change.message}</p>
          <button onClick={onClose} aria-label={he ? "סגור" : "Close"} className="p-1 rounded-full text-amber-500 hover:bg-white"><X className="w-4 h-4" /></button>
        </div>
      ) : done ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4">
          <div className="flex items-start gap-2">
            <Check className="w-5 h-5 text-emerald-600 mt-0.5 shrink-0" />
            <p className="flex-1 text-sm font-medium text-emerald-900">{card.doneMessage}</p>
            <button onClick={onClose} aria-label={he ? "סגור" : "Close"} className="p-1 rounded-full text-emerald-500 hover:bg-white"><X className="w-4 h-4" /></button>
          </div>
          <div className="flex flex-wrap gap-2 mt-3">
            <button onClick={onOpenBusiness}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-emerald-200 text-emerald-800 text-sm font-medium hover:bg-emerald-100">
              <CalendarClock className="w-4 h-4" />{he ? "לשעות בעסק שלי" : "My business hours"}
            </button>
            {slug && (
              <a href={`/b/${slug}`} target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-emerald-200 text-emerald-800 text-sm font-medium hover:bg-emerald-100">
                <ExternalLink className="w-4 h-4" />{he ? "לעמוד העסק" : "Business page"}
              </a>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-indigo-50/60 border border-indigo-200 rounded-2xl p-4">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="font-semibold text-indigo-900 inline-flex items-center gap-1.5">
              {change.action === "close" ? <CalendarOff className="w-4 h-4 text-rose-500" /> : <Store className="w-4 h-4 text-indigo-600" />}
              {title}
            </span>
            <button onClick={onClose} disabled={saving} aria-label={he ? "ביטול" : "Cancel"} className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 hover:bg-white disabled:opacity-40">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <div className="text-sm font-medium text-slate-800">{whenLabel}</div>
            {isOpen ? (
              <div className="flex items-center gap-2 mt-2">
                <input type="time" step="1800" value={change.start} onChange={e => setTime("start", e.target.value)} className={inputClass} aria-label={he ? "משעה" : "From"} disabled={saving} />
                <span className="text-slate-400">–</span>
                <input type="time" step="1800" value={change.end} onChange={e => setTime("end", e.target.value)} className={inputClass} aria-label={he ? "עד שעה" : "To"} disabled={saving} />
              </div>
            ) : (
              <p className="text-xs text-slate-500 mt-1">{he ? "לקוחות לא יוכלו לקבוע תור ביום הזה." : "Customers won't be able to book that day."}</p>
            )}
            {isOpen && (
              <p className="text-xs text-slate-500 mt-2">
                {change.action === "openWeekly"
                  ? (he ? "יתווסף לשעות הקבועות של העסק." : "Added to your weekly hours.")
                  : (he ? "רק בתאריך הזה, בנוסף לשעות הקבועות. לקוחות יראו את השעות בעמוד העסק." : "Only on this date, on top of your weekly hours.")}
              </p>
            )}
          </div>
          {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
          <div className="flex gap-2 mt-3">
            <button onClick={confirm} disabled={saving || !timesOk}
              className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 text-white font-medium hover:bg-indigo-700 disabled:opacity-50">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              {change.action === "close" ? (he ? "כן, לסגור" : "Yes, close it") : (he ? "כן, לפתוח" : "Yes, open")}
            </button>
            <button onClick={onClose} disabled={saving}
              className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-600 font-medium hover:bg-slate-50 disabled:opacity-50">
              {he ? "ביטול" : "Cancel"}
            </button>
          </div>
          <p className="text-[11px] text-slate-400 mt-2 text-center">{he ? "בלי נקודות AI" : "No AI points used"}</p>
        </div>
      )}
    </div>
  );
}
