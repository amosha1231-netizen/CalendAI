import React, { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import safeStorage from '../utils/safeStorage';
import { AI_CONSENT_EVENT } from '../utils/aiConsent';

const TEXT = {
  he: {
    title: 'שליחת מידע לשירות AI',
    intro: 'כדי להבין את הבקשה שלך, CalendAI שולחת מידע לשירות הבינה המלאכותית Claude של חברת Anthropic (ארה"ב).',
    whatTitle: 'מה נשלח',
    what: [
      'הטקסט שכתבת, או התמלול של מה שאמרת',
      'תמונות שהעלית',
      'הקשר נחוץ: התאריך, אזור הזמן ואירועים רלוונטיים מהיומן שלך ב-CalendAI'
    ],
    note: 'Anthropic לא משתמשת במידע שנשלח דרך ה-API כדי לאמן את המודלים שלה. אנחנו לא שולחים את המייל, הסיסמה או נתוני Google Calendar שקראנו מהיומן שלך. אפשר לבטל בכל רגע במחיקת החשבון.',
    privacy: 'מדיניות הפרטיות',
    agree: 'מסכים/ה ושולח/ת',
    decline: 'לא עכשיו'
  },
  en: {
    title: 'Sending data to an AI service',
    intro: 'To understand your request, CalendAI sends information to the Claude AI service of Anthropic (USA).',
    whatTitle: 'What is sent',
    what: [
      'The text you type, or the transcript of what you say',
      'Images you upload',
      'The context needed to answer: today\'s date, your time zone and relevant events from your CalendAI schedule'
    ],
    note: 'Anthropic does not use data sent through its API to train its models. We do not send your email, password or Google Calendar data we read from your calendar. You can stop at any time by deleting your account.',
    privacy: 'Privacy Policy',
    agree: 'I agree, send',
    decline: 'Not now'
  }
};

function getLang() {
  try {
    const saved = safeStorage.getItem('calendai-lang');
    if (saved === 'en' || saved === 'he') return saved;
    if (typeof navigator !== 'undefined' && /^he/i.test(navigator.language || '')) return 'he';
  } catch (e) {}
  return 'he';
}

export default function AiConsentModal() {
  const [request, setRequest] = useState(null);

  useEffect(() => {
    const onRequest = e => setRequest(e && e.detail ? e.detail : null);
    window.addEventListener(AI_CONSENT_EVENT, onRequest);
    return () => window.removeEventListener(AI_CONSENT_EVENT, onRequest);
  }, []);

  if (!request) return null;
  const lang = getLang();
  const s = TEXT[lang];
  const finish = granted => {
    const r = request;
    setRequest(null);
    try { r.resolve(granted); } catch (e) {}
  };

  return (
    <div className="fixed inset-0 z-[10000] flex items-end sm:items-center justify-center bg-black/50 p-4" dir={lang === 'he' ? 'rtl' : 'ltr'} role="dialog" aria-modal="true" aria-labelledby="ai-consent-title">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-xl p-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center gap-2 mb-2">
          <Sparkles className="w-5 h-5 text-purple-500 shrink-0" />
          <h2 id="ai-consent-title" className="text-lg font-bold text-[#0E1020]">{s.title}</h2>
        </div>
        <p className="text-sm text-slate-700 mb-3">{s.intro}</p>
        <p className="text-sm font-semibold text-[#0E1020] mb-1">{s.whatTitle}</p>
        <ul className="list-disc ps-5 text-sm text-slate-700 space-y-1 mb-3">
          {s.what.map(item => <li key={item}>{item}</li>)}
        </ul>
        <p className="text-xs text-slate-500 mb-3">{s.note}</p>
        <a href="https://www.calendai.org/privacy" target="_blank" rel="noopener noreferrer" className="text-sm text-purple-600 underline">{s.privacy}</a>
        <div className="flex gap-2 mt-4">
          <button onClick={() => finish(false)} className="flex-1 h-12 rounded-2xl border border-[#ECEAF3] text-[#0E1020] font-bold">{s.decline}</button>
          <button onClick={() => finish(true)} className="flex-1 h-12 rounded-2xl bg-brand text-white font-bold">{s.agree}</button>
        </div>
      </div>
    </div>
  );
}
