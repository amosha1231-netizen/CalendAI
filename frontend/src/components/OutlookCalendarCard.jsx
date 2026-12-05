import React, { useEffect, useState } from 'react';
import { CalendarDays, Loader2, CheckCircle } from 'lucide-react';
import { isNativeApp } from '../utils/nativeApp';

const API_BASE = import.meta.env.VITE_API_URL || '';

/**
 * Settings: connect an Outlook (Microsoft 365 / Outlook.com) calendar.
 * Events added in CalendAI are copied there, and moves, edits and deletions
 * follow (backend services/outlookService.js).
 */
export default function OutlookCalendarCard({ lang, user }) {
  const he = lang === 'he';
  const [status, setStatus] = useState(null); // { connected, email, available }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) return undefined;
    let cancelled = false;
    fetch(`${API_BASE}/api/calendar/outlook`, { credentials: 'include' })
      .then(r => (r.ok ? r.json() : null))
      .then(data => { if (!cancelled && data) setStatus(data); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [user]);

  if (!user) return null;

  const connect = async () => {
    setBusy(true);
    setError('');
    try {
      const native = isNativeApp();
      const returnTo = typeof window !== 'undefined' && window.location ? window.location.origin : '';
      const res = await fetch(`${API_BASE}/api/calendar/outlook/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ returnTo, platform: native ? 'native' : 'web' })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) {
        throw new Error(data.error === 'outlook_not_configured'
          ? (he ? 'החיבור ל-Outlook עוד לא הופעל בשרת.' : 'Outlook connection is not switched on yet.')
          : (he ? 'לא הצלחנו להתחיל את החיבור. נסו שוב.' : 'Could not start the connection. Please try again.'));
      }
      if (native) {
        const { Browser } = await import('@capacitor/browser');
        await Browser.open({ url: data.url, presentationStyle: 'popover' });
        setBusy(false);
      } else {
        window.location.href = data.url;
      }
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${API_BASE}/api/calendar/outlook`, { method: 'DELETE', credentials: 'include' });
      if (!res.ok) throw new Error(String(res.status));
      setStatus(s => ({ ...(s || {}), connected: false, email: null }));
    } catch (e) {
      setError(he ? 'הניתוק נכשל. נסו שוב.' : 'Could not disconnect. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const connected = Boolean(status && status.connected);
  return (
    <div className="border-t border-slate-200 pt-4 mt-2">
      <h4 className="text-sm font-bold text-slate-700 mb-3 flex items-center gap-2">
        <CalendarDays className="w-4 h-4 text-sky-600" />
        {he ? 'יומן Outlook' : 'Outlook calendar'}
      </h4>
      <p className="text-xs text-slate-400 mb-3">
        {connected
          ? (he ? 'מחובר. אירועים חדשים נכנסים גם ל-Outlook, והזזה, עריכה ומחיקה מתעדכנות שם.' : 'Connected. New events go to Outlook too, and moves, edits and deletions follow.')
          : (he ? 'חברו את יומן Outlook (עבודה או Outlook.com) כדי שהאירועים יופיעו גם שם.' : 'Connect your Outlook calendar (work or Outlook.com) so your events show there too.')}
      </p>
      {connected && status.email && (
        <div className="mb-3 flex items-center gap-2 text-xs text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2" dir="ltr">
          <CheckCircle className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{status.email}</span>
        </div>
      )}
      {connected ? (
        <button
          onClick={disconnect}
          disabled={busy}
          className="w-full max-w-full box-border flex items-center justify-center gap-2 px-3 py-2.5 bg-white border border-slate-200 text-slate-600 rounded-xl hover:bg-slate-50 transition text-sm font-medium disabled:opacity-60"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          {he ? 'נתק את Outlook' : 'Disconnect Outlook'}
        </button>
      ) : (
        <button
          onClick={connect}
          disabled={busy}
          className="w-full max-w-full box-border flex items-center justify-center gap-2 px-3 py-2.5 bg-sky-600 text-white rounded-xl hover:bg-sky-700 transition text-sm font-medium shadow-md disabled:opacity-60"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarDays className="w-4 h-4" />}
          {he ? 'חיבור ל-Outlook' : 'Connect Outlook'}
        </button>
      )}
      {error && <div className="mt-2 text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg p-2">{error}</div>}
    </div>
  );
}
