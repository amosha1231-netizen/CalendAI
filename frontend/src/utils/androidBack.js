/**
 * Android hardware Back button (native app only).
 *
 * The app keeps its screens in React state, not in browser history, so without
 * this Back leaves the app from any screen. The caller closes whatever is open;
 * only when there is nothing left to close do we ask before leaving.
 */
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

/** closeTopScreen() returns true when it closed something. Returns a cleanup function. */
export function installAndroidBack(closeTopScreen, confirmMessage) {
  try {
    if (Capacitor.getPlatform() !== 'android') return () => {};
    const handle = CapApp.addListener('backButton', () => {
      try {
        if (closeTopScreen()) return;
        if (window.confirm(confirmMessage())) CapApp.exitApp();
      } catch (e) {
        console.warn('[Native] Back button failed:', e);
      }
    });
    return () => { Promise.resolve(handle).then((h) => h && h.remove()).catch(() => {}); };
  } catch (e) {
    console.warn('[Native] Back button listener failed:', e);
    return () => {};
  }
}
