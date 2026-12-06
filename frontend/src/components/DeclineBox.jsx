import React, { useState } from "react";
import { Loader2, Send } from "lucide-react";
import { detectContact } from "../utils/contactDetect";

/**
 * "None of these times suit me": the friend leaves their name, a way to reach
 * them and an optional note, and the sender is pinged (it is not an answer, so
 * the link stays open). Used on the friend's page of a meeting link.
 */
export default function DeclineBox({ isRTL, apiBase, bookingId, initialName = "", initialContact = "", onDone }) {
  const L = (he, en) => (isRTL ? he : en);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(initialName);
  const [contact, setContact] = useState(initialContact);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const kind = detectContact(contact).type;
  const canSend = name.trim() && kind && !sending;

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    setError("");
    try {
      const res = await fetch(`${apiBase}/api/booking/${bookingId}/decline`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          guestName: name.trim(),
          guestEmail: kind === 'email' ? contact.trim() : '',
          guestPhone: kind === 'phone' ? contact.trim() : '',
          note: note.trim()
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || L('לא הצלחנו לשלוח', 'Could not send'));
      if (onDone) onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  if (!open) {
    return (
      <button type="button" onClick={() => { setOpen(true); setName(n => n || initialName); setContact(c => c || initialContact); }}
        className="w-full text-center text-sm font-medium text-slate-500 hover:text-slate-700 underline underline-offset-2 py-1">
        {L('אף זמן לא מתאים לי', 'None of these times suit me')}
      </button>
    );
  }

  const field = "w-full px-4 py-2.5 border border-slate-300 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent";
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3" data-testid="decline-box">
      <p className="text-sm font-semibold text-slate-700">{L('אף זמן לא מתאים? נעדכן את מי ששלח.', "Nothing fits? We'll let the sender know.")}</p>
      <input type="text" value={name} onChange={e => setName(e.target.value)} placeholder={L('השם שלך', 'Your name')}
        className={field} dir={isRTL ? 'rtl' : 'ltr'} aria-label={L('השם שלך', 'Your name')} />
      <input type="text" inputMode="email" autoComplete="email" value={contact} onChange={e => setContact(e.target.value)}
        placeholder={isRTL ? '050-1234567 או name@mail.com' : 'name@mail.com or phone'} className={field} dir="ltr"
        aria-label={L('מייל או טלפון', 'Email or phone')} />
      <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} maxLength={500}
        placeholder={L('אפשר להוסיף הודעה, למשל מתי כן נוח לך', 'Add a note, e.g. when you are free')}
        className={`${field} resize-none`} dir={isRTL ? 'rtl' : 'ltr'} aria-label={L('הודעה', 'Note')} />
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={send} disabled={!canSend}
          className="flex-1 inline-flex items-center justify-center gap-1.5 bg-slate-700 hover:bg-slate-800 text-white px-4 py-2.5 rounded-xl text-sm font-semibold disabled:opacity-50">
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          {L('שליחה', 'Send')}
        </button>
        <button type="button" onClick={() => setOpen(false)} disabled={sending}
          className="px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-300 text-slate-600 bg-white">{L('ביטול', 'Cancel')}</button>
      </div>
    </div>
  );
}
