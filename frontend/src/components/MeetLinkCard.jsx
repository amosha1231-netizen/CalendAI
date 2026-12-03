import React, { useState } from "react";
import { Video, Copy, Check, ExternalLink } from "lucide-react";

/**
 * The Google Meet link of a confirmed meeting: open it, or copy it to pass
 * on (for example to a friend who left only a phone number).
 */
export default function MeetLinkCard({ link, lang, className = "" }) {
  const [copied, setCopied] = useState(false);
  if (!link) return null;
  const he = lang === 'he';
  const copy = async () => {
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard) return;
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      setCopied(false);
    }
  };
  return (
    <div className={`rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-start ${className}`} dir={he ? 'rtl' : 'ltr'}>
      <p className="text-xs font-semibold text-emerald-800 mb-2 flex items-center gap-1.5">
        <Video className="w-4 h-4" /> {he ? 'קישור Google Meet לפגישה' : 'Google Meet link for the meeting'}
      </p>
      <div className="flex items-center gap-2">
        <a href={link} target="_blank" rel="noopener noreferrer"
          className="flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold py-2 px-3">
          <ExternalLink className="w-4 h-4 shrink-0" />
          <span className="truncate" dir="ltr">{link.replace(/^https:\/\//, '')}</span>
        </a>
        <button type="button" onClick={copy} aria-label={he ? 'העתק קישור' : 'Copy link'}
          className="shrink-0 rounded-lg border border-emerald-200 bg-white text-emerald-700 p-2">
          {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
}

/**
 * Host-side switch: add a Google Meet when the meeting is set. Without a
 * connected Google Calendar there is nowhere to make the Meet, so it shows
 * off and explains why.
 */
export function MeetToggle({ checked, onChange, googleConnected, lang }) {
  const he = lang === 'he';
  const disabled = googleConnected === false;
  const on = checked && !disabled;
  return (
    <div className="booking-guest-section">
      <label className={`flex items-center justify-between gap-3 rounded-xl border p-3 ${on ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 bg-white'} ${disabled ? 'opacity-70' : 'cursor-pointer'}`}>
        <span className="flex items-center gap-2 min-w-0">
          <Video className={`w-5 h-5 shrink-0 ${on ? 'text-emerald-600' : 'text-slate-400'}`} />
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-slate-800">{he ? 'קישור Google Meet' : 'Google Meet link'}</span>
            <span className="block text-xs text-slate-500">
              {disabled
                ? (he ? 'כדי להוסיף Meet צריך לחבר את יומן Google שלך.' : 'Connect your Google Calendar to add a Meet.')
                : on
                  ? (he ? 'ברגע שהפגישה תיקבע, ייווצר קישור וכולם יקבלו אותו במייל.' : 'Once the time is set, a link is made and everyone gets it by email.')
                  : (he ? 'בלי וידאו (למשל פגישה פנים מול פנים).' : 'No video (for example, meeting in person).')}
            </span>
          </span>
        </span>
        <span className="relative inline-flex shrink-0">
          <input type="checkbox" role="switch" className="sr-only peer" checked={on} disabled={disabled}
            onChange={e => onChange(e.target.checked)} />
          <span className={`w-11 h-6 rounded-full transition-colors ${on ? 'bg-emerald-500' : 'bg-slate-300'}`} />
          <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
        </span>
      </label>
    </div>
  );
}
