import React from "react";
import { Bell, CheckSquare, Calendar, Loader2, Trash2, SkipForward, X, Repeat } from "lucide-react";

/**
 * Confirm card for "בטל את התזכורת על המקרר" / "דלג השבוע על חוג" typed in the
 * chat box. Lists what matched (server: services/chatCancel), each with a
 * checkbox; one tap cancels the whole series, or skips just the next time.
 */
function formatDate(iso, lang) {
  if (!iso || typeof iso !== 'string') return '';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return '';
  try {
    return new Date(y, m - 1, d).toLocaleDateString(lang === 'en' ? 'en-US' : 'he-IL', { weekday: 'long', day: 'numeric', month: 'numeric' });
  } catch (e) {
    return iso;
  }
}

export default function CancelPreviewCard({ preview, onChange, onConfirm, onCancel, onNotThis, saving, t, isRTL, lang }) {
  const { items, mode } = preview;
  const selected = preview.selected || items.map(() => true);
  const count = selected.filter(Boolean).length;
  const skip = mode === 'skip';

  const toggle = (index) => {
    const next = selected.map((v, i) => (i === index ? !v : v));
    onChange({ ...preview, selected: next });
  };

  return (
    <div className="mt-3 bg-rose-50/70 border border-rose-200 rounded-2xl p-4" dir={isRTL ? 'rtl' : 'ltr'}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="font-semibold text-rose-900">{skip ? (t.cancelSkipTitle || 'Skip just this time?') : (t.cancelDeleteTitle || 'Cancel these?')}</span>
        <button onClick={onCancel} disabled={saving} aria-label={t.previewCancel || 'Cancel'} className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 hover:bg-white transition disabled:opacity-40">
          <X className="w-4 h-4" />
        </button>
      </div>
      <p className="text-sm text-rose-800/80 mb-3">{skip ? (t.cancelSkipHint || 'Only the next time is skipped; the series stays.') : (t.cancelDeleteHint || 'A repeating item is cancelled with all its future times.')}</p>

      <div className="space-y-2">
        {items.map((item, index) => {
          const Icon = item.type === 'reminder' ? Bell : item.isTask ? CheckSquare : Calendar;
          const time = item.type === 'reminder' ? item.time : item.startTime;
          return (
            <label key={`${item.type}-${item.id || item.day}-${item.title}-${index}`} className="flex items-center gap-3 bg-white rounded-xl border border-slate-200 p-3 cursor-pointer">
              <input type="checkbox" checked={Boolean(selected[index])} onChange={() => toggle(index)} disabled={saving}
                className="w-5 h-5 accent-rose-600 shrink-0" />
              <Icon className={`w-4 h-4 shrink-0 ${item.type === 'reminder' ? 'text-amber-500' : item.isTask ? 'text-emerald-600' : 'text-indigo-500'}`} />
              <span className="flex-1 min-w-0">
                <span className="block font-medium text-slate-800 truncate">{item.title}</span>
                <span className="block text-xs text-slate-500">
                  {time && <span dir="ltr">{time}</span>}
                  {item.recurring && <span className="inline-flex items-center gap-0.5 mx-1"><Repeat className="w-3 h-3" />{t.cancelRepeating || 'repeats'}</span>}
                  {item.date && (skip || !item.recurring) && <span className="mx-1">· {skip ? `${t.cancelSkipOn || 'skip'} ` : ''}{formatDate(item.date, lang)}</span>}
                </span>
              </span>
            </label>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 mt-3">
        <button onClick={onConfirm} disabled={saving || count === 0}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 text-white font-semibold hover:bg-rose-700 transition disabled:opacity-50">
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : skip ? <SkipForward className="w-4 h-4" /> : <Trash2 className="w-4 h-4" />}
          {skip ? (t.cancelSkipConfirm || 'Skip') : (t.cancelDeleteConfirm || 'Cancel them')}{count > 1 ? ` (${count})` : ''}
        </button>
        <button onClick={onNotThis} disabled={saving}
          className="px-3 py-2 rounded-xl text-sm text-slate-600 hover:bg-white transition disabled:opacity-50">
          {t.cancelNotThis || 'Not this: add it as new'}
        </button>
      </div>
    </div>
  );
}
