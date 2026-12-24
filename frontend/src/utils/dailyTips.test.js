// Run: TZ=Asia/Jerusalem node --test src/utils/dailyTips.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDailyTips } from './dailyTips.js';
import { normalizeForecast } from './weatherFormat.js';

const TZ = 'Asia/Jerusalem';
// 2026-11-29 00:00 in Jerusalem (UTC+2)
const DAY0 = Date.UTC(2026, 10, 28, 22, 0) / 1000;

function forecast(hourFn) {
  const time = [], t = [], feels = [], rain = [], code = [], uv = [], wind = [], isDay = [];
  for (let i = 0; i < 72; i++) {
    const h = hourFn(i % 24, Math.floor(i / 24));
    time.push(DAY0 + i * 3600); t.push(h.temp); feels.push(h.feels ?? h.temp);
    rain.push(h.rain ?? 0); code.push(h.code ?? 0); uv.push(h.uv ?? 0); wind.push(h.wind ?? 5);
    isDay.push(i % 24 >= 6 && i % 24 < 17 ? 1 : 0);
  }
  return normalizeForecast({
    timezone: TZ,
    current: { time: DAY0, temperature_2m: 15, apparent_temperature: 14, weather_code: 0, is_day: 1 },
    hourly: { time, temperature_2m: t, apparent_temperature: feels, precipitation_probability: rain, weather_code: code, uv_index: uv, wind_speed_10m: wind, is_day: isDay },
    daily: { time: [DAY0, DAY0 + 86400, DAY0 + 172800], weather_code: [0, 0, 0], temperature_2m_max: [20, 20, 20], temperature_2m_min: [10, 10, 10] }
  });
}
const at = (h, m = 0, dayOffset = 0) => new Date((DAY0 + dayOffset * 86400 + h * 3600 + m * 60) * 1000);
const ids = tips => tips.map(t => t.id);

test('rainy day → umbrella tip with the time', () => {
  const w = forecast(h => ({ temp: 14, rain: h === 14 ? 80 : 10, code: h === 14 ? 63 : 3 }));
  const tips = buildDailyTips({ weather: w, now: at(7), timeZone: TZ, lang: 'he' });
  const rain = tips.find(t => t.id === 'rain');
  assert.ok(rain);
  assert.match(rain.text, /מטריה/);
  assert.match(rain.text, /14:00/);
  assert.equal(tips[0].id, 'rain');
});

test('rain before an event with a place → leave earlier; online meetings do not count', () => {
  const w = forecast(h => ({ temp: 14, rain: h >= 15 && h <= 17 ? 70 : 0, code: h >= 15 && h <= 17 ? 61 : 2 }));
  const events = [
    { title: 'Zoom', startTime: '15:00', endTime: '16:00', location: 'https://zoom.us/j/1' },
    { title: 'רופא', startTime: '16:30', endTime: '17:00', location: 'קופת חולים, הרצל 5' }
  ];
  const tips = buildDailyTips({ weather: w, now: at(9), timeZone: TZ, lang: 'he', todayEvents: events });
  const leave = tips.find(t => t.id === 'rain-leave-early');
  assert.ok(leave);
  assert.match(leave.text, /רופא/);
});

test('hot sunny day → light clothes, water, sunscreen', () => {
  const w = forecast(h => ({ temp: h >= 11 && h <= 16 ? 33 : 24, uv: h >= 10 && h <= 14 ? 9 : 1 }));
  const got = ids(buildDailyTips({ weather: w, now: at(8), timeZone: TZ, lang: 'en' }));
  for (const id of ['hot', 'water', 'uv']) assert.ok(got.includes(id), `${id} in ${got}`);
  assert.ok(!got.includes('rain'));
});

test('cold → coat; a water task makes the challenge nudge replace the generic water tip', () => {
  const cold = ids(buildDailyTips({ weather: forecast(() => ({ temp: 6 })), now: at(7), timeZone: TZ, lang: 'he' }));
  assert.ok(cold.includes('cold'));
  const hot = forecast(() => ({ temp: 31 }));
  const taskItems = [{ key: 'g1', title: 'לשתות 3 ליטר מים', source: 'challenge', task: { streak: 0 } }];
  const got = ids(buildDailyTips({ weather: hot, now: at(9), timeZone: TZ, lang: 'he', taskItems }));
  assert.ok(got.includes('water-challenge'));
  assert.ok(!got.includes('water'));
});

test('in the evening the tips talk about tomorrow, and an early first event suggests an alarm', () => {
  const w = forecast((h, d) => ({ temp: 15, rain: d === 1 && h === 8 ? 90 : 0, code: d === 1 && h === 8 ? 63 : 1 }));
  const tips = buildDailyTips({
    weather: w, now: at(20), timeZone: TZ, lang: 'he',
    tomorrowEvents: [{ title: 'טיסה', startTime: '06:30 AM', endTime: '08:00 AM' }]
  });
  const rain = tips.find(t => t.id === 'rain');
  assert.ok(rain && /מחר/.test(rain.text));
  const alarm = tips.find(t => t.id === 'alarm');
  assert.ok(alarm && alarm.action === 'alarm' && /06:30/.test(alarm.text));
});

test('free window between events and dismissed tips', () => {
  const events = [
    { title: 'A', startTime: '09:00', endTime: '10:00' },
    { title: 'B', startTime: '13:00', endTime: '14:00' }
  ];
  const tips = buildDailyTips({ weather: null, now: at(8, 30), timeZone: TZ, lang: 'he', todayEvents: events });
  const free = tips.find(t => t.id === 'free-window');
  assert.ok(free && /10:00–13:00/.test(free.text));
  assert.equal(buildDailyTips({ weather: null, now: at(8, 30), timeZone: TZ, lang: 'he', todayEvents: events, dismissed: ['free-window'] }).length, 0);
});

test('no weather and an empty day → no tips (card hidden)', () => {
  assert.deepEqual(buildDailyTips({ weather: null, now: at(10), timeZone: TZ, lang: 'he' }), []);
});

import { placeLabel } from './weatherFormat.js';

test('placeLabel: a GPS fix never shows the time zone city', () => {
  assert.equal(placeLabel({ timeZone: 'Asia/Jerusalem', source: 'gps', city: 'נתניה' }, 'he'), 'נתניה');
  assert.equal(placeLabel({ timeZone: 'Asia/Jerusalem', source: 'gps' }, 'he'), 'המיקום שלך');
  assert.equal(placeLabel({ timeZone: 'Asia/Jerusalem', source: 'timezone' }, 'he'), 'ירושלים');
});

test('storm + cool day → one merged weather tip, no separate clothing tip', () => {
  const w = forecast(h => ({ temp: 15, code: h === 14 ? 95 : 3 }));
  const tips = buildDailyTips({ weather: w, now: at(7), timeZone: TZ, lang: 'he' });
  assert.ok(tips.find(t => t.id === 'storm'));
  assert.ok(!ids(tips).includes('cool'));
  assert.match(tips.find(t => t.id === 'storm').text, /סוודר/);
});
