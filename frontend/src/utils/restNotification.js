/**
 * One local notification when a workout rest ends, so the phone buzzes or
 * rings even if the screen locked mid-rest. Native apps only; on the web every
 * function is a no-op (browsers freeze scripts on a locked screen).
 * Started by the user's own tap, so it never fires on Shabbat or holidays:
 * the app is closed then.
 */
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

const NOTIF_ID = 721001;
const CHANNEL_ID = 'calendai-rest';

function isNative() {
  try { return Capacitor.isNativePlatform(); } catch (e) { return false; }
}

let channelReady = null;
function ensureChannel(name) {
  try {
    if (Capacitor.getPlatform() !== 'android') return Promise.resolve();
    if (!channelReady) {
      channelReady = LocalNotifications.createChannel({
        id: CHANNEL_ID, name: name || 'Rest timer', description: 'Workout rest is over',
        importance: 5, visibility: 1, vibration: true
      }).catch(() => {});
    }
    return channelReady;
  } catch (e) { return Promise.resolve(); }
}

export async function scheduleRestEnd(endAtMs, text = {}) {
  if (!isNative()) return;
  try {
    let perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') perm = await LocalNotifications.requestPermissions();
    if (perm.display !== 'granted') return;
    await ensureChannel(text.channelName);
    await LocalNotifications.cancel({ notifications: [{ id: NOTIF_ID }] });
    await LocalNotifications.schedule({
      notifications: [{
        id: NOTIF_ID,
        title: text.title || '⏱️ CalendAI',
        body: text.body || '',
        schedule: { at: new Date(endAtMs), allowWhileIdle: true },
        channelId: Capacitor.getPlatform() === 'android' ? CHANNEL_ID : undefined,
        smallIcon: 'ic_stat_alarm',
        autoCancel: true
      }]
    });
  } catch (e) {}
}

export async function cancelRestEnd() {
  if (!isNative()) return;
  try { await LocalNotifications.cancel({ notifications: [{ id: NOTIF_ID }] }); } catch (e) {}
}
