/**
 * Pure weather helpers (no storage, no network), shared by weather.js and
 * dailyTips.js so they can be tested with node --test.
 */

// ── Weather codes (WMO) ─────────────────────────────────────────────────────

const CODE_INFO = [
  // [codes, day emoji, night emoji, he, en, kind]
  [[0], '☀️', '🌙', 'בהיר', 'Clear', 'clear'],
  [[1], '🌤️', '🌙', 'בהיר ברובו', 'Mostly clear', 'clear'],
  [[2], '⛅', '☁️', 'מעונן חלקית', 'Partly cloudy', 'cloudy'],
  [[3], '☁️', '☁️', 'מעונן', 'Cloudy', 'cloudy'],
  [[45, 48], '🌫️', '🌫️', 'ערפל', 'Fog', 'fog'],
  [[51, 53, 55, 56, 57], '🌦️', '🌧️', 'טפטוף', 'Drizzle', 'rain'],
  [[61, 63, 66, 80, 81], '🌧️', '🌧️', 'גשם', 'Rain', 'rain'],
  [[65, 67, 82], '🌧️', '🌧️', 'גשם כבד', 'Heavy rain', 'rain'],
  [[71, 73, 75, 77, 85, 86], '🌨️', '🌨️', 'שלג', 'Snow', 'snow'],
  [[95, 96, 99], '⛈️', '⛈️', 'סופת רעמים', 'Thunderstorm', 'storm']
];

export function describeWeatherCode(code, { isDay = true, lang = 'he' } = {}) {
  const row = CODE_INFO.find(r => r[0].includes(Number(code)));
  if (!row) return { emoji: '🌡️', label: lang === 'he' ? 'מזג אוויר' : 'Weather', kind: 'unknown' };
  return { emoji: isDay ? row[1] : row[2], label: lang === 'he' ? row[3] : row[4], kind: row[5] };
}

export const isWetCode = code => ['rain', 'storm', 'snow'].includes(describeWeatherCode(code).kind);

// ── Units and labels ────────────────────────────────────────────────────────

/** Fahrenheit for English speakers in the US; Celsius for everyone else. */
export function usesFahrenheit(lang, timeZone) {
  return lang === 'en' && /^America\/(New_York|Chicago|Denver|Phoenix|Los_Angeles|Anchorage|Detroit|Indiana|Boise)/.test(String(timeZone || ''));
}

export function formatTemp(celsius, lang, timeZone) {
  if (!Number.isFinite(celsius)) return '–';
  const v = usesFahrenheit(lang, timeZone) ? celsius * 9 / 5 + 32 : celsius;
  return `${Math.round(v)}°`;
}

const CITY_HE = {
  Jerusalem: 'ירושלים', Tel_Aviv: 'תל אביב', Hebron: 'חברון', Gaza: 'עזה',
  New_York: 'ניו יורק', London: 'לונדון', Paris: 'פריז', Los_Angeles: 'לוס אנג׳לס',
  Berlin: 'ברלין', Moscow: 'מוסקבה', Toronto: 'טורונטו', Chicago: 'שיקגו'
};

/** "ירושלים" / "Jerusalem" for a time-zone location, or the GPS city. */
export function placeLabel(loc, lang) {
  if (loc && loc.city) return loc.city;
  // A GPS fix without a looked-up city name is still the user's spot, not the zone's city.
  if (loc && loc.source === 'gps') return lang === 'he' ? 'המיקום שלך' : 'Your location';
  const last = String((loc && loc.timeZone) || '').split('/').pop() || '';
  if (lang === 'he' && CITY_HE[last]) return CITY_HE[last];
  return last.replace(/_/g, ' ');
}

/** Local hour/minute of a Unix time in a time zone. */
export function localParts(unixSec, timeZone) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
    }).formatToParts(new Date(unixSec * 1000));
    const get = t => Number(parts.find(p => p.type === t).value);
    return { y: get('year'), mo: get('month'), d: get('day'), hour: get('hour') % 24, minute: get('minute') };
  } catch (e) {
    const dt = new Date(unixSec * 1000);
    return { y: dt.getFullYear(), mo: dt.getMonth() + 1, d: dt.getDate(), hour: dt.getHours(), minute: dt.getMinutes() };
  }
}

/** Turn Open-Meteo's column arrays into rows. Exported for tests. */
export function normalizeForecast(raw) {
  if (!raw || !raw.hourly || !raw.daily) return null;
  const h = raw.hourly;
  const hourly = (h.time || []).map((t, i) => ({
    time: t,
    temp: h.temperature_2m?.[i],
    feels: h.apparent_temperature?.[i],
    rain: h.precipitation_probability?.[i] ?? 0,
    code: h.weather_code?.[i],
    uv: h.uv_index?.[i] ?? 0,
    wind: h.wind_speed_10m?.[i] ?? 0,
    isDay: h.is_day?.[i] !== 0
  }));
  const d = raw.daily;
  const daily = (d.time || []).map((t, i) => ({
    time: t,
    code: d.weather_code?.[i],
    max: d.temperature_2m_max?.[i],
    min: d.temperature_2m_min?.[i],
    feelsMin: d.apparent_temperature_min?.[i],
    feelsMax: d.apparent_temperature_max?.[i],
    rain: d.precipitation_probability_max?.[i] ?? 0,
    uv: d.uv_index_max?.[i] ?? 0,
    wind: d.wind_speed_10m_max?.[i] ?? 0,
    sunrise: d.sunrise?.[i],
    sunset: d.sunset?.[i]
  }));
  const c = raw.current || {};
  return {
    current: {
      time: c.time,
      temp: c.temperature_2m,
      feels: c.apparent_temperature,
      code: c.weather_code,
      isDay: c.is_day !== 0,
      wind: c.wind_speed_10m ?? 0
    },
    hourly,
    daily,
    timeZone: raw.timezone || null
  };
}

