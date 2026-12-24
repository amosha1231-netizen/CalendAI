/**
 * "Tips for today" on the home screen. Rule-based, so it costs no AI points.
 *
 * Until 18:00 the weather tips are about the rest of today; from 18:00 they
 * are about tomorrow ("tomorrow it will rain, put an umbrella by the door").
 * Each tip: { id, emoji, text, priority, action? } where action is one of
 * 'alarm' | 'tasks' | 'forecast'. Higher priority shows first.
 */
import { parseTimeString, formatClock } from './timeFormat.js';
import { localParts, formatTemp, describeWeatherCode } from './weatherFormat.js';

const EVENING_HOUR = 18;
// Preset city ids that the app fills in by default; they are not a real
// "you have to go somewhere" address.
const PRESET_LOCATIONS = new Set(['jerusalem', 'newyork', 'london', 'losangeles', 'none', '']);

// Keep "10:00–13:00", "7°", "80%" in left-to-right order inside Hebrew text.
function isolateNumbers(text) {
  return String(text).replace(/\d[\d:°%.\u2013\s-]*[\d°%]|\d/g, m => `\u2066${m.trimEnd()}\u2069${m.endsWith(' ') ? ' ' : ''}`);
}

function minutesOf(time) {
  const t = parseTimeString(time);
  return t ? t.hour * 60 + t.minute : -1;
}

function clock(mins, lang) {
  return formatClock(Math.floor(mins / 60) % 24, mins % 60, lang);
}

function timedEvents(events) {
  const seen = new Set();
  return (events || [])
    .filter(e => e && !e.isSleep && minutesOf(e.startTime) >= 0)
    .map(e => {
      const start = minutesOf(e.startTime);
      let end = minutesOf(e.endTime);
      if (end <= start) end = start + 30;
      return { ev: e, start, end };
    })
    .filter(x => {
      const k = `${x.ev.title}|${x.start}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => a.start - b.start);
}

function isOnline(ev) {
  return [ev.meetLink, ev.hangoutLink, ev.conferenceLink, ev.location].some(v => typeof v === 'string' && /^https?:\/\//i.test(v));
}

/** An event you physically go to: has a written address/place and no video link. */
function goesOut(ev) {
  if (!ev || ev.isTask || isOnline(ev)) return false;
  const loc = String(ev.location || '').trim();
  return !!loc && !PRESET_LOCATIONS.has(loc.toLowerCase());
}

/** Hourly rows of one local day (offset 0 = today), between fromHour and toHour. */
function hoursOfDay(weather, now, timeZone, dayOffset, fromHour, toHour) {
  const ref = localParts(Math.floor(now.getTime() / 1000) + dayOffset * 86400, timeZone);
  return (weather.hourly || [])
    .map(h => ({ ...h, lp: localParts(h.time, timeZone) }))
    .filter(h => h.lp.y === ref.y && h.lp.mo === ref.mo && h.lp.d === ref.d && h.lp.hour >= fromHour && h.lp.hour <= toHour);
}

function weatherTips({ weather, now, timeZone, lang, todayTimed }) {
  const he = lang === 'he';
  const tips = [];
  if (!weather || !Array.isArray(weather.hourly) || weather.hourly.length === 0) return tips;
  const nowHour = localParts(Math.floor(now.getTime() / 1000), timeZone).hour;
  const evening = nowHour >= EVENING_HOUR;
  const dayOffset = evening ? 1 : 0;
  const hours = hoursOfDay(weather, now, timeZone, dayOffset, evening ? 7 : Math.max(nowHour, 6), 22);
  if (hours.length === 0) return tips;
  const when = evening ? (he ? 'מחר' : 'Tomorrow') : (he ? 'היום' : 'Today');
  const T = c => formatTemp(c, lang, timeZone);

  // Rain / storm / snow
  const wettest = hours.reduce((a, b) => (b.rain > a.rain ? b : a), hours[0]);
  const storm = hours.some(h => describeWeatherCode(h.code).kind === 'storm');
  const snow = hours.some(h => describeWeatherCode(h.code).kind === 'snow');
  const rainHours = hours.filter(h => h.rain >= 50);
  if (storm) {
    tips.push({
      id: 'storm', emoji: '⛈️', priority: 100, action: 'forecast',
      text: he
        ? `${when} צפויות סופות רעמים. מטריה ומעיל גשם, ועדיף להימנע משהייה בשטח פתוח.`
        : `${when}: thunderstorms expected. Take an umbrella and a rain jacket, and avoid open areas.`
    });
  } else if (snow) {
    tips.push({
      id: 'snow', emoji: '🌨️', priority: 95, action: 'forecast',
      text: he ? `${when} צפוי שלג. נעליים סגורות, כפפות, ולצאת מוקדם יותר.` : `${when}: snow expected. Warm boots, gloves, and leave earlier.`
    });
  } else if (wettest.rain >= 50) {
    const wetHours = rainHours.map(h => h.lp.hour);
    const from = clock(Math.min(...wetHours) * 60, lang);
    const to = clock((Math.max(...wetHours) + 1) * 60, lang);
    const span = wetHours.length > 1
      ? (he ? `בעיקר בין ${from} ל-${to}` : `mostly ${from}–${to}`)
      : (he ? `בסביבות ${from}` : `around ${from}`);
    tips.push({
      id: 'rain', emoji: '☔', priority: 90, action: 'forecast',
      text: evening
        ? (he
          ? `מחר צפוי גשם, ${span} (עד ${wettest.rain}%). כדאי להכין מטריה ליד הדלת ולהתלבש בהתאם.`
          : `Rain tomorrow, ${span} (up to ${wettest.rain}%). Put an umbrella by the door and dress for it.`)
        : (he
          ? `היום צפוי גשם, ${span} (עד ${wettest.rain}%). כדאי לקחת מטריה ולהתלבש בהתאם.`
          : `Rain today, ${span} (up to ${wettest.rain}%). Take an umbrella and dress for it.`)
    });
  } else if (wettest.rain >= 30) {
    tips.push({
      id: 'rain-maybe', emoji: '🌂', priority: 60, action: 'forecast',
      text: he ? `${when} ייתכן גשם, עד ${wettest.rain}%. מטריה מתקפלת בתיק לא תזיק.` : `${when}: chance of rain (${wettest.rain}%). A small umbrella in your bag won't hurt.`
    });
  }

  // Rain right when you need to go somewhere today → leave earlier
  if (!evening && rainHours.length > 0) {
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const wetSet = new Set(rainHours.map(h => h.lp.hour));
    const trip = todayTimed.find(x => x.start > nowMin && goesOut(x.ev) && (wetSet.has(Math.floor(x.start / 60)) || wetSet.has(Math.floor(x.start / 60) - 1)));
    if (trip) {
      tips.push({
        id: 'rain-leave-early', emoji: '🚗', priority: 92,
        text: he
          ? `יש לך "${trip.ev.title}" ב-${clock(trip.start, lang)} וצפוי גשם. כדאי לצאת 10–15 דקות מוקדם יותר.`
          : `You have "${trip.ev.title}" at ${clock(trip.start, lang)} and rain is expected. Leave 10–15 minutes earlier.`
      });
    }
  }

  // Clothing by "feels like"
  const feels = hours.map(h => (Number.isFinite(h.feels) ? h.feels : h.temp)).filter(Number.isFinite);
  const temps = hours.map(h => h.temp).filter(Number.isFinite);
  if (feels.length) {
    const lo = Math.min(...feels);
    const hi = Math.max(...feels);
    const tLo = Math.min(...temps);
    const tHi = Math.max(...temps);
    const range = he ? `בין ${T(tLo)} ל-${T(tHi)}` : `${T(tLo)}–${T(tHi)}`;
    if (lo <= 10) {
      tips.push({ id: 'cold', emoji: '🧥', priority: 80, text: he ? `${when} קר, ${range}. מעיל, שכבות, ואולי צעיף.` : `${when}: cold (${range}). Coat, layers, maybe a scarf.` });
    } else if (lo <= 16 && hi < 24) {
      tips.push({ id: 'cool', emoji: '🧶', priority: 70, text: he ? `${when} קריר, ${range}. כדאי סוודר או ז׳קט קל.` : `${when}: cool (${range}). Bring a sweater or a light jacket.` });
    } else if (hi - lo >= 10) {
      tips.push({ id: 'layers', emoji: '🧥', priority: 65, text: he ? `${when} בוקר קריר וצהריים חמים, ${range}. שכבות שאפשר להוריד.` : `${when}: cool morning, warm afternoon (${range}). Wear layers you can take off.` });
    }
    if (tHi >= 30) {
      tips.push({ id: 'hot', emoji: '👕', priority: 78, text: he ? `${when} חם, עד ${T(tHi)}. בגדים קלים ובהירים, ולהישאר בצל בצהריים.` : `${when}: hot (up to ${T(tHi)}). Light, bright clothes, and stay in the shade at noon.` });
    }
    if (tHi >= 28) {
      tips.push({
        id: 'water', emoji: '💧', priority: 75, action: 'tasks',
        text: he ? `${when} חם, חשוב לשתות הרבה מים. רוצה להצטרף לאתגר המים?` : `${when} is hot, so drink plenty of water. Want to join the water challenge?`
      });
    }
  }

  // UV
  const uvPeak = hours.reduce((a, b) => (b.uv > a.uv ? b : a), hours[0]);
  if (uvPeak.uv >= 6) {
    const strong = hours.filter(h => h.uv >= 6).map(h => h.lp.hour);
    const from = clock(Math.min(...strong) * 60, lang);
    const to = clock((Math.max(...strong) + 1) * 60, lang);
    tips.push({
      id: 'uv', emoji: '🧴', priority: 72,
      text: he ? `קרינת UV גבוהה (רמה ${Math.round(uvPeak.uv)}) בין ${from} ל-${to}. קרם הגנה, כובע ומשקפי שמש.` : `High UV (${Math.round(uvPeak.uv)}) between ${from} and ${to}. Sunscreen, a hat and sunglasses.`
    });
  }

  // Wind
  const windMax = Math.max(...hours.map(h => h.wind || 0));
  if (windMax >= 40) {
    tips.push({ id: 'wind', emoji: '💨', priority: 68, text: he ? `${when} רוחות חזקות, עד ${Math.round(windMax)} קמ״ש. כדאי להשאיר את המטריה הקטנה בבית ולקחת מעיל עם כובע.` : `${when}: strong wind (up to ${Math.round(windMax)} km/h). A hooded jacket beats an umbrella.` });
  }

  // Morning fog → drive carefully
  const fog = hours.some(h => h.lp.hour <= 10 && describeWeatherCode(h.code).kind === 'fog');
  if (fog) {
    tips.push({ id: 'fog', emoji: '🌫️', priority: 66, text: he ? `${when} ערפל בבוקר. נהיגה זהירה ואורות דלוקים.` : `${when}: morning fog. Drive carefully with your lights on.` });
  }

  // One coherent weather tip: when it rains/storms/snows, fold the clothing advice
  // into that tip instead of showing a second, seemingly contradicting one.
  const precip = tips.find(t => ['storm', 'snow', 'rain'].includes(t.id));
  const cloth = tips.find(t => ['cold', 'cool', 'layers'].includes(t.id));
  if (precip && cloth && temps.length) {
    const range = he ? `בין ${T(Math.min(...temps))} ל-${T(Math.max(...temps))}` : `${T(Math.min(...temps))}–${T(Math.max(...temps))}`;
    const dress = cloth.id === 'cold' ? (he ? 'לבוש חם' : 'dress warmly')
      : cloth.id === 'cool' ? (he ? 'סוודר מתחת למעיל' : 'a sweater under your coat')
      : (he ? 'שכבות' : 'layers');
    precip.text += he ? ` הטמפרטורה ${range}, אז ${dress}.` : ` Temperature ${range}, so ${dress}.`;
    tips.splice(tips.indexOf(cloth), 1);
  }

  // Nice day → go outside
  const nice = !tips.some(t => ['storm', 'snow', 'rain', 'rain-maybe', 'cold', 'hot'].includes(t.id))
    && temps.length && Math.max(...temps) >= 18 && Math.max(...temps) <= 28;
  if (nice) {
    tips.push({ id: 'nice', emoji: '🌤️', priority: 40, text: he ? `${when} מזג אוויר נעים. זמן טוב להליכה קצרה בחוץ.` : `${when}: pleasant weather. A good day for a short walk outside.` });
  }
  return tips;
}

function scheduleTips({ now, lang, todayTimed, tomorrowTimed, weatherNice }) {
  const he = lang === 'he';
  const tips = [];
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const evening = now.getHours() >= EVENING_HOUR;

  // Tomorrow starts early → alarm
  if (evening && tomorrowTimed.length) {
    const first = tomorrowTimed[0];
    if (first.start < 9 * 60) {
      tips.push({
        id: 'alarm', emoji: '⏰', priority: 88, action: 'alarm',
        text: he
          ? `מחר מתחילים מוקדם: "${first.ev.title}" ב-${clock(first.start, lang)}. לכוון שעון מעורר?`
          : `Early start tomorrow: "${first.ev.title}" at ${clock(first.start, lang)}. Set an alarm?`
      });
    }
  }

  if (!evening) {
    const left = todayTimed.filter(x => x.end > nowMin);
    // Busy day
    if (todayTimed.length >= 5) {
      tips.push({ id: 'busy', emoji: '📋', priority: 55, text: he ? `יום עמוס: ${todayTimed.length} אירועים. כדאי לשריין זמן לאוכל ולהפסקה.` : `Busy day: ${todayTimed.length} events. Save time for a meal and a break.` });
    }
    // Free window between events, from now until 20:00
    if (left.length >= 1) {
      let cursor = Math.max(nowMin, 8 * 60);
      let best = null;
      for (const x of left) {
        if (x.start - cursor >= 90 && (!best || x.start - cursor > best.to - best.from)) best = { from: cursor, to: x.start };
        cursor = Math.max(cursor, x.end);
      }
      if (best && best.from < 20 * 60) {
        const range = `${clock(best.from, lang)}–${clock(Math.min(best.to, 20 * 60), lang)}`;
        tips.push({
          id: 'free-window', emoji: '🧘', priority: 50,
          text: weatherNice
            ? (he ? `יש לך חלון פנוי ${range}. אפשר לצאת להליכה או לקבוע משהו.` : `You're free ${range}. Go for a walk or book something in.`)
            : (he ? `יש לך חלון פנוי ${range}. זמן טוב להפסקה או למשימה שחיכתה.` : `You're free ${range}. A good time for a break or a waiting task.`)
        });
      }
    }
  }
  return tips;
}

function taskTips({ now, lang, taskItems, statuses, hot }) {
  const he = lang === 'he';
  const tips = [];
  const open = (taskItems || []).filter(i => !statuses || !statuses[i.key]);
  const water = open.find(i => /מים|water/i.test(i.title || ''));
  if (water && hot) {
    tips.push({ id: 'water-challenge', emoji: '💧', priority: 76, action: 'tasks', text: he ? `חם היום, זה הזמן להתקדם ב"${water.title}".` : `It's hot today, a good moment for "${water.title}".` });
  }
  const challenge = open.find(i => i.source === 'challenge' && i !== water);
  if (challenge && challenge.task && challenge.task.streak >= 2) {
    tips.push({ id: 'streak', emoji: '🔥', priority: 58, action: 'tasks', text: he ? `רצף של ${challenge.task.streak} ימים ב"${challenge.title}". לא לשבור אותו היום!` : `${challenge.task.streak}-day streak on "${challenge.title}". Keep it going today!` });
  }
  if (now.getHours() >= 17 && open.length > 0) {
    const names = open.slice(0, 2).map(i => i.title).join(he ? ', ' : ', ');
    tips.push({
      id: 'tasks-left', emoji: '✅', priority: 57, action: 'tasks',
      text: open.length === 1
        ? (he ? `נשארה משימה אחת להיום: ${names}.` : `One task left today: ${names}.`)
        : (he ? `נשארו ${open.length} משימות להיום: ${names}${open.length > 2 ? '...' : ''}.` : `${open.length} tasks left today: ${names}${open.length > 2 ? '...' : ''}.`)
    });
  }
  return tips;
}

/**
 * All tips for now, best first.
 * @param {object} p
 * @param {object|null} p.weather       normalized forecast (weather.js)
 * @param {Date}   p.now
 * @param {string} p.timeZone
 * @param {string} p.lang                'he' | 'en'
 * @param {Array}  p.todayEvents
 * @param {Array}  p.tomorrowEvents
 * @param {Array}  p.taskItems           buildTodayItems() output
 * @param {object} p.statuses            today's marks by item key
 * @param {string|null} p.candleLighting "HH:MM" on Friday, else null
 * @param {Set|Array} p.dismissed        tip ids hidden today
 */
export function buildDailyTips({ weather = null, now = new Date(), timeZone, lang = 'he', todayEvents = [], tomorrowEvents = [], taskItems = [], statuses = {}, candleLighting = null, dismissed = [] }) {
  const he = lang === 'he';
  const todayTimed = timedEvents(todayEvents);
  const tomorrowTimed = timedEvents(tomorrowEvents);
  const wTips = weatherTips({ weather, now, timeZone, lang, todayTimed });
  const hot = wTips.some(t => t.id === 'hot' || t.id === 'water');
  const weatherNice = wTips.some(t => t.id === 'nice');
  const tips = [
    ...wTips,
    ...scheduleTips({ now, lang, todayTimed, tomorrowTimed, weatherNice }),
    ...taskTips({ now, lang, taskItems, statuses, hot })
  ];
  if (tips.some(t => t.id === 'water-challenge')) {
    const i = tips.findIndex(t => t.id === 'water');
    if (i >= 0) tips.splice(i, 1);
  }
  if (candleLighting && now.getDay() === 5 && now.getHours() < 18) {
    tips.push({ id: 'shabbat', emoji: '🕯️', priority: 85, text: he ? `הדלקת נרות היום ב-${candleLighting}. שבת שלום!` : `Candle lighting today at ${candleLighting}. Shabbat shalom!` });
  }
  const hidden = new Set(dismissed || []);
  return tips
    .filter(t => !hidden.has(t.id))
    .map(t => (he ? { ...t, text: isolateNumbers(t.text) } : t))
    .sort((a, b) => b.priority - a.priority);
}
