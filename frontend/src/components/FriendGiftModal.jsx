import React from 'react';
import { Gift } from 'lucide-react';

// Answer to a friend invite link (utils/friendInvite.js): the free Pro month, or why not.
export default function FriendGiftModal({ lang, title, body, onClose }) {
  const isRTL = lang === 'he';
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" dir={isRTL ? 'rtl' : 'ltr'} onClick={onClose}>
      <div className="w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-aurora text-white shadow-glow">
          <Gift className="h-7 w-7" />
        </div>
        <h2 className="mb-2 text-lg font-bold text-[#0E1020]">{title}</h2>
        <p className="mb-5 text-sm leading-relaxed text-[#4A4D63]">{body}</p>
        <button onClick={onClose} className="h-11 w-full rounded-xl bg-aurora font-semibold text-white">
          {isRTL ? 'מעולה, תודה' : 'Great, thanks'}
        </button>
      </div>
    </div>
  );
}
