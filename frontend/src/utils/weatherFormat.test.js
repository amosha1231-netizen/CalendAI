// Run: node --test src/utils/weatherFormat.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { describeWeatherCode, skyTheme, forecastSummary, hoursForDay } from './weatherFormat.js';

test('icons follow day and night', () => {
  assert.equal(describeWeatherCode(0, { isDay: true }).icon, 'sun');
  assert.equal(describeWeatherCode(1, { isDay: false }).icon, 'moon');
  assert.equal(describeWeatherCode(2, { isDay: false }).icon, 'moonCloud');
  assert.equal(describeWeatherCode(65).icon, 'heavyRain');
  assert.equal(describeWeatherCode(999, { isDay: false }).icon, 'moon');
});

test('sky theme by time and weather', () => {
  assert.equal(skyTheme({ code: 0, isDay: true }), 'day');
  assert.equal(skyTheme({ code: 3, isDay: false }), 'nightCloudy');
  assert.equal(skyTheme({ code: 61, isDay: false }), 'rainNight');
  assert.equal(skyTheme({ code: 95, isDay: true }), 'storm');
  assert.equal(skyTheme({ code: 0, isDay: true, nowSec: 1000, sunset: 1600 }), 'dusk');
  assert.equal(skyTheme({ code: 0, isDay: true, nowSec: 1000, sunset: 9000 }), 'day');
});

test('summary mentions the first likely rain hour', () => {
  const hours = [0, 1, 2, 3].map(i => ({ time: i * 3600, code: i === 2 ? 61 : 0, rain: i === 2 ? 70 : 0 }));
  const s = forecastSummary({ hours, lang: 'he', clock: t => `0${t / 3600}:00` });
  assert.equal(s, 'גשם אפשרי בסביבות 02:00.');
});

test('summary when raining now says when it eases', () => {
  const hours = [0, 1, 2].map(i => ({ time: i * 3600, code: i < 2 ? 61 : 3, rain: i < 2 ? 80 : 10 }));
  assert.equal(forecastSummary({ hours, lang: 'en', clock: t => `0${t / 3600}:00` }), 'Rain should ease around 02:00.');
});

test('dry summary looks at tomorrow', () => {
  const hours = [{ time: 0, code: 0, rain: 0 }];
  const s = forecastSummary({ hours, daily: [{}, { code: 0, max: 19.4 }], lang: 'he' });
  assert.equal(s, 'השעות הקרובות יבשות. מחר בהיר, עד 19°.');
});

test('hoursForDay keeps only the hours of that day', () => {
  const day = Date.UTC(2026, 11, 17) / 1000; // 17 Dec, midnight UTC
  const hourly = [-1, 0, 5, 23, 24].map(h => ({ time: day + h * 3600 }));
  assert.deepEqual(hoursForDay(hourly, day, 'UTC').map(h => (h.time - day) / 3600), [0, 5, 23]);
});

