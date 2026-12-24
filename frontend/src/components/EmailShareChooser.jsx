import React from "react";
import { Mail, X } from "lucide-react";
import { gmailComposeUrl, outlookComposeUrl, openMailApp, openWebMail } from "../utils/emailShare";

/**
 * Desktop picker for "send by email": Gmail, Outlook, or the computer's mail app.
 * Phones and the native app skip it and open the mail app directly.
 */
export default function EmailShareChooser({ open, onClose, email, isHebrew = true }) {
  if (!open) return null;
  const L = (he, en) => (isHebrew ? he : en);
  const pick = (fn) => () => { fn(); onClose && onClose(); };

  const options = [
    { key: 'gmail', label: 'Gmail', run: () => openWebMail(gmailComposeUrl(email)) },
    { key: 'outlook', label: 'Outlook', run: () => openWebMail(outlookComposeUrl(email)) },
    { key: 'app', label: L('אפליקציית המייל במחשב', 'Mail app on this computer'), run: () => openMailApp(email) },
  ];

  return (
    <div
      className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-[1000]"
      onClick={onClose}
      dir={isHebrew ? 'rtl' : 'ltr'}
    >
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2 font-semibold text-gray-900">
            <Mail className="w-5 h-5" /> {L('לשלוח דרך', 'Send with')}
          </div>
          <button onClick={onClose} aria-label={L('סגור', 'Close')} className="p-1 rounded-full hover:bg-gray-100">
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>
        <div className="flex flex-col gap-2">
          {options.map((o) => (
            <button
              key={o.key}
              onClick={pick(o.run)}
              className="w-full py-3 px-4 rounded-xl border border-gray-200 hover:bg-gray-50 text-gray-900 font-medium text-start"
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
