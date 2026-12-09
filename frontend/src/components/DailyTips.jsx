import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { X, MapPin, Loader2, Lightbulb, ChevronDown, ChevronUp, Sunrise, Sunset } from 'lucide-react';
import safeStorage from '../utils/safeStorage';
import {
  getWeather, describeWeatherCode, formatTemp, placeLabel, localParts, isWetCode,
  getDailyTipsPrefs, DAILY_TIPS_PREFS_EVENT, locationAlreadyAllowed, detectPreciseLocation
} from '../utils/weather';
import { buildDailyTips } from '../utils/dailyTips';
import { getUserTimeZone, getUserLocation, hasDetectedLocation } from '../utils/userLocation';
import { formatClock } from '../utils/timeFormat';
import { getShabbatWindow } from '../utils/shabbatHelper';
import { loadDailyTasks, loadTodayStatuses, buildTodayItems, TASKS_CHANGED_EVENT } from '../utils/dailyTasks';
import { toBody } from './TasksToday';

const DISMISS_KEY = 'calendai-tips-dismissed';
const REFRESH_MS = 30 * 60 * 1000;
const GPS_STALE_MS = 3 * 60 * 60 * 1000;
let langRef = 'he';

// ── Shared state: one fetch for the chip, the sheet and the tips card ──────
let shared = { data: null, at: 0, promise: null };
let triedSilentGps = false;
const listeners = new Set();
function publish() { listeners.forEach(fn => { try { fn(shared.data); } catch (e) {} }); }

async function loadShared(force = false) {
  if (!force && shared.data && Date.now() - shared.at < REFRESH_MS) return shared.data;
  if (shared.promise) {
    if (!force) return shared.promise;
    await shared.promise.catch(() => {});
  }
  shared.promise = getWeather({ force })
    .then(d => { shared.data = d; shared.at = Date.now(); publish(); return d; })
    .catch(() => shared.data)
    .finally(() => { shared.promise = null; });
  return shared.promise;
}

/** On/off from Settings, live. */
export function useDailyTipsPrefs() {
  const [prefs, setPrefs] = useState(() => getDailyTipsPrefs());
  useEffect(() => {
    const on = () => setPrefs(getDailyTipsPrefs());
    try { window.addEventListener(DAILY_TIPS_PREFS_EVENT, on); } catch (e) {}
    return () => { try { window.removeEventListener(DAILY_TIPS_PREFS_EVENT, on); } catch (e) {} };
  }, []);
  return prefs;
}

function useWeather(enabled) {
  const [data, setData] = useState(shared.data);
  useEffect(() => {
    if (!enabled) return undefined;
    listeners.add(setData);
    let alive = true;
    (async () => {
      // Use the precise location silently when it was already allowed.
      try {
        // Refresh when there is no fix, when it has no place name yet, or when it is
        // older than a few hours (the user may have moved: Jerusalem → Netanya).
        const loc = getUserLocation();
        const stale = loc.source !== 'gps' || !loc.city || Date.now() - (loc.at || 0) > GPS_STALE_MS;
        if (!triedSilentGps && stale) {
          triedSilentGps = true;
          // Some app web views have no Permissions API; an earlier saved fix means
          // location was allowed, so asking again shows no prompt.
          const allowed = (await locationAlreadyAllowed()) || hasDetectedLocation();
          const ok = allowed && await detectPreciseLocation({ lang: langRef }).then(() => true, () => false);
          if (ok && alive) { await loadShared(true); return; }
        }
      } catch (e) {}
      if (alive) loadShared(false);
    })();
    const id = setInterval(() => loadShared(false), REFRESH_MS);
    return () => { alive = false; listeners.delete(setData); clearInterval(id); };
  }, [enabled]);
  return data;
}

function nowHourIndex(weather) {
  const nowSec = Date.now() / 1000;
  const i = (weather?.hourly || []).findIndex(h => h.time + 3600 > nowSec);
  return i < 0 ? 0 : i;
}

// ── Header chip ─────────────────────────────────────────────────────────────

/** Small "🌧️ 14°" button in the header. Tap opens the forecast. */
export function WeatherChip({ lang = 'he', onOpen }) {
  langRef = lang;
  const prefs = useDailyTipsPrefs();
  const weather = useWeather(prefs.weather);
  if (!prefs.weather || !weather || !weather.current) return null;
  const tz = weather.location?.timeZone || getUserTimeZone();
  const c = weather.current;
  const info = describeWeatherCode(c.code, { isDay: c.isDay, lang });
  const label = lang === 'he' ? `מזג אוויר: ${info.label}, ${formatTemp(c.temp, lang, tz)}` : `Weather: ${info.label}, ${formatTemp(c.temp, lang, tz)}`;
  return (
    <button
      onClick={onOpen}
      aria-label={label}
      title={label}
      className="flex items-center gap-1 h-[42px] px-2.5 rounded-[14px] bg-white shadow-[0_4px_14px_-8px_rgba(40,30,120,0.3)] text-[#2A2D45] font-bold text-[14px] shrink-0"
    >
      <span className="text-[18px] leading-none" aria-hidden="true">{info.emoji}</span>
      <span dir="ltr">{formatTemp(c.temp, lang, tz)}</span>
    </button>
  );
}

// ── Forecast sheet ──────────────────────────────────────────────────────────

function dayDate(unixSec, tz) {
  try {
    const p = localParts(unixSec + 12 * 3600, tz);
    return `${p.d}.${p.mo}`;
  } catch (e) { return ''; }
}

function dayName(unixSec, tz, i, lang) {
  if (i === 0) return lang === 'he' ? 'היום' : 'Today';
  if (i === 1) return lang === 'he' ? 'מחר' : 'Tomorrow';
  try {
    return new Date(unixSec * 1000 + 12 * 3600 * 1000).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-US', { weekday: 'long', timeZone: tz });
  } catch (e) { return ''; }
}

export function WeatherSheet({ lang = 'he', onClose }) {
  const he = lang === 'he';
  const weather = useWeather(true);
  const [locBusy, setLocBusy] = useState(false);
  const [locError, setLocError] = useState('');
  const tz = weather?.location?.timeZone || getUserTimeZone();
  const T = c => formatTemp(c, lang, tz);
  const hm = unix => { const p = localParts(unix, tz); return formatClock(p.hour, p.minute, lang); };

  const useExact = async () => {
    setLocBusy(true);
    setLocError('');
    try {
      await detectPreciseLocation({ lang });
      await loadShared(true);
    } catch (e) {
      setLocError(he ? 'לא הצלחנו לזהות מיקום. אפשר לאשר גישה למיקום בהגדרות המכשיר.' : "Couldn't get your location. You can allow location access in your device settings.");
    } finally {
      setLocBusy(false);
    }
  };

  const start = weather ? nowHourIndex(weather) : 0;
  const hours = weather ? weather.hourly.slice(start, start + 24) : [];
  const today = weather?.daily?.[0];
  const cur = weather?.current;
  const info = cur ? describeWeatherCode(cur.code, { isDay: cur.isDay, lang }) : null;
  const allMin = weather ? Math.min(...weather.daily.map(d => d.min)) : 0;
  const allMax = weather ? Math.max(...weather.daily.map(d => d.max)) : 1;
  const span = Math.max(1, allMax - allMin);

  return toBody(
    <div style={{ zIndex: 10040 }} className="fixed inset-0 flex items-end sm:items-center justify-center" dir={he ? 'rtl' : 'ltr'}>
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <div className="relative w-full sm:max-w-md bg-[#F6F5FB] rounded-t-[28px] sm:rounded-[28px] shadow-2xl max-h-[calc(100%-16px)] overflow-y-auto">
        <div className="sticky top-0 z-10 bg-[#F6F5FB] px-5 pt-5 pb-3 flex items-center justify-between">
          <div className="min-w-0">
            <h2 className="text-xl font-extrabold text-[#0E1020]">{he ? 'מזג האוויר' : 'Weather'}</h2>
            {weather && (
              <div className="text-xs text-[#6E7189] flex items-center gap-1 mt-0.5">
                <MapPin className="w-3 h-3" />
                {placeLabel(weather.location, lang)}
                {weather.location?.source === 'gps'
                  ? (weather.location?.city ? (he ? ' · המיקום שלך' : ' · your location') : '')
                  : (he ? ' (לפי אזור הזמן, לא המיקום שלך)' : ' (by time zone, not your location)')}
              </div>
            )}
          </div>
          <button onClick={onClose} aria-label={he ? 'סגירה' : 'Close'} className="w-10 h-10 rounded-full bg-white flex items-center justify-center text-slate-600 shadow-sm"><X className="w-5 h-5" /></button>
        </div>

        <div className="px-5 space-y-4" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 24px)' }}>
          {!weather ? (
            <div className="py-10 text-center text-sm text-slate-500"><Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-slate-300" />{he ? 'טוען תחזית...' : 'Loading forecast...'}</div>
          ) : (
            <>
              {/* Now */}
              <div className="relative overflow-hidden rounded-[26px] bg-night text-white p-5">
                <div aria-hidden="true" className="aurora-blob w-52 h-52 bg-[#7C5CFF] opacity-70 -top-20 -left-16" style={{ filter: 'blur(40px)' }} />
                <div aria-hidden="true" className="aurora-blob w-40 h-40 bg-[#FF6FA8] opacity-40 -bottom-24 left-24" style={{ filter: 'blur(40px)' }} />
                <div className="relative flex items-center gap-4">
                  <span className="text-[56px] leading-none" aria-hidden="true">{info.emoji}</span>
                  <div className="min-w-0">
                    <div className="text-[44px] font-extrabold leading-none" dir="ltr">{T(cur.temp)}</div>
                    <div className="text-sm text-white/80 mt-1">{info.label}</div>
                  </div>
                </div>
                <div className="relative mt-4 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-white/75">
                  <span>{he ? 'מרגיש כמו' : 'Feels like'} <b dir="ltr">{T(cur.feels)}</b></span>
                  {today && <span>{he ? 'היום' : 'Today'} <b dir="ltr">{T(today.min)} – {T(today.max)}</b></span>}
                  {today && <span>☔ <b dir="ltr">{today.rain}%</b></span>}
                </div>
              </div>

              {/* Next 24 hours */}
              <div className="bg-white rounded-[22px] shadow-soft p-3">
                <div className="text-xs font-bold text-[#A3A6BB] px-1 mb-2">{he ? '24 השעות הקרובות' : 'Next 24 hours'}</div>
                <div className="flex gap-1 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch' }}>
                  {hours.map((h, i) => {
                    const hi = describeWeatherCode(h.code, { isDay: h.isDay, lang });
                    const p = localParts(h.time, tz);
                    return (
                      <div key={h.time} className={`shrink-0 w-[52px] rounded-2xl py-2 flex flex-col items-center gap-1 ${i === 0 ? 'bg-brand-soft' : ''}`}>
                        <span className="text-[11px] font-semibold text-[#6E7189]" dir="ltr">{i === 0 ? (he ? 'עכשיו' : 'Now') : formatClock(p.hour, 0, lang).replace(':00', '')}</span>
                        <span className="text-[20px] leading-none" aria-hidden="true">{hi.emoji}</span>
                        <span className="text-[13px] font-bold text-[#0E1020]" dir="ltr">{T(h.temp)}</span>
                        <span className={`text-[10.5px] font-semibold ${h.rain >= 20 ? 'text-sky-600' : 'text-transparent'}`} dir="ltr">{h.rain}%</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Seven days */}
              <div className="bg-white rounded-[22px] shadow-soft divide-y divide-[#F0EEF6]">
                {weather.daily.map((d, i) => {
                  const di = describeWeatherCode(d.code, { lang });
                  const left = ((d.min - allMin) / span) * 100;
                  const width = Math.max(8, ((d.max - d.min) / span) * 100);
                  return (
                    <div key={d.time} className="flex items-center gap-3 px-4 py-3">
                      <span className="w-16 min-w-0 leading-tight">
                        <span className="block text-sm font-bold text-[#0E1020] truncate">{dayName(d.time, tz, i, lang)}</span>
                        {i > 0 && <span className="block text-[10.5px] text-[#A3A6BB]" dir="ltr">{dayDate(d.time, tz)}</span>}
                      </span>
                      <span className="text-[20px] w-7 text-center" aria-hidden="true" title={di.label}>{di.emoji}</span>
                      <span className={`w-10 text-[11.5px] font-semibold ${d.rain >= 20 ? 'text-sky-600' : 'text-[#A3A6BB]'}`} dir="ltr">☔{d.rain}%</span>
                      <span className="text-[13px] text-[#6E7189] w-8 text-end" dir="ltr">{T(d.min)}</span>
                      <span className="flex-1 h-1.5 rounded-full bg-[#F0EEF6] relative">
                        <span className="absolute h-1.5 rounded-full bg-aurora" style={{ insetInlineStart: `${left}%`, width: `${Math.min(100 - left, width)}%` }} />
                      </span>
                      <span className="text-[13px] font-bold text-[#0E1020] w-8" dir="ltr">{T(d.max)}</span>
                    </div>
                  );
                })}
              </div>

              {today && today.sunrise && (
                <div className="flex items-center justify-around bg-white rounded-[22px] shadow-soft py-3 text-sm text-[#2A2D45]">
                  <span className="flex items-center gap-1.5"><Sunrise className="w-4 h-4 text-amber-500" />{he ? 'זריחה' : 'Sunrise'} <b dir="ltr">{hm(today.sunrise)}</b></span>
                  <span className="flex items-center gap-1.5"><Sunset className="w-4 h-4 text-orange-500" />{he ? 'שקיעה' : 'Sunset'} <b dir="ltr">{hm(today.sunset)}</b></span>
                </div>
              )}

              {weather.location?.source !== 'gps' && (
                <div>
                  <button onClick={useExact} disabled={locBusy} className="w-full h-11 rounded-2xl bg-white border border-[#ECEAF3] text-sm font-semibold text-brand flex items-center justify-center gap-2 disabled:opacity-60">
                    {locBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <MapPin className="w-4 h-4" />}
                    {he ? 'תחזית לפי המיקום המדויק שלי' : 'Use my exact location'}
                  </button>
                  <p className="text-[11px] text-[#A3A6BB] mt-1.5 text-center">
                    {he ? 'כרגע התחזית לפי אזור הזמן שבחרת.' : 'The forecast now follows your chosen time zone.'}
                  </p>
                  {locError && <p className="text-xs text-rose-600 mt-1 text-center">{locError}</p>}
                </div>
              )}

              <p className="text-[11px] text-[#A3A6BB] text-center">
                {he ? 'נתוני מזג אוויר: ' : 'Weather data: '}
                <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" className="underline">Open-Meteo.com</a>
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Tips card ───────────────────────────────────────────────────────────────

function todayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function readDismissed() {
  try {
    const raw = safeStorage.getItem(DISMISS_KEY);
    const v = raw ? JSON.parse(raw) : null;
    return v && v.date === todayKey() && Array.isArray(v.ids) ? v.ids : [];
  } catch (e) { return []; }
}

function candleLightingToday(lang) {
  try {
    const now = new Date();
    if (now.getDay() !== 5) return null;
    const { start } = getShabbatWindow(now);
    const p = localParts(Math.floor(start.getTime() / 1000), getUserTimeZone());
    return formatClock(p.hour, p.minute, lang);
  } catch (e) { return null; }
}

function useTaskItems(user, todayEvents, lang, enabled) {
  const [state, setState] = useState({ tasks: [], statuses: {} });
  const reload = useCallback(async () => {
    try {
      const [tasks, statuses] = await Promise.all([loadDailyTasks(user), loadTodayStatuses(user)]);
      setState({ tasks: tasks || [], statuses: statuses || {} });
    } catch (e) {}
  }, [user]);
  useEffect(() => {
    if (!enabled) return undefined;
    reload();
    try { window.addEventListener(TASKS_CHANGED_EVENT, reload); } catch (e) {}
    return () => { try { window.removeEventListener(TASKS_CHANGED_EVENT, reload); } catch (e) {} };
  }, [enabled, reload]);
  const items = useMemo(() => buildTodayItems({ todayEvents, dailyTasks: state.tasks, lang }), [todayEvents, state.tasks, lang]);
  return { items, statuses: state.statuses };
}

const ACTION_LABEL = {
  alarm: { he: 'לכוון שעון', en: 'Set alarm' },
  tasks: { he: 'לאתגרים', en: 'Challenges' },
  forecast: { he: 'לתחזית', en: 'Forecast' }
};

/**
 * "Tips for today": weather, schedule and task tips, rule-based.
 * Shows 3, the rest behind "more". Each can be hidden for today.
 */
export function DailyTipsCard({ lang = 'he', user, todayEvents, tomorrowEvents, onOpenForecast, onOpenAlarm, onOpenTasks }) {
  langRef = lang;
  const he = lang === 'he';
  const prefs = useDailyTipsPrefs();
  const weather = useWeather(prefs.tips && prefs.weather);
  const { items, statuses } = useTaskItems(user, todayEvents, lang, prefs.tips);
  const [dismissed, setDismissed] = useState(() => readDismissed());
  const [expanded, setExpanded] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick(x => x + 1), 10 * 60 * 1000);
    return () => clearInterval(id);
  }, []);

  const tips = useMemo(() => {
    try {
      return buildDailyTips({
        weather: prefs.weather ? weather : null,
        now: new Date(),
        timeZone: weather?.location?.timeZone || getUserTimeZone(),
        lang,
        todayEvents,
        tomorrowEvents,
        taskItems: items,
        statuses,
        candleLighting: candleLightingToday(lang),
        dismissed
      });
    } catch (e) {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weather, prefs.weather, lang, todayEvents, tomorrowEvents, items, statuses, dismissed, tick]);

  if (!prefs.tips || tips.length === 0) return null;

  const dismiss = (id) => {
    const next = [...dismissed, id];
    setDismissed(next);
    try { safeStorage.setItem(DISMISS_KEY, JSON.stringify({ date: todayKey(), ids: next })); } catch (e) {}
  };
  const runAction = (a) => {
    if (a === 'alarm' && onOpenAlarm) onOpenAlarm();
    else if (a === 'tasks' && onOpenTasks) onOpenTasks();
    else if (a === 'forecast' && onOpenForecast) onOpenForecast();
  };

  const shown = expanded ? tips : tips.slice(0, 3);
  const more = tips.length - shown.length;
  const rainy = weather?.current && isWetCode(weather.current.code);

  return (
    <div className="bg-white rounded-[24px] shadow-soft p-4" dir={he ? 'rtl' : 'ltr'}>
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-2 text-[15px] font-extrabold text-[#0E1020]">
          <span className={`w-7 h-7 rounded-full flex items-center justify-center ${rainy ? 'bg-sky-50 text-sky-600' : 'bg-amber-50 text-amber-500'}`}>
            <Lightbulb className="w-4 h-4" />
          </span>
          {new Date().getHours() >= 18 ? (he ? 'טיפים להערב ולמחר' : 'Tips for tonight and tomorrow') : (he ? 'טיפים להיום' : 'Tips for today')}
        </div>
      </div>
      <ul className="space-y-1.5">
        {shown.map(tip => (
          <li key={tip.id} className="flex items-start gap-2.5 rounded-2xl bg-[#F8F7FC] px-3 py-2.5">
            <span className="text-[19px] leading-6 shrink-0" aria-hidden="true">{tip.emoji}</span>
            <div className="flex-1 min-w-0">
              <p className="text-[13.5px] leading-snug text-[#2A2D45]">{tip.text}</p>
              {tip.action && ACTION_LABEL[tip.action] && (
                <button onClick={() => runAction(tip.action)} className="mt-1.5 h-7 px-3 rounded-full bg-brand-soft text-brand text-[12px] font-bold">
                  {ACTION_LABEL[tip.action][he ? 'he' : 'en']}
                </button>
              )}
            </div>
            <button onClick={() => dismiss(tip.id)} aria-label={he ? 'הסתרה להיום' : 'Hide for today'} className="w-7 h-7 -m-1 rounded-full text-[#C2C4D3] hover:text-[#6E7189] flex items-center justify-center shrink-0">
              <X className="w-3.5 h-3.5" />
            </button>
          </li>
        ))}
      </ul>
      {(more > 0 || expanded) && tips.length > 3 && (
        <button onClick={() => setExpanded(e => !e)} className="mt-2 w-full h-8 text-[12.5px] font-bold text-brand flex items-center justify-center gap-1">
          {expanded
            ? <>{he ? 'פחות' : 'Less'} <ChevronUp className="w-3.5 h-3.5" /></>
            : <>{he ? `עוד ${more} טיפים` : `${more} more tips`} <ChevronDown className="w-3.5 h-3.5" /></>}
        </button>
      )}
    </div>
  );
}
