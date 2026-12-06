import React, { useEffect, useState } from 'react';
import { ArrowLeft, Gift, Loader2, Copy, Check, Plus } from 'lucide-react';
import safeStorage from '../utils/safeStorage';

// Owner-only page (/admin/invites): personal friend links, each one a free Pro
// month for one close friend (backend routes/friendInviteRoutes.js).
// Not linked from the app; the server answers only for OWNER_EMAILS accounts.

const API = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

function authHeaders() {
  let token = null;
  try { token = safeStorage.getItem('token') || safeStorage.getItem('calendai-jwt'); } catch (e) {}
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function day(ts) {
  try {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' });
  } catch (e) {
    return '';
  }
}

function shareText(invite) {
  const hi = invite.label ? `היי ${invite.label}, ` : 'היי, ';
  return `${hi}אני משתמש ב-CalendAI, יומן חכם בעברית שעוזר לי לסדר את היום ולתאם פגישות. הכנתי לך קישור אישי עם חודש Pro מתנה, בלי כרטיס אשראי:\n${invite.url}`;
}

const STATUS = {
  open: { text: 'מחכה לחבר', cls: 'bg-emerald-50 text-emerald-700' },
  used: { text: 'מומש', cls: 'bg-indigo-50 text-indigo-700' },
  expired: { text: 'פג תוקף', cls: 'bg-slate-100 text-slate-500' }
};

export default function AdminInvites() {
  const [state, setState] = useState({ status: 'loading', invites: [], discountReady: false });
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');

  const load = async () => {
    try {
      const res = await fetch(`${API}/api/friend-invites`, { headers: authHeaders(), credentials: 'include', cache: 'no-store' });
      if (res.status === 404 || res.status === 401) { setState({ status: 'denied', invites: [] }); return; }
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      setState({ status: 'ok', invites: data.invites || [], discountReady: !!data.discountReady });
    } catch (e) {
      setState(s => ({ ...s, status: 'error' }));
    }
  };

  useEffect(() => { load(); }, []);

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${API}/api/friend-invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        credentials: 'include',
        body: JSON.stringify({ label: label.trim() })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'לא הצלחנו ליצור קישור. נסה שוב.');
      setState(s => ({ ...s, invites: [data, ...s.invites] }));
      setLabel('');
    } catch (e) {
      setError(e.message || 'לא הצלחנו ליצור קישור. נסה שוב.');
    } finally {
      setBusy(false);
    }
  };

  const copy = async (invite) => {
    try {
      await navigator.clipboard.writeText(shareText(invite));
      setCopied(invite.id);
      setTimeout(() => setCopied(''), 2000);
    } catch (e) {}
  };

  const whatsapp = (invite) => {
    try { window.open(`https://wa.me/?text=${encodeURIComponent(shareText(invite))}`, '_blank', 'noopener'); } catch (e) {}
  };

  const goHome = () => { try { window.location.href = '/'; } catch (e) {} };
  const { status, invites, discountReady } = state;

  return (
    <div className="min-h-screen bg-slate-50 p-4 sm:p-6 font-sans" dir="rtl">
      <div className="max-w-xl mx-auto">
        <button onClick={goHome} className="flex items-center gap-2 text-sm text-slate-500 hover:text-slate-700 mb-4">
          <ArrowLeft className="w-4 h-4 rotate-180" /> חזרה ל-CalendAI
        </button>

        <div className="bg-white rounded-2xl shadow-sm border p-5 mb-4">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2.5 bg-indigo-50 rounded-xl"><Gift className="w-5 h-5 text-indigo-600" /></div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">הזמנת חברים</h1>
              <p className="text-xs text-slate-500">כל קישור נותן לחבר אחד חודש Pro מתנה. הקישור בתוקף 30 יום.</p>
            </div>
          </div>
          {status === 'ok' && (
            <>
              <div className="flex gap-2">
                <input
                  value={label}
                  onChange={e => setLabel(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !busy) create(); }}
                  maxLength={60}
                  placeholder="למי הקישור? (למשל: גל)"
                  className="flex-1 h-11 rounded-xl border border-slate-200 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
                <button onClick={create} disabled={busy} className="h-11 px-4 whitespace-nowrap rounded-xl bg-indigo-600 text-white text-sm font-semibold flex items-center gap-1.5 disabled:opacity-60">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} קישור חדש
                </button>
              </div>
              {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
              <p className="text-xs text-slate-500 mt-3">
                {discountReady
                  ? 'אחרי החודש, החבר יקבל את הנחת החברים כשירכוש Pro באתר.'
                  : 'קוד ההנחה של החברים עוד לא מוגדר בשרת, לכן כרגע החברים מקבלים רק את החודש המתנה.'}
              </p>
            </>
          )}
        </div>

        {status === 'loading' && <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-slate-400" /></div>}
        {status === 'denied' && <div className="bg-white rounded-2xl border p-6 text-center text-slate-600">הדף הזה לא זמין.</div>}
        {status === 'error' && <div className="bg-white rounded-2xl border p-6 text-center text-red-600">לא הצלחנו לטעון כרגע. נסה שוב בעוד רגע.</div>}

        {status === 'ok' && invites.length === 0 && (
          <div className="bg-white rounded-2xl border p-6 text-center text-sm text-slate-500">עוד לא יצרת קישורים. כתוב למי הקישור ולחץ "קישור חדש".</div>
        )}

        {status === 'ok' && invites.map(inv => {
          const st = STATUS[inv.status] || STATUS.open;
          return (
            <div key={inv.id} className="bg-white rounded-2xl border p-4 mb-3">
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="font-semibold text-slate-900">{inv.label || 'חבר'}</div>
                <span className={`text-xs px-2 py-0.5 rounded-full ${st.cls}`}>{st.text}</span>
              </div>
              <div className="text-xs text-slate-500 mb-3" dir="ltr" style={{ textAlign: 'right' }}>{inv.url}</div>
              {inv.status === 'used' ? (
                <div className="text-xs text-slate-600">מומש{inv.redeemedByName ? ` על ידי ${inv.redeemedByName}` : ''} ב-{day(inv.redeemedAt)}</div>
              ) : inv.status === 'open' ? (
                <div className="flex gap-2">
                  <button onClick={() => whatsapp(inv)} className="flex-1 h-10 rounded-xl bg-[#25D366] text-white text-sm font-semibold">שליחה בוואטסאפ</button>
                  <button onClick={() => copy(inv)} className="h-10 px-3 rounded-xl border border-slate-200 text-sm text-slate-700 flex items-center gap-1.5">
                    {copied === inv.id ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />} {copied === inv.id ? 'הועתק' : 'העתקה'}
                  </button>
                </div>
              ) : (
                <div className="text-xs text-slate-500">פג ב-{day(inv.expiresAt)}</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
