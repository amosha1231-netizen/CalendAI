import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { X, MapPin, Loader2, Lightbulb, ChevronDown, ChevronUp, Sunrise, Sunset, CalendarDays } from 'lucide-react';
import WeatherIcon from './WeatherIcon';
import safeStorage from '../utils/safeStorage';
import {
  getWeather, describeWeatherCode, skyTheme, forecastSummary, formatTemp, placeLabel, localParts, isWetCode, hoursForDay,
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
      <WeatherIcon kind={info.icon} size={24} tone="light" />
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
  if (i === 1 && lang === 'he') return 'מחר';
  try {
    const name = new Date(unixSec * 1000 + 12 * 3600 * 1000).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-US', { weekday: lang === 'he' ? 'long' : 'short', timeZone: tz });
    return lang === 'he' ? name.replace(/^יום\s+/, '') : name;
  } catch (e) { return ''; }
}

const SKY = {
  day: { bg: 'linear-gradient(180deg,#3E86D8 0%,#6FA6E6 50%,#A9C6EE 100%)', glow: 'sun' },
  dayCloudy: { bg: 'linear-gradient(180deg,#5E87B8 0%,#8AA8CC 55%,#B7C8DD 100%)', glow: 'sun' },
  dawn: { bg: 'linear-gradient(180deg,#4B5BA8 0%,#B48AC4 55%,#F6B99A 100%)', glow: 'sun' },
  dusk: { bg: 'linear-gradient(180deg,#2E3278 0%,#8E5BA6 55%,#F08E7E 100%)', glow: 'aurora' },
  night: { bg: 'linear-gradient(180deg,#0B1030 0%,#1B1F4A 55%,#2B2460 100%)', glow: 'aurora', stars: true },
  nightCloudy: { bg: 'linear-gradient(180deg,#1A1E36 0%,#2C3150 55%,#3A3962 100%)', glow: 'aurora', stars: true, fewStars: true },
  rain: { bg: 'linear-gradient(180deg,#4A5A78 0%,#6B7B96 55%,#8D9BB2 100%)' },
  rainNight: { bg: 'linear-gradient(180deg,#151A2E 0%,#262D47 60%,#353B5C 100%)', glow: 'aurora' },
  storm: { bg: 'linear-gradient(180deg,#1E2033 0%,#363851 55%,#4C4A6A 100%)', glow: 'aurora' },
  fog: { bg: 'linear-gradient(180deg,#7D8597 0%,#A1A8B6 55%,#C3C8D2 100%)' },
  snow: { bg: 'linear-gradient(180deg,#7E96B8 0%,#A9BCD6 55%,#D4DFEC 100%)' }
};

// Stars at fixed spots (no randomness between renders).
const STARS = Array.from({ length: 48 }, (_, i) => {
  const a = ((i * 9301 + 49297) % 233280) / 233280;
  const b = ((i * 7919 + 1237) % 104729) / 104729;
  return { left: `${(a * 100).toFixed(1)}%`, top: `${(b * 42).toFixed(1)}%`, size: a > 0.85 ? 2.5 : 1.5, op: 0.3 + b * 0.5 };
});

// Our own temperature colour scale for the range bars.
function tempColor(c) {
  if (c <= 0) return '#9FB8FF';
  if (c <= 8) return '#5BC8E8';
  if (c <= 14) return '#7FE0C2';
  if (c <= 20) return '#FFD166';
  if (c <= 27) return '#FFA24C';
  return '#FF6B6B';
}

export function WeatherSheet({ lang = 'he', onClose }) {
  const he = lang === 'he';
  const weather = useWeather(true);
  const [locBusy, setLocBusy] = useState(false);
  const [locError, setLocError] = useState('');
  const [dayIdx, setDayIdx] = useState(0); // 0 = now; tapping a day below shows that day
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
  const picked = weather?.daily?.[dayIdx] || null;
  const showingToday = dayIdx === 0 || !picked;
  const hours = weather
    ? (showingToday ? weather.hourly.slice(start, start + 24) : hoursForDay(weather.hourly, picked.time, tz))
    : [];
  const today = weather?.daily?.[0];
  const shown = showingToday ? today : picked;
  const cur = weather?.current;
  const info = cur ? describeWeatherCode(showingToday ? cur.code : picked.code, { isDay: showingToday ? cur.isDay : true, lang }) : null;
  const allMin = weather ? Math.min(...weather.daily.map(d => d.min)) : 0;
  const allMax = weather ? Math.max(...weather.daily.map(d => d.max)) : 1;
  const span = Math.max(1, allMax - allMin);
  let summary = '';
  try { summary = weather && showingToday ? forecastSummary({ hours, daily: weather.daily, lang, clock: hm, temp: T }) : ''; } catch (e) {}
  if (!showingToday && picked && picked.rain >= 20) summary = he ? `סיכוי לגשם עד ${picked.rain}%.` : `Chance of rain up to ${picked.rain}%.`;
  const theme = cur
    ? skyTheme({ code: cur.code, isDay: cur.isDay, nowSec: Date.now() / 1000, sunrise: today?.sunrise, sunset: today?.sunset })
    : 'night';
  const sky = SKY[theme] || SKY.night;
  const glass = 'bg-white/[0.12] backdrop-blur-md';
  const divider = 'border-white/15';
  const lightSky = ['day', 'dayCloudy', 'dawn', 'fog', 'snow', 'rain'].includes(theme);
  const rainText = lightSky ? 'text-white' : 'text-[#A8DEFF]';

  return toBody(
    <div style={{ zIndex: 10040 }} className="fixed inset-0 flex items-end sm:items-center justify-center" dir={he ? 'rtl' : 'ltr'}>
      <div className="absolute inset-0 bg-slate-900/50" onClick={onClose} />
      <div
        className="relative w-full sm:max-w-md rounded-t-[28px] sm:rounded-[28px] shadow-2xl h-[calc(100%-12px)] sm:h-auto sm:max-h-[calc(100%-32px)] overflow-hidden text-white"
        style={{ background: sky.bg, transition: 'background 600ms ease' }}
      >
        {/* Sky decoration */}
        <div aria-hidden="true" className="absolute inset-0 pointer-events-none overflow-hidden">
          {sky.stars && STARS.filter((_, i) => !sky.fewStars || i % 3 === 0).map((st, i) => (
            <span key={i} className="absolute rounded-full bg-white" style={{ left: st.left, top: st.top, width: st.size, height: st.size, opacity: st.op }} />
          ))}
          {sky.glow === 'sun' && <div className="absolute w-72 h-72 -top-24 rounded-full" style={{ insetInlineEnd: '-5rem', background: 'radial-gradient(closest-side, rgba(255,236,170,.7), transparent)' }} />}
          {sky.glow === 'aurora' && <div className="absolute w-[130%] h-72 -bottom-36 -left-[15%] rounded-full" style={{ background: 'radial-gradient(closest-side, rgba(124,92,255,.42), transparent)' }} />}
        </div>

        <div className="relative h-full overflow-y-auto" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 24px)' }}>
          <div className="sticky top-0 z-10 flex justify-end px-4 pt-4">
            <button onClick={onClose} aria-label={he ? 'סגירה' : 'Close'} className={`w-9 h-9 rounded-full ${glass} flex items-center justify-center text-white`}><X className="w-5 h-5" /></button>
          </div>

          {!weather ? (
            <div className="py-24 text-center text-sm text-white/80"><Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-white/60" />{he ? 'טוען תחזית...' : 'Loading forecast...'}</div>
          ) : (
            <div className="px-4 space-y-3">
              {/* Now: big and light */}
              <div className="text-center -mt-4 pb-6">
                <div className="text-[12px] font-medium text-white/80 flex items-center justify-center gap-1">
                  <MapPin className="w-3 h-3" />
                  {weather.location?.source === 'gps' ? (he ? 'המיקום שלי' : 'My location') : (he ? 'לפי אזור הזמן' : 'By time zone')}
                </div>
                <div className="text-[30px] font-normal leading-tight">{placeLabel(weather.location, lang)}</div>
                {!showingToday && (
                  <button onClick={() => setDayIdx(0)} className="text-[13px] font-semibold text-white/90 underline underline-offset-2 mt-1">
                    {he ? `${dayName(picked.time, tz, dayIdx, lang)} ${dayDate(picked.time, tz)} · חזרה לעכשיו` : `${dayName(picked.time, tz, dayIdx, lang)} ${dayDate(picked.time, tz)} · Back to now`}
                  </button>
                )}
                <div className="text-[96px] font-thin leading-none tracking-tight" dir="ltr" style={{ marginInlineStart: '0.3em' }}>{T(showingToday ? cur.temp : picked.max)}</div>
                <div className="text-[19px] font-medium text-white/85">{info.label}</div>
                {shown && (
                  <div className="text-[16px] font-medium mt-0.5 flex items-center justify-center gap-3">
                    <span>{he ? 'גבוהה' : 'High'} <span dir="ltr">{T(shown.max)}</span></span>
                    <span className="text-white/50">·</span>
                    <span>{he ? 'נמוכה' : 'Low'} <span dir="ltr">{T(shown.min)}</span></span>
                  </div>
                )}
              </div>

              {/* Summary + next 24 hours */}
              <div className={`${glass} rounded-[20px] px-3.5 pt-3 pb-2.5`}>
                {summary && <p className={`text-[14px] leading-snug pb-2.5 mb-2 border-b ${divider}`}>{summary}</p>}
                <div className="flex gap-1 overflow-x-auto" style={{ scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch' }}>
                  {hours.map((h, i) => {
                    const hi = describeWeatherCode(h.code, { isDay: h.isDay, lang });
                    const p = localParts(h.time, tz);
                    return (
                      <div key={h.time} className="shrink-0 w-[48px] py-1 flex flex-col items-center">
                        <span className="text-[13px] font-medium" dir="ltr">{i === 0 && showingToday ? (he ? 'עכשיו' : 'Now') : formatClock(p.hour, 0, lang).replace(':00', '')}</span>
                        <span className="h-10 flex flex-col items-center justify-center">
                          <WeatherIcon kind={hi.icon} size={28} title={hi.label} />
                          {h.rain >= 20 && <span className={`text-[10px] font-bold -mt-0.5 ${rainText}`} dir="ltr">{h.rain}%</span>}
                        </span>
                        <span className="text-[16px] font-medium" dir="ltr">{T(h.temp)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Next days */}
              <div className={`${glass} rounded-[20px] px-3.5 py-2`}>
                <div className={`text-[12px] font-medium text-white/70 pb-1.5 border-b ${divider} flex items-center gap-1.5`}>
                  <CalendarDays className="w-3.5 h-3.5" />
                  {he ? `תחזית ל-${weather.daily.length} ימים` : `${weather.daily.length}-day forecast`}
                </div>
                {weather.daily.map((d, i) => {
                  const di = describeWeatherCode(d.code, { lang });
                  const left = ((d.min - allMin) / span) * 100;
                  const width = Math.max(6, ((d.max - d.min) / span) * 100);
                  const nowPos = i === 0 && cur ? Math.min(100, Math.max(0, ((cur.temp - allMin) / span) * 100)) : null;
                  return (
                    <button
                      type="button"
                      key={d.time}
                      onClick={() => setDayIdx(i)}
                      aria-pressed={dayIdx === i}
                      className={`w-full flex items-center gap-2.5 h-[50px] text-start ${dayIdx === i ? 'bg-white/15 rounded-xl px-1.5 -mx-1.5' : ''} ${i < weather.daily.length - 1 ? `border-b ${divider}` : ''}`}
                    >
                      <span className="w-[62px] min-w-0 leading-tight">
                        <span className="block text-[16px] font-medium truncate">{dayName(d.time, tz, i, lang)}</span>
                        {i > 1 && <span className="block text-[10.5px] text-white/60" dir="ltr">{dayDate(d.time, tz)}</span>}
                      </span>
                      <span className="w-9 flex flex-col items-center shrink-0">
                        <WeatherIcon kind={di.icon} size={26} title={di.label} />
                        {d.rain >= 20 && <span className={`text-[10px] font-bold -mt-0.5 ${rainText}`} dir="ltr">{d.rain}%</span>}
                      </span>
                      <span className="w-9 text-[16px] text-white/55 text-center shrink-0" dir="ltr">{T(d.min)}</span>
                      <span className="flex-1 h-[5px] rounded-full bg-black/20 relative">
                        <span
                          className="absolute h-[5px] rounded-full"
                          style={{ insetInlineStart: `${left}%`, width: `${Math.min(100 - left, width)}%`, background: `linear-gradient(to ${he ? 'left' : 'right'}, ${tempColor(d.min)}, ${tempColor(d.max)})` }}
                        />
                        {nowPos != null && (
                          <span className="absolute -top-[3px] w-[11px] h-[11px] rounded-full bg-white border-2 border-black/25" style={{ insetInlineStart: `calc(${nowPos}% - 5.5px)` }} />
                        )}
                      </span>
                      <span className="w-9 text-[16px] font-medium text-center shrink-0" dir="ltr">{T(d.max)}</span>
                    </button>
                  );
                })}
              </div>

              {shown && shown.sunrise && (
                <div className="grid grid-cols-2 gap-3">
                  <div className={`${glass} rounded-[20px] p-3.5`}>
                    <div className="text-[12px] font-medium text-white/70 flex items-center gap-1.5"><Sunrise className="w-3.5 h-3.5" />{he ? 'זריחה' : 'Sunrise'}</div>
                    <div className="text-[26px] font-light mt-1" dir="ltr">{hm(shown.sunrise)}</div>
                  </div>
                  <div className={`${glass} rounded-[20px] p-3.5`}>
                    <div className="text-[12px] font-medium text-white/70 flex items-center gap-1.5"><Sunset className="w-3.5 h-3.5" />{he ? 'שקיעה' : 'Sunset'}</div>
                    <div className="text-[26px] font-light mt-1" dir="ltr">{hm(shown.sunset)}</div>
                  </div>
                </div>
              )}

              {weather.location?.source !== 'gps' && (
                <div>
                  <button onClick={useExact} disabled={locBusy} className={`w-full h-11 rounded-2xl ${glass} text-sm font-semibold text-white flex items-center justify-center gap-2 disabled:opacity-60`}>
                    {locBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <MapPin className="w-4 h-4" />}
                    {he ? 'תחזית לפי המיקום המדויק שלי' : 'Use my exact location'}
                  </button>
                  <p className="text-[11px] text-white/70 mt-1.5 text-center">
                    {he ? 'כרגע התחזית לפי אזור הזמן שבחרת.' : 'The forecast now follows your chosen time zone.'}
                  </p>
                  {locError && <p className="text-xs text-rose-200 mt-1 text-center">{locError}</p>}
                </div>
              )}

              <p className="text-[11px] text-white/60 text-center pt-1">
                {he ? 'נתוני מזג אוויר: ' : 'Weather data: '}
                <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" className="underline">Open-Meteo.com</a>
              </p>
            </div>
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
