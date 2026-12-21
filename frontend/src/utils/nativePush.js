/**
 * Real push for the native iPhone app (APNs, through @capacitor/push-notifications).
 *
 * Local notifications (nativeReminders.js) only know about reminders the phone
 * has synced, i.e. after the app was opened. With push the server pings the
 * phone itself, so a reminder made on the website, through Siri or by a booking
 * arrives with the app closed.
 *
 * The phone registers its device token with the server. While registration
 * works (the server answers 200), the app stops scheduling its own copy of each
 * reminder so nothing rings twice; if the server has no Apple key yet (503) or
 * the user declines notifications, the local pings stay as they were.
 *
 * Only on iOS; everything is lazy and wrapped in try/catch, a no-op elsewhere.
 */
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import api from '../api/axios';

let listenersInstalled = false;
let currentToken = null;
let registered = false;
const watchers = new Set();

function isIos() {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios';
  } catch (e) {
    return false;
  }
}

function setRegistered(value) {
  if (registered === value) return;
  registered = value;
  watchers.forEach(fn => { try { fn(value); } catch (e) {} });
}

/** True while this phone is registered for server push (local pings are then not needed). */
export function isNativePushRegistered() {
  return registered;
}

/** Call `fn(isRegistered)` when that changes. Returns a cleanup function. */
export function onNativePushChange(fn) {
  watchers.add(fn);
  return () => watchers.delete(fn);
}

async function sendToken(token) {
  try {
    await api.post('/api/reminders/push/native-register', { token });
    setRegistered(true);
  } catch (e) {
    // 503: the server has no Apple key yet; 401: signed out. Keep local pings.
    setRegistered(false);
  }
}

function installListeners() {
  if (listenersInstalled) return;
  listenersInstalled = true;
  try {
    PushNotifications.addListener('registration', (result) => {
      currentToken = result && result.value;
      if (currentToken) sendToken(currentToken);
    }).catch(() => {});
    PushNotifications.addListener('registrationError', () => setRegistered(false)).catch(() => {});
    // Tapped: open the address the server put in the push (it confirms the reminder, stopping its repeats).
    PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
      try {
        const data = action && action.notification && action.notification.data;
        const url = data && typeof data.url === 'string' ? data.url : '';
        if (url.startsWith('/')) window.location.href = url;
      } catch (e) {}
    }).catch(() => {});
  } catch (e) {}
}

/**
 * Ask for permission (the first time) and register this phone with the server.
 * Call when the user is signed in; safe to call on every app start.
 */
export async function registerNativePush() {
  if (!isIos()) return false;
  try {
    installListeners();
    let { receive } = await PushNotifications.checkPermissions();
    if (receive === 'prompt' || receive === 'prompt-with-rationale') {
      ({ receive } = await PushNotifications.requestPermissions());
    }
    if (receive !== 'granted') { setRegistered(false); return false; }
    await PushNotifications.register();
    return true;
  } catch (e) {
    console.warn('[Push] Could not register:', e);
    setRegistered(false);
    return false;
  }
}

/** On sign-out: tell the server to stop pinging this phone for the account. */
export async function unregisterNativePush() {
  if (!isIos() || !currentToken) { setRegistered(false); return; }
  try {
    await api.post('/api/reminders/push/native-unregister', { token: currentToken });
  } catch (e) {}
  setRegistered(false);
}
