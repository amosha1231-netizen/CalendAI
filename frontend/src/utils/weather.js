/**
 * Weather for the home screen, from Open-Meteo (free, no API key, CC BY 4.0).
 *
 * Location: the user's GPS fix when they let the app detect it, otherwise a
 * city in their time zone (see userLocation.js). Results are cached for 30
 * minutes so opening the app again does not refetch.
 *
 * Times come back as Unix seconds (timeformat=unixtime), so nothing here
 * parses date strings (Safari-safe).
 */
import safeStorage from './safeStorage';
import { getUserLocation, getUserTimeZone, setDetectedLocation } from './userLocation';
import { normalizeForecast } from './weatherFormat.js';

export {
  describeWeatherCode, skyTheme, forecastSummary, isWetCode, usesFahrenheit, formatTemp, placeLabel, localParts, normalizeForecast, hoursForDay
} from './weatherFormat.js';

// v2: 7-day forecast (v1 held 3 days).
const CACHE_KEY = 'calendai-weather-cache-v2';
const CACHE_MS = 30 * 60 * 1000;
const PREFS_KEY = 'calendai-daily-tips';
export const DAILY_TIPS_PREFS_EVENT = 'calendai:daily-tips-prefs';

// ── On/off (Settings) ───────────────────────────────────────────────────────

/** { weather: boolean, tips: boolean } — both on unless the user turned them off. */
export function getDailyTipsPrefs() {
  try {
    const raw = safeStorage.getItem(PREFS_KEY);
    const p = raw ? JSON.parse(raw) : {};
    return { weather: p.weather !== false, tips: p.tips !== false };
  } catch (e) {
    return { weather: true, tips: true };
  }
}

export function setDailyTipsPrefs(next) {
  const merged = { ...getDailyTipsPrefs(), ...next };
  try { safeStorage.setItem(PREFS_KEY, JSON.stringify(merged)); } catch (e) {}
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(DAILY_TIPS_PREFS_EVENT, { detail: merged }));
  } catch (e) {}
  return merged;
}

// ── Fetch ───────────────────────────────────────────────────────────────────

function buildUrl(lat, lng) {
  const q = [
    `latitude=${lat.toFixed(3)}`,
    `longitude=${lng.toFixed(3)}`,
    'current=temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m,precipitation',
    'hourly=temperature_2m,apparent_temperature,precipitation_probability,weather_code,uv_index,wind_speed_10m,is_day',
    'daily=weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_min,apparent_temperature_max,precipitation_probability_max,uv_index_max,wind_speed_10m_max,sunrise,sunset',
    'timezone=auto',
    'forecast_days=7',
    'timeformat=unixtime'
  ].join('&');
  return `https://api.open-meteo.com/v1/forecast?${q}`;
}

function readCache(lat, lng) {
  try {
    const raw = safeStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw);
    if (!c || Date.now() - c.at > CACHE_MS) return null;
    if (Math.abs(c.lat - lat) > 0.05 || Math.abs(c.lng - lng) > 0.05) return null;
    return c.data;
  } catch (e) {
    return null;
  }
}

function writeCache(lat, lng, data) {
  try { safeStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), lat, lng, data })); } catch (e) {}
}

/**
 * The forecast for where the user is: { current, hourly, daily, place, source }.
 * Throws when offline; callers simply hide the weather then.
 */
export async function getWeather({ force = false } = {}) {
  const loc = getUserLocation();
  const { lat, lng } = loc;
  if (!force) {
    const cached = readCache(lat, lng);
    if (cached) return { ...cached, location: loc };
  }
  if (typeof fetch !== 'function') throw new Error('no fetch');
  const res = await fetch(buildUrl(lat, lng));
  if (!res.ok) throw new Error(`weather ${res.status}`);
  const data = normalizeForecast(await res.json());
  if (!data) throw new Error('weather: bad data');
  writeCache(lat, lng, data);
  return { ...data, location: loc };
}

/** True when the browser already allows location, so asking shows no prompt. */
export async function locationAlreadyAllowed() {
  try {
    if (typeof navigator === 'undefined' || !navigator.permissions || !navigator.permissions.query) return false;
    const st = await navigator.permissions.query({ name: 'geolocation' });
    return st && st.state === 'granted';
  } catch (e) {
    return false;
  }
}

/** City name for coordinates (OpenStreetMap Nominatim), or '' when unknown. */
export async function reverseGeocodeCity(lat, lng, lang = 'he') {
  try {
    if (typeof fetch !== 'function') return '';
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 5000) : null;
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&zoom=10&lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}&accept-language=${lang === 'he' ? 'he' : 'en'}`,
      ctrl ? { signal: ctrl.signal } : undefined
    );
    if (timer) clearTimeout(timer);
    if (!res.ok) return '';
    const a = (await res.json())?.address || {};
    return String(a.city || a.town || a.village || a.municipality || a.county || '').slice(0, 60);
  } catch (e) {
    return '';
  }
}

/** Ask for the device location and keep it for weather and Shabbat times. */
export function detectPreciseLocation({ lang = 'he' } = {}) {
  return new Promise((resolve, reject) => {
    try {
      if (typeof navigator === 'undefined' || !navigator.geolocation) { reject(new Error('unsupported')); return; }
      navigator.geolocation.getCurrentPosition(
        pos => {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          // Keep the chosen time zone so getUserLocation() uses this fix.
          setDetectedLocation({ city: undefined, timezone: getUserTimeZone(), lat, lng });
          // Name the place ("נתניה") for the label. Best effort, never blocks the forecast.
          reverseGeocodeCity(lat, lng, lang).then(city => {
            if (city) setDetectedLocation({ city, timezone: getUserTimeZone(), lat, lng });
            resolve({ lat, lng, city });
          }, () => resolve({ lat, lng }));
        },
        err => reject(err),
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 60 * 60 * 1000 }
      );
    } catch (e) {
      reject(e);
    }
  });
}
