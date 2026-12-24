import React, { useState, Suspense, lazy } from "react";
import { Sparkles, CalendarDays, Bell, Check, Loader2 } from "lucide-react";
import { savePendingMeeting, toImportBody, importMeeting } from "../utils/pendingMeeting";
import { usePromoActive } from "../utils/friendInvite";
import { isNativeApp } from "../utils/nativeApp";

const FirstRunGuide = lazy(() => import("./FirstRunGuide"));

/**
 * What the friend sees once they are done on a meeting link.
 *
 * With the meeting ({ title, date, startMin, durationMin, timeZone, meetLink }):
 * the first offer is to put it in their own CalendAI calendar with a reminder.
 * An account adds it right away; without one it is one tap with Google, and the
 * meeting is waiting in their calendar when they arrive (utils/pendingMeeting).
 * Without a meeting (nothing is set yet): a one-minute tour, then sign-up.
 */
export default function AfterBookingCta({ lang, isLoggedIn, onClose, onSignIn, meeting }) {
  const he = lang === 'he';
  const [tour, setTour] = useState(false);
  const [state, setState] = useState('idle'); // idle | adding | added | failed
  const promo = usePromoActive() && !isNativeApp();
  const primary = "w-full inline-flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-3 rounded-xl text-sm font-semibold transition shadow-md disabled:opacity-60";
  const canAdd = !!toImportBody(meeting);

  const addNow = async () => {
    setState('adding');
    const result = await importMeeting(toImportBody(meeting));
    setState(result && result.ok ? 'added' : 'failed');
  };

  const signInAndAdd = () => {
    if (!savePendingMeeting(meeting)) return;
    if (onSignIn) onSignIn();
  };

  if (isLoggedIn) {
    return (
      <div className="mt-2 space-y-2" data-testid="after-booking-cta">
        {canAdd && state !== 'added' && (
          <button type="button" onClick={addNow} disabled={state === 'adding'} className={primary}>
            {state === 'adding' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Bell className="w-4 h-4" />}
            {he ? 'להוסיף ליומן שלי ב-CalendAI, עם תזכורת' : 'Add to my CalendAI calendar, with a reminder'}
          </button>
        )}
        {state === 'added' && (
          <p className="flex items-center justify-center gap-1.5 rounded-xl bg-green-50 border border-green-200 text-green-800 text-sm font-semibold py-3" data-testid="meeting-added">
            <Check className="w-4 h-4" />{he ? 'נוסף ליומן שלך, ונזכיר לך לפני הפגישה' : 'Added to your calendar, and we will remind you before the meeting'}
          </p>
        )}
        {state === 'failed' && <p className="text-xs text-red-600 text-center">{he ? 'לא הצלחנו להוסיף. נסו שוב.' : 'Could not add it. Try again.'}</p>}
        <button type="button" onClick={onClose} className={canAdd && state !== 'added' ? "w-full text-xs font-semibold text-indigo-700 hover:text-indigo-900 py-1" : primary}>
          {!(canAdd && state !== 'added') && <CalendarDays className="w-4 h-4" />}
          {he ? 'לפתוח את היומן שלי' : 'Open my calendar'}
        </button>
      </div>
    );
  }

  return (
    <div className="mt-2 rounded-xl border border-indigo-200 bg-gradient-to-br from-indigo-50 to-blue-50 p-4 text-start" data-testid="after-booking-cta">
      {canAdd ? (
        <>
          <p className="flex items-center gap-1.5 text-sm font-bold text-indigo-800 mb-1">
            <Bell className="w-4 h-4" />
            {he ? 'שלא תשכחו את הפגישה' : 'Do not miss this meeting'}
          </p>
          <p className="text-xs text-indigo-700 mb-3">
            {he
              ? `נכניס אותה ליומן שלכם ב-CalendAI ונזכיר יום לפני ו-30 דקות לפני. כניסה בלחיצה אחת עם Google, בחינם${promo ? ', ובמתנה חודש Pro' : ''}.`
              : `We will put it in your CalendAI calendar and remind you a day before and 30 minutes before. One tap with Google, free${promo ? ', plus a free month of Pro' : ''}.`}
          </p>
          <button type="button" onClick={signInAndAdd} className={primary}>
            <Sparkles className="w-4 h-4" />
            {he ? 'להכניס ליומן שלי עם Google' : 'Add it to my calendar with Google'}
          </button>
          <button type="button" onClick={() => setTour(true)} className="w-full mt-2 text-xs font-semibold text-indigo-700 hover:text-indigo-900 py-1">
            {he ? 'להכיר את CalendAI (דקה)' : 'See CalendAI (1 minute)'}
          </button>
        </>
      ) : (
        <>
          <p className="flex items-center gap-1.5 text-sm font-bold text-indigo-800 mb-1">
            <Sparkles className="w-4 h-4" />
            {he ? 'גם אתם רוצים יומן שמבין עברית?' : 'Want a calendar that understands you too?'}
          </p>
          <p className="text-xs text-indigo-700 mb-3">
            {he ? 'כותבים או אומרים מה צריך, וה-AI מכניס ליומן. תיאום פגישות כמו זה, תזכורות ושעון מעורר. הרשמה בחינם.'
              : 'Type or say what you need and the AI adds it. Meeting scheduling like this, reminders and an alarm. Free to join.'}
          </p>
          <button type="button" onClick={() => setTour(true)} className={primary}>
            <Sparkles className="w-4 h-4" />
            {he ? 'להכיר את CalendAI (דקה)' : 'See CalendAI (1 minute)'}
          </button>
          <button type="button" onClick={onClose} className="w-full mt-2 text-xs font-semibold text-indigo-700 hover:text-indigo-900 py-1">
            {he ? 'להירשם ולהיכנס לאפליקציה' : 'Sign up and open the app'}
          </button>
        </>
      )}
      {tour && (
        <Suspense fallback={null}>
          <FirstRunGuide lang={lang} onClose={onClose} />
        </Suspense>
      )}
    </div>
  );
}
