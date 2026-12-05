import React, { useState, Suspense, lazy } from "react";
import { Sparkles, CalendarDays } from "lucide-react";

const FirstRunGuide = lazy(() => import("./FirstRunGuide"));

/**
 * What the friend sees once they are done on a meeting link: with an account,
 * a button into the app; without one, a one-minute tour of CalendAI (the same
 * guide new accounts get) and then the way to sign up.
 */
export default function AfterBookingCta({ lang, isLoggedIn, onClose }) {
  const he = lang === 'he';
  const [tour, setTour] = useState(false);
  const primary = "w-full inline-flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-3 rounded-xl text-sm font-semibold transition shadow-md";

  if (isLoggedIn) {
    return (
      <div className="mt-2">
        <button type="button" onClick={onClose} className={primary}>
          <CalendarDays className="w-4 h-4" />
          {he ? 'לפתוח את היומן שלי' : 'Open my calendar'}
        </button>
      </div>
    );
  }

  return (
    <div className="mt-2 rounded-xl border border-indigo-200 bg-gradient-to-br from-indigo-50 to-blue-50 p-4 text-start" data-testid="after-booking-cta">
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
      {tour && (
        <Suspense fallback={null}>
          <FirstRunGuide lang={lang} onClose={onClose} />
        </Suspense>
      )}
    </div>
  );
}
