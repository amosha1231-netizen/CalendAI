/**
 * Pure weather helpers (no storage, no network), shared by weather.js and
 * dailyTips.js so they can be tested with node --test.
 */

// ── Weather codes (WMO) ─────────────────────────────────────────────────────

const CODE_INFO = [
  // [codes, day emoji, night emoji, he, en, kind, day icon, night icon]
  // Icons are CalendAI's own drawings (components/WeatherIcon.jsx).
  [[0], '☀️', '🌙', 'בהיר', 'Clear', 'clear', 'sun', 'moon'],
  [[1], '🌤️', '🌙', 'בהיר ברובו', 'Mostly clear', 'clear', 'sun', 'moon'],
  [[2], '⛅', '☁️', 'מעונן חלקית', 'Partly cloudy', 'cloudy', 'sunCloud', 'moonCloud'],
  [[3], '☁️', '☁️', 'מעונן', 'Cloudy', 'cloudy', 'cloud', 'cloud'],
  [[45, 48], '🌫️', '🌫️', 'ערפל', 'Fog', 'fog', 'fog', 'fog'],
  [[51, 53, 55, 56, 57], '🌦️', '🌧️', 'טפטוף', 'Drizzle', 'rain', 'drizzle', 'drizzle'],
  [[61, 63, 66, 80, 81], '🌧️', '🌧️', 'גשם', 'Rain', 'rain', 'rain', 'rain'],
  [[65, 67, 82], '🌧️', '🌧️', 'גשם כבד', 'Heavy rain', 'rain', 'heavyRain', 'heavyRain'],
  [[71, 73, 75, 77, 85, 86], '🌨️', '🌨️', 'שלג', 'Snow', 'snow', 'snow', 'snow'],
  [[95, 96, 99], '⛈️', '⛈️', 'סופת רעמים', 'Thunderstorm', 'storm', 'storm', 'storm']
];

export function describeWeatherCode(code, { isDay = true, lang = 'he' } = {}) {
  const row = CODE_INFO.find(r => r[0].includes(Number(code)));
  if (!row) return { emoji: '🌡️', label: lang === 'he' ? 'מזג אוויר' : 'Weather', kind: 'unknown', icon: isDay ? 'sun' : 'moon' };
  return { emoji: isDay ? row[1] : row[2], label: lang === 'he' ? row[3] : row[4], kind: row[5], icon: isDay ? row[6] : row[7] };
}

/**
 * Which sky to paint behind the forecast: time of day + what the sky is doing.
 * Returns one of: day, dayCloudy, night, nightCloudy, rain, rainNight, storm, fog, snow,
 * and dawn/dusk within ~40 minutes of sunrise/sunset.
 */
export function skyTheme({ code, isDay = true, nowSec, sunrise, sunset } = {}) {
  const kind = describeWeatherCode(code).kind;
  if (kind === 'storm') return 'storm';
  if (kind === 'rain') return isDay ? 'rain' : 'rainNight';
  if (kind === 'snow') return 'snow';
  if (kind === 'fog') return 'fog';
  const near = (t) => Number.isFinite(t) && Number.isFinite(nowSec) && Math.abs(nowSec - t) < 40 * 60;
  if (near(sunrise)) return 'dawn';
  if (near(sunset)) return 'dusk';
  const cloudy = Number(code) === 3 || Number(code) === 2;
  if (isDay) return cloudy ? 'dayCloudy' : 'day';
  return cloudy ? 'nightCloudy' : 'night';
}

/**
 * One short line above the hourly row, like "Rain likely around 02:00."
 * hours: normalized hourly rows from now on. clock(unixSec) -> "02:00".
 */
export function forecastSummary({ hours = [], daily = [], lang = 'he', clock = () => '', temp = t => `${Math.round(t)}°` } = {}) {
  const he = lang === 'he';
  const next = hours.slice(0, 12);
  const storm = next.find(h => describeWeatherCode(h.code).kind === 'storm');
  if (storm) return he ? `סופת רעמים צפויה בסביבות ${clock(storm.time)}.` : `Thunderstorms expected around ${clock(storm.time)}.`;
  const wetNow = next[0] && ['rain', 'snow'].includes(describeWeatherCode(next[0].code).kind);
  if (wetNow) {
    const dry = next.find(h => !['rain', 'snow', 'storm'].includes(describeWeatherCode(h.code).kind) && h.rain < 30);
    return dry
      ? (he ? `הגשם צפוי להיחלש בסביבות ${clock(dry.time)}.` : `Rain should ease around ${clock(dry.time)}.`)
      : (he ? 'גשם בשעות הקרובות, כדאי מטרייה.' : 'Rain for the next few hours. Take an umbrella.');
  }
  const rain = next.find(h => h.rain >= 40 || ['rain', 'snow'].includes(describeWeatherCode(h.code).kind));
  if (rain) return he ? `גשם אפשרי בסביבות ${clock(rain.time)}.` : `Rain possible around ${clock(rain.time)}.`;
  const tomorrow = daily[1];
  if (tomorrow && Number.isFinite(tomorrow.max)) {
    const t = describeWeatherCode(tomorrow.code, { lang });
    return he ? `השעות הקרובות יבשות. מחר ${t.label}, עד ${temp(tomorrow.max)}.` : `Dry for the next hours. Tomorrow ${t.label.toLowerCase()}, up to ${temp(tomorrow.max)}.`;
  }
  return '';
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

/** The hours that belong to one forecast day (dayUnix is that day's local midnight). */
export function hoursForDay(hourly = [], dayUnix, timeZone) {
  const want = localParts(dayUnix + 12 * 3600, timeZone);
  return hourly.filter(h => {
    const p = localParts(h.time, timeZone);
    return p.y === want.y && p.mo === want.mo && p.d === want.d;
  });
}

