import React from 'react';
import { CheckCircle2, X } from 'lucide-react';

/**
 * "I scheduled ..." card: what the AI just saved for the user, with a "fix"
 * button that takes it back and opens the editable proposal card instead.
 */
export default function SavedParseCard({ card, onFix, onClose, saving, t, dayTranslations, isRTL }) {
  const items = Array.isArray(card.items) ? card.items : [];
  return (
    <div dir={isRTL ? 'rtl' : 'ltr'} className="mt-3 bg-emerald-50 border border-emerald-200 rounded-xl p-4" data-testid="saved-parse-card">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 text-emerald-800 font-semibold">
          <CheckCircle2 className="w-5 h-5 text-emerald-600" />
          <span>{t.savedTitle || 'I scheduled:'}</span>
        </div>
        <button type="button" onClick={onClose} aria-label={t.previewCancel || 'Close'} className="text-emerald-700 hover:text-emerald-900 p-1">
          <X className="w-4 h-4" />
        </button>
      </div>
      <ul className="mt-2 space-y-1 text-sm text-emerald-900">
        {items.map((item, i) => {
          const day = item.targetDate ? String(item.targetDate).slice(8, 10) + '/' + String(item.targetDate).slice(5, 7) : (dayTranslations?.[item.day] || (item.day === 'Today' ? '' : item.day));
          return (
            <li key={`${i}-${item.title}`}>
              <span className="font-medium">{item.title}</span>
              <span className="text-emerald-700"> · {[day, item.startTime].filter(Boolean).join(' ')}</span>
            </li>
          );
        })}
      </ul>
      <div className="mt-3">
        <button
          type="button"
          onClick={onFix}
          disabled={saving}
          className="px-4 py-2 rounded-lg bg-white border border-emerald-300 text-emerald-800 text-sm font-medium hover:bg-emerald-100 transition disabled:opacity-50"
        >
          {saving ? (t.previewSaving || '…') : (t.savedFix || 'Fix')}
        </button>
      </div>
    </div>
  );
}
