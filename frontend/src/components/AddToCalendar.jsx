import React from "react";
import { Calendar, CalendarPlus } from "lucide-react";
import { googleCalendarUrl, icsDataUrl } from "../utils/businessTime";

const pad = (n) => String(n).padStart(2, '0');
const clock = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

/**
 * "Add to my calendar" for someone who just confirmed a meeting: a Google
 * Calendar button and an .ics file for iPhone / Outlook. Plain links, no
 * account and no AI needed. date is YYYY-MM-DD and startMin minutes since
 * midnight, both in timeZone (the host's).
 */
export function calendarEvent({ title, date, startMin, durationMin, timeZone, meetLink, uid }) {
  if (!date || !Number.isFinite(startMin)) return null;
  const endMin = Math.min(startMin + (Number(durationMin) || 30), 23 * 60 + 59);
  return {
    uid,
    title: title || 'Meeting',
    date,
    startTime: clock(startMin),
    endTime: clock(endMin),
    timeZone: timeZone || 'Asia/Jerusalem',
    details: meetLink ? `Google Meet: ${meetLink}\n\nCalendAI · https://www.calendai.org` : 'CalendAI · https://www.calendai.org',
    location: meetLink || ''
  };
}

export default function AddToCalendar({ lang, className = "", ...meeting }) {
  const ev = calendarEvent(meeting);
  if (!ev) return null;
  const he = lang === 'he';
  return (
    <div className={`space-y-2 ${className}`} data-testid="add-to-calendar">
      <p className="text-sm font-semibold text-slate-700">{he ? 'להוסיף את הפגישה ליומן שלך?' : 'Add the meeting to your calendar?'}</p>
      <div className="flex flex-col sm:flex-row gap-2">
        <a href={googleCalendarUrl(ev)} target="_blank" rel="noopener noreferrer"
          className="flex-1 inline-flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white px-4 py-3 rounded-xl text-sm font-semibold shadow-md">
          <CalendarPlus className="w-4 h-4" />{he ? 'יומן Google' : 'Google Calendar'}
        </a>
        <a href={icsDataUrl(ev)} download="meeting.ics"
          className="flex-1 inline-flex items-center justify-center gap-1.5 border border-slate-200 bg-white hover:border-blue-400 text-slate-700 px-4 py-3 rounded-xl text-sm font-semibold">
          <Calendar className="w-4 h-4" />{he ? 'אייפון / Outlook' : 'iPhone / Outlook'}
        </a>
      </div>
    </div>
  );
}
