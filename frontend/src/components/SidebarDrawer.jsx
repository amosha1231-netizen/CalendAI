import React, { useState, useEffect, useCallback } from 'react';
import { X, BarChart3, Zap, Settings, Download, Moon, Sun, Target, Trophy, Activity, Share2, MapPin, Loader2, ExternalLink, CheckCircle, Mic, Globe, User, LogOut, LogIn, Crown, Briefcase, Compass } from 'lucide-react';
import safeStorage from '../utils/safeStorage';
import { getAskBeforeSave, setAskBeforeSave } from '../utils/askBeforeSave';
import { getDeviceTimeZone, setDetectedLocation, presetLocationForTimeZone } from '../utils/userLocation';
import { getFloatingChatPref, setFloatingChatPref, FLOATING_CHAT_EVENT, isDesktopBrowser } from '../utils/floatingChat';
import { getDailyTipsPrefs, setDailyTipsPrefs } from '../utils/weather';
import SiriSetupModal from './SiriSetupModal';
import OutlookCalendarCard from './OutlookCalendarCard';
import DownloadAppButtons from './DownloadAppButtons';
import { openCheckout, readCheckoutResponse, notifyCreditsPurchased } from '../utils/lemonCheckout';
import { isNativeApp } from '../utils/nativeApp';
import { isIapAvailable, manageSubscriptionUrl } from '../utils/inAppPurchase';

const CATEGORY_KEYWORDS = {
  sport: ['אימון', 'ריצה', 'שחייה', 'הליכה', 'ספורט', 'חדר כושר', 'יוגה', 'פילאטיס', 'רכיבה', 'טיפוס', 'workout', 'run', 'swim', 'walk', 'sport', 'gym', 'yoga', 'pilates', 'bike', 'climb'],
  work: ['עבודה', 'פגישה', 'ישיבה', 'כנס', 'משרד', 'לקוח', 'פרויקט', 'work', 'meeting', 'session', 'conference', 'office', 'client', 'project'],
  sleep: ['שינה', 'sleep', 'לילה', 'night'],
  leisure: ['פנאי', 'משפחה', 'חברים', 'אוכל', 'בישול', 'קניות', 'סידורים', 'טלוויזיה', 'סרט', 'מנוחה', 'leisure', 'family', 'friends', 'food', 'cook', 'shop', 'errands', 'tv', 'movie', 'rest']
};

const LANGUAGE_NAMES = {
  he: 'עברית',
  en: 'English'
};

function categorizeEvent(title) {
  const lower = (title || '').toLowerCase();
  for (const [cat, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    for (const kw of keywords) {
      if (lower.includes(kw.toLowerCase())) return cat;
    }
  }
  return 'leisure'; // default to leisure
}

function computeAnalytics(schedule) {
  const categories = { sport: 0, work: 0, sleep: 0, leisure: 0 };
  let totalMinutes = 0;
  let completedCount = 0;
  let overdueCount = 0;
  let totalEvents = 0;

  const now = new Date();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  for (const dayKey of Object.keys(schedule)) {
    if (dayKey === 'Today') continue;
    const events = schedule[dayKey] || [];
    for (const ev of events) {
      totalEvents++;
      const cat = categorizeEvent(ev.title);
      const match = ev.startTime?.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
      if (match) {
        let h = parseInt(match[1], 10);
        const m = parseInt(match[2], 10);
        if (match[3].toUpperCase() === 'PM' && h !== 12) h += 12;
        if (match[3].toUpperCase() === 'AM' && h === 12) h = 0;
        const eventMinutes = h * 60 + m;

        const endMatch = ev.endTime?.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
        if (endMatch) {
          let eh = parseInt(endMatch[1], 10);
          const em = parseInt(endMatch[2], 10);
          if (endMatch[3].toUpperCase() === 'PM' && eh !== 12) eh += 12;
          if (endMatch[3].toUpperCase() === 'AM' && eh === 12) eh = 0;
          const duration = (eh * 60 + em) - eventMinutes;
          if (duration > 0) categories[cat] += duration;
        }
      }

      // Simple goal metric: events that start before now are "completed" if they have a start time
      // Events that start after now are still pending
      if (dayKey === 'Today' || dayKey === 'Today') {
        if (match) {
          let h = parseInt(match[1], 10);
          const m = parseInt(match[2], 10);
          if (match[3].toUpperCase() === 'PM' && h !== 12) h += 12;
          if (match[3].toUpperCase() === 'AM' && h === 12) h = 0;
          const eventMinutes = h * 60 + m;
          if (eventMinutes < currentMinutes) completedCount++;
          else overdueCount++;
        }
      }
    }
  }

  totalMinutes = Object.values(categories).reduce((a, b) => a + b, 0) || 1;

  const analytics = {};
  for (const [cat, minutes] of Object.entries(categories)) {
    analytics[cat] = {
      minutes: Math.round(minutes),
      hours: (minutes / 60).toFixed(1),
      percent: ((minutes / totalMinutes) * 100).toFixed(1)
    };
  }

  return {
    categories: analytics,
    totalMinutes,
    completedCount,
    overdueCount,
    totalEvents,
    completionRate: totalEvents > 0 ? Math.round((completedCount / totalEvents) * 100) : 0
  };
}

// Detect iOS Safari
function isIosSafari() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || navigator.vendor || window.opera;
  const isIos = /iPhone|iPad|iPod/.test(ua);
  const isSafari = /Safari/.test(ua) && !/Chrome|CriOS|FxiOS|OPiOS|mercury/.test(ua);
  return isIos && isSafari;
}

// Detect iOS non-Safari browser (Chrome/Firefox on iPhone)
function isIosNonSafari() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || navigator.vendor || window.opera;
  const isIos = /iPhone|iPad|iPod/.test(ua);
  const isNotSafari = !(/Safari/.test(ua) && !/Chrome|CriOS|FxiOS|OPiOS|mercury/.test(ua));
  return isIos && isNotSafari;
}

// Check if already in standalone mode (PWA installed)
function isStandalone() {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

// Detect a non-mobile device (desktop/laptop browser), so we don't show
// iPhone-specific "tap the share icon" instructions to desktop users.
function isDesktopDevice() {
  if (typeof navigator === 'undefined') return false;
  try {
    const ua = navigator.userAgent || navigator.vendor || window.opera;
    return !/iPhone|iPad|iPod|Android/i.test(ua);
  } catch (e) {
    return false;
  }
}

export default function SidebarDrawer({ isOpen, onClose, schedule, lang, onLangChange, t, user, isPro, onUpgradeToPro, onOpenNativePaywall, onOpenPlans, onOpenBusiness, onOpenGuide, onLogout, onLogin, onOpenShareModal, selectedLocation, onLocationChange, selectedTimezone, onTimezoneChange, timezoneOptions, initialTab = 'settings', title, side = 'right' }) {
  const [activeTab, setActiveTab] = useState(initialTab);
  const [settingsData, setSettingsData] = useState({
    lang: lang,
    defaultStart: '06:00',
    defaultEnd: '23:00'
  });
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [tipsPrefs, setTipsPrefs] = useState(() => getDailyTipsPrefs());
  const [askBeforeSave, setAskBefore] = useState(() => getAskBeforeSave());

  const [floatingChat, setFloatingChat] = useState(() => getFloatingChatPref());
  useEffect(() => {
    const onPref = (e) => setFloatingChat(!!e.detail);
    window.addEventListener(FLOATING_CHAT_EVENT, onPref);
    return () => window.removeEventListener(FLOATING_CHAT_EVENT, onPref);
  }, []);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [detectLoading, setDetectLoading] = useState(false);
  const [detectError, setDetectError] = useState("");
  const [detectedCity, setDetectedCity] = useState("");
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [showDesktopGuide, setShowDesktopGuide] = useState(false);
  const [showIosNonSafariMsg, setShowIosNonSafariMsg] = useState(false);
  const [upgradeLoading, setUpgradeLoading] = useState(false);
  const [upgradeError, setUpgradeError] = useState("");
  const [showSiriModal, setShowSiriModal] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  // In-app account deletion (App Store 5.1.1(v), Google Play policy): two steps, then sign out.
  const [deleteStep, setDeleteStep] = useState(0); // 0 = link, 1 = confirm
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const handleDeleteAccount = async () => {
    setDeleteBusy(true);
    setDeleteError('');
    try {
      let token = null;
      try { token = safeStorage.getItem('token') || safeStorage.getItem('calendai-jwt'); } catch (e) {}
      const res = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/account`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ confirm: 'DELETE' }),
        credentials: 'include'
      });
      if (!res.ok) throw new Error(String(res.status));
      setDeleteStep(0);
      if (onLogout) onLogout();
    } catch (e) {
      setDeleteError(lang === 'he' ? 'מחיקת החשבון נכשלה. נסו שוב בעוד רגע.' : 'Could not delete the account. Please try again.');
    } finally {
      setDeleteBusy(false);
    }
  };

  // Each opening lands on the tab it was opened for (e.g. Analytics from the Tools sheet).
  useEffect(() => {
    if (isOpen) setActiveTab(initialTab === 'account' && !user ? 'settings' : initialTab);
    setConfirmLogout(false);
    setDeleteStep(0);
  }, [isOpen, initialTab, user]);

  useEffect(() => {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    });
  }, []);

  // Auto-detect location using Geolocation API + reverse geocoding
  const handleDetectLocation = async () => {
    if (!navigator.geolocation) {
      setDetectError(t.detectLocationError || 'Could not detect location. Check permissions.');
      return;
    }
    setDetectLoading(true);
    setDetectError("");
    setDetectedCity("");
    try {
      const position = await new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: false, // city-level is enough; the app only holds coarse location
          timeout: 10000,
          maximumAge: 60000
        });
      });
      const { latitude, longitude } = position.coords;
      
      // The device's time zone is the reliable signal; the city name is only for display.
      const detectedTimezone = getDeviceTimeZone();
      let city = '';
      try {
        // Reverse geocoding via OpenStreetMap Nominatim (display only; failures are fine)
        const geoRes = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}&accept-language=${lang === 'he' ? 'he' : 'en'}`
        );
        if (geoRes.ok) {
          const geoData = await geoRes.json();
          city = geoData.address?.city || geoData.address?.town || geoData.address?.village || geoData.address?.county || '';
        }
      } catch (e) {}

      setDetectedCity(city || detectedTimezone.split('/').pop().replace(/_/g, ' '));

      // Coordinates are kept for exact Shabbat times at this spot.
      setDetectedLocation({ city, timezone: detectedTimezone, lat: latitude, lng: longitude });

      if (onTimezoneChange) onTimezoneChange(detectedTimezone);
      // Match a preset city by time zone (Tel Aviv → Jerusalem preset, Brooklyn → New York…)
      const matchedLocation = presetLocationForTimeZone(detectedTimezone);
      if (onLocationChange) onLocationChange(matchedLocation || 'none');

      // Show success via settingsSaved styled message
      setDetectLoading(false);
    } catch (err) {
      console.error('Location detection failed:', err);
      setDetectError(t.detectLocationError || 'Could not detect location. Check permissions.');
      setDetectLoading(false);
    }
  };

  const analytics = useCallback(() => computeAnalytics(schedule), [schedule])();
  const isRTL = lang === 'he';

  // Cross-browser PWA install handler
  const handleInstallClick = async () => {
    // Scenario 1: Already installed (standalone mode)
    if (isStandalone()) {
      return; // Will show green indicator in the UI
    }

    // Scenario 2: Android Chrome - has installPrompt
    if (installPrompt) {
      installPrompt.prompt();
      const result = await installPrompt.userChoice;
      if (result.outcome === 'accepted') {
        setInstallPrompt(null);
      }
      return;
    }

    // Scenario 3: iOS Safari - show guide modal
    if (isIosSafari()) {
      setShowIosGuide(true);
      return;
    }

    // Scenario 4: iOS non-Safari (Chrome/Firefox on iPhone)
    if (isIosNonSafari()) {
      setShowIosNonSafariMsg(true);
      return;
    }

    // Scenario 5: Desktop browser without installPrompt (Safari/Firefox desktop)
    if (isDesktopDevice()) {
      setShowDesktopGuide(true);
      return;
    }

    // Scenario 6: Unrecognized mobile browser — fall back to the iOS guide
    // (closest approximation; most mobile browsers share the same "share → add" pattern)
    setShowIosGuide(true);
  };

  const handleSettingsSave = () => {
    try {
      safeStorage.setItem('calendai-default-start', settingsData.defaultStart);
      safeStorage.setItem('calendai-default-end', settingsData.defaultEnd);
      setSettingsSaved(true);
      setTimeout(() => setSettingsSaved(false), 2000);
    } catch (e) {}
  };

  const handleLanguageChange = (newLang) => {
    setSettingsData(prev => ({ ...prev, lang: newLang }));
    if (onLangChange) {
      onLangChange(newLang);
    }
  };

  const categoryColors = {
    sport: { bg: 'bg-green-100', text: 'text-green-700', icon: '🏃' },
    work: { bg: 'bg-blue-100', text: 'text-blue-700', icon: '💼' },
    sleep: { bg: 'bg-indigo-100', text: 'text-indigo-700', icon: '🌙' },
    leisure: { bg: 'bg-amber-100', text: 'text-amber-700', icon: '🎯' }
  };

  const categoryNames = {
    sport: t.analyticsSport,
    work: t.analyticsWork,
    sleep: t.analyticsSleep,
    leisure: t.analyticsLeisure
  };

  // Determine install button text and style
  const getInstallButtonContent = () => {
    if (isStandalone()) {
      return {
        text: lang === 'he' ? '✅ האפליקציה מותקנת!' : '✅ App is installed!',
        style: 'bg-green-100 text-green-700 border border-green-300 cursor-default',
        icon: CheckCircle
      };
    }
    if (installPrompt) {
      return {
        text: lang === 'he' ? '📱 התקן עכשיו' : '📱 Install Now',
        style: 'bg-gradient-to-r from-blue-500 to-purple-600 text-white hover:shadow-xl cursor-pointer',
        icon: Download
      };
    }
    if (isIosSafari()) {
      return {
        text: lang === 'he' ? '📱 הוסף למסך הבית' : '📱 Add to Home Screen',
        style: 'bg-gradient-to-r from-blue-500 to-cyan-500 text-white hover:shadow-xl cursor-pointer',
        icon: Download
      };
    }
    if (isIosNonSafari()) {
      return {
        text: lang === 'he' ? '📱 הוראות התקנה' : '📱 Install Instructions',
        style: 'bg-gradient-to-r from-amber-400 to-orange-500 text-white hover:shadow-xl cursor-pointer',
        icon: ExternalLink
      };
    }
    if (isDesktopDevice()) {
      return {
        text: lang === 'he' ? '💻 התקנה מהדפדפן' : '💻 Install from browser',
        style: 'bg-gradient-to-r from-blue-500 to-purple-600 text-white hover:shadow-xl cursor-pointer',
        icon: Download
      };
    }
    // Default: unrecognized mobile browser without an install prompt
    return {
      text: lang === 'he' ? '📱 הוסף למסך הבית' : '📱 Add to Home Screen',
      style: 'bg-gradient-to-r from-blue-500 to-purple-600 text-white hover:shadow-xl cursor-pointer',
      icon: Download
    };
  };

  const installBtn = getInstallButtonContent();
  const InstallIcon = installBtn.icon;

  return (
    <>
      {/* Overlay */}
      {isOpen && (
        <div className="sidebar-overlay" onClick={onClose} />
      )}

      {/* Drawer */}
      <div className={`sidebar-drawer ${side === 'left' ? 'from-left' : ''} ${isOpen ? 'open' : ''} w-full max-w-full box-border`} dir={isRTL ? 'rtl' : 'ltr'}>
        <div className="sidebar-header">
          <h2 className="sidebar-title">{title || t.sidebarTitle}</h2>
          <button onClick={onClose} className="sidebar-close-btn">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="sidebar-nav">
          {user && (
            <button
              className={`sidebar-nav-item ${activeTab === 'account' ? 'active' : ''}`}
              onClick={() => setActiveTab('account')}
            >
              <User className="w-5 h-5" />
              <span>{lang === 'he' ? 'החשבון שלי' : 'My account'}</span>
            </button>
          )}
          {user && onOpenBusiness && (
            <button className="sidebar-nav-item" onClick={onOpenBusiness}>
              <Briefcase className="w-5 h-5" />
              <span>{lang === 'he' ? 'העסק שלי' : 'My business'}</span>
            </button>
          )}
          {user && onOpenGuide && (
            <button className="sidebar-nav-item" onClick={onOpenGuide}>
              <Compass className="w-5 h-5" />
              <span>{lang === 'he' ? 'מדריך שימוש' : 'How it works'}</span>
            </button>
          )}
          <button
            className={`sidebar-nav-item ${activeTab === 'analytics' ? 'active' : ''}`}
            onClick={() => setActiveTab('analytics')}
          >
            <BarChart3 className="w-5 h-5" />
            <span>{t.sidebarAnalytics}</span>
          </button>
          {/* In the native app Pro is sold through the store (in-app purchase) only. */}
          {(!isNativeApp() || isIapAvailable()) && (
            <button
              className={`sidebar-nav-item ${activeTab === 'pro' ? 'active' : ''}`}
              onClick={() => setActiveTab('pro')}
            >
              <Zap className="w-5 h-5" />
              <span>{t.sidebarPro}</span>
            </button>
          )}
          <button
            className={`sidebar-nav-item ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
          >
            <Settings className="w-5 h-5" />
            <span>{t.sidebarSettings}</span>
          </button>
          {!isNativeApp() && (
            <button
              className={`sidebar-nav-item ${activeTab === 'install' ? 'active' : ''}`}
              onClick={() => setActiveTab('install')}
            >
              <Download className="w-5 h-5" />
              <span>{t.sidebarInstall}</span>
            </button>
          )}
        </div>

        {/* Content Area */}
        <div className="sidebar-content">
          {/* Not signed in: say so first, with a way to sign in */}
          {!user && onLogin && (
            <div className="mb-4 rounded-2xl border border-[#E3DEFF] bg-[#F4F1FF] p-4">
              <p className="text-sm font-bold text-slate-800">{lang === 'he' ? 'לא מחובר/ת' : 'Not signed in'}</p>
              <p className="mt-1 text-xs text-slate-500">
                {lang === 'he' ? 'התחברו כדי לשמור את היומן, לסנכרן עם Google ולקבל תזכורות.' : 'Sign in to keep your calendar, sync with Google and get reminders.'}
              </p>
              <button
                onClick={onLogin}
                className="mt-3 w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-aurora text-white text-sm font-bold shadow-glow"
              >
                <LogIn className="w-4 h-4" />
                {lang === 'he' ? 'התחברות / הרשמה' : 'Sign in / Sign up'}
              </button>
            </div>
          )}
          {/* Account Tab: who is signed in, log out, delete account */}
          {activeTab === 'account' && user && (
            <div className="space-y-4">
              <div className="flex items-center gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200">
                {user.photo ? (
                  <img src={user.photo} alt="" className="w-12 h-12 rounded-full object-cover" />
                ) : (
                  <div className="w-12 h-12 bg-blue-100 rounded-full flex items-center justify-center text-blue-600 font-bold text-lg">
                    {user.displayName?.charAt(0) || 'U'}
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <div className="text-base font-bold text-slate-800 truncate">{user.displayName || user.email}</div>
                  {user.displayName && user.email && (
                    <div className="text-xs text-slate-500 truncate" dir="ltr">{user.email}</div>
                  )}
                  {isPro && !isNativeApp() && (
                    <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 bg-amber-100 rounded-full px-2 py-0.5">
                      <Crown className="w-3 h-3" /> Pro
                    </span>
                  )}
                </div>
              </div>

              {/* Two taps to log out, so a stray tap doesn't end the session */}
              {confirmLogout ? (
                <div className="rounded-2xl border border-red-200 bg-red-50 p-3 space-y-2">
                  <p className="text-sm text-red-700 font-medium">
                    {lang === 'he' ? 'להתנתק מהחשבון?' : 'Log out of your account?'}
                  </p>
                  <div className="flex gap-2">
                    <button onClick={() => setConfirmLogout(false)} className="flex-1 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-sm font-medium">
                      {t.cancel || (lang === 'he' ? 'ביטול' : 'Cancel')}
                    </button>
                    <button onClick={onLogout} className="flex-1 py-2.5 rounded-xl bg-red-500 hover:bg-red-600 text-white text-sm font-bold">
                      {lang === 'he' ? 'כן, להתנתק' : 'Yes, log out'}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmLogout(true)}
                  className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl border border-red-200 bg-white text-red-600 hover:bg-red-50 text-sm font-bold transition"
                >
                  <LogOut className="w-4 h-4" />
                  {t.logout}
                </button>
              )}

              <div className="pt-2 text-xs">
                {deleteStep === 0 ? (
                  <button onClick={() => { setDeleteStep(1); setDeleteError(''); }} className="text-slate-400 hover:text-red-600 underline">
                    {lang === 'he' ? 'מחיקת החשבון' : 'Delete account'}
                  </button>
                ) : (
                  <div className="rounded-xl border border-red-200 bg-red-50 p-3 space-y-2">
                    <p className="text-red-700">
                      {lang === 'he'
                        ? 'החשבון וכל הנתונים שלך (אירועים, תזכורות, שגרות, יתרת קרדיטים) יימחקו לצמיתות. אי אפשר לבטל.'
                        : 'Your account and all your data (events, reminders, routines, credit balance) will be permanently deleted. This cannot be undone.'}
                    </p>
                    {deleteError && <p className="text-red-600 font-medium">{deleteError}</p>}
                    <div className="flex gap-2 justify-end">
                      <button onClick={() => setDeleteStep(0)} disabled={deleteBusy} className="px-3 py-1.5 text-slate-600">
                        {t.cancel || (lang === 'he' ? 'ביטול' : 'Cancel')}
                      </button>
                      <button onClick={handleDeleteAccount} disabled={deleteBusy} className="px-3 py-1.5 rounded-full bg-red-600 text-white font-medium disabled:opacity-60">
                        {deleteBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : (lang === 'he' ? 'כן, למחוק לצמיתות' : 'Yes, delete forever')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Analytics Tab */}
          {activeTab === 'analytics' && (
            <div className="space-y-4">
              <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                <Activity className="w-5 h-5 text-blue-600" />
                {t.analyticsTitle}
              </h3>

              {/* Category Breakdown */}
              <div className="grid grid-cols-2 gap-2">
                {Object.entries(analytics.categories).map(([cat, data]) => {
                  const colors = categoryColors[cat] || categoryColors.leisure;
                  return (
                    <div key={cat} className={`${colors.bg} rounded-lg p-3`}>
                      <div className={`text-xs font-medium ${colors.text} mb-1 flex items-center gap-1`}>
                        <span>{colors.icon}</span>
                        <span>{categoryNames[cat]}</span>
                      </div>
                      <div className="text-lg font-bold text-slate-800">{data.hours}h</div>
                      <div className="text-xs text-slate-500">{data.percent}%</div>
                    </div>
                  );
                })}
              </div>

              {/* Total Hours */}
              <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-slate-600">{t.analyticsHours} {t.analyticsTitle}</span>
                  <span className="text-lg font-bold text-blue-600">{(analytics.totalMinutes / 60).toFixed(1)}h</span>
                </div>
              </div>

              {/* Goal Metric */}
              <div className="bg-gradient-to-r from-purple-50 to-indigo-50 rounded-lg p-4 border border-purple-200">
                <h4 className="text-sm font-bold text-purple-800 flex items-center gap-2 mb-3">
                  <Target className="w-4 h-4" />
                  {t.analyticsGoalMetric}
                </h4>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs text-purple-600">{t.analyticsCompleted}</span>
                  <span className="text-sm font-bold text-green-600 flex items-center gap-1">
                    <Trophy className="w-4 h-4" />
                    {analytics.completionRate}%
                  </span>
                </div>
                <div className="w-full bg-purple-200 rounded-full h-2.5">
                  <div
                    className="bg-gradient-to-r from-green-400 to-green-600 h-2.5 rounded-full transition-all duration-500"
                    style={{ width: `${analytics.completionRate}%` }}
                  />
                </div>
                <div className="flex items-center justify-between mt-2 text-xs text-purple-500">
                  <span>{analytics.completedCount} {t.analyticsCompleted}</span>
                  <span>{analytics.overdueCount} {t.analyticsOverdue}</span>
                </div>
              </div>
            </div>
          )}

          {/* Pro Tab */}
          {activeTab === 'pro' && (
            <div className="text-center py-6">
              <div className="w-16 h-16 bg-gradient-to-br from-amber-400 to-orange-500 rounded-full flex items-center justify-center mx-auto mb-4 shadow-lg">
                <Zap className="w-8 h-8 text-white" />
              </div>
              <h3 className="text-xl font-bold text-slate-800 mb-2">{t.proTitle}</h3>
              <p className="text-sm text-slate-500 mb-6">{t.proDesc}</p>
              <ul className="text-right space-y-3 mb-6">
                <li className="flex items-center gap-2 text-sm text-slate-700 bg-slate-50 p-2 rounded-lg">
                  <span className="w-6 h-6 bg-green-100 text-green-600 rounded-full flex items-center justify-center text-xs">✓</span>
                  {t.proFeature1}
                </li>
                <li className="flex items-center gap-2 text-sm text-slate-700 bg-slate-50 p-2 rounded-lg">
                  <span className="w-6 h-6 bg-green-100 text-green-600 rounded-full flex items-center justify-center text-xs">✓</span>
                  {t.proFeature2}
                </li>
                <li className="flex items-center gap-2 text-sm text-slate-700 bg-slate-50 p-2 rounded-lg">
                  <span className="w-6 h-6 bg-green-100 text-green-600 rounded-full flex items-center justify-center text-xs">✓</span>
                  {t.proFeature3}
                </li>
                <li className="flex items-center gap-2 text-sm text-slate-700 bg-slate-50 p-2 rounded-lg">
                  <span className="w-6 h-6 bg-green-100 text-green-600 rounded-full flex items-center justify-center text-xs">✓</span>
                  {t.proFeature4}
                </li>
                <li className="flex items-center gap-2 text-sm text-slate-700 bg-slate-50 p-2 rounded-lg">
                  <span className="w-6 h-6 bg-green-100 text-green-600 rounded-full flex items-center justify-center text-xs">✓</span>
                  {t.proFeature5}
                </li>
              </ul>

              {/* Pro Status / Upgrade Button */}
              {isPro ? (
                <div className="inline-flex items-center gap-2 px-6 py-3 bg-green-100 text-green-700 border border-green-300 rounded-xl font-bold text-sm shadow-sm">
                  <CheckCircle className="w-5 h-5 text-green-600" />
                  {lang === 'he' ? 'אתה במנוי Pro פעיל ✨' : 'You have an active Pro subscription ✨'}
                </div>
              ) : null}
              {isPro && (() => {
                // Store subscriptions are managed in the store; web ones in the Paddle / Lemon Squeezy portal.
                // The web portal link is never shown inside the native app.
                const url = manageSubscriptionUrl(user?.proSource) || (!isNativeApp() ? (user?.customerPortalUrl || user?.lemonCustomerPortalUrl) : null);
                return url ? (
                  <a href={url} target="_blank" rel="noreferrer" className="block mt-3 text-xs text-slate-500 underline">
                    {lang === 'he' ? 'ניהול או ביטול המנוי' : 'Manage or cancel subscription'}
                  </a>
                ) : null;
              })()}
              {isPro ? null : isNativeApp() ? (
                <button
                  onClick={() => {
                    if (!user) {
                      setUpgradeError(lang === 'he' ? 'עליך להתחבר תחילה כדי לשדרג ל-Pro.' : 'Please log in first to upgrade to Pro.');
                      return;
                    }
                    if (onOpenNativePaywall) onOpenNativePaywall();
                  }}
                  className="w-full max-w-full box-border flex items-center justify-center gap-2 px-6 py-3 bg-gradient-to-r from-amber-400 to-orange-500 text-white rounded-xl font-bold text-sm shadow-lg hover:shadow-xl transition"
                >
                  <Zap className="w-5 h-5" /> {lang === 'he' ? 'שדרג ל-Pro' : 'Upgrade to Pro'}
                </button>
              ) : onOpenPlans ? (
                <button
                  onClick={onOpenPlans}
                  className="w-full max-w-full box-border flex items-center justify-center gap-2 px-6 py-3 bg-gradient-to-r from-amber-400 to-orange-500 text-white rounded-xl font-bold text-sm shadow-lg hover:shadow-xl transition"
                >
                  <Zap className="w-5 h-5" /> {lang === 'he' ? 'חבילות ומנוי Pro' : 'Packages and Pro'}
                </button>
              ) : (
                <div>
                  <button
                    onClick={async () => {
                      if (!user) {
                        setUpgradeError(lang === 'he' ? 'עליך להתחבר תחילה כדי לשדרג ל-Pro.' : 'Please log in first to upgrade to Pro.');
                        return;
                      }
                      setUpgradeLoading(true);
                      setUpgradeError("");
                      try {
                        let token = null;
                        try { token = safeStorage.getItem('token') || safeStorage.getItem('calendai-jwt'); } catch (e) {}
                        // The checkout route authenticates with the JWT only, so the header is required.
                        const res = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/payments/create-checkout`, {
                          method: 'POST',
                          headers: {
                            'Content-Type': 'application/json',
                            ...(token ? { 'Authorization': `Bearer ${token}` } : {})
                          },
                          body: JSON.stringify({ lang, product: 'pro' }),
                          credentials: 'include'
                        });
                        const data = await readCheckoutResponse(res, lang);
                        if (!res.ok) throw new Error(data.error || (lang === 'he' ? 'שגיאה ביצירת דף התשלום.' : 'Failed to create checkout session.'));
                        if (data.url || data.paddle) {
                          await openCheckout(data.url, { onSuccess: notifyCreditsPurchased, provider: data.provider, paddle: data.paddle });
                        } else {
                          throw new Error('No checkout URL returned');
                        }
                      } catch (err) {
                        console.error('Upgrade failed:', err);
                        setUpgradeError(err.message || (lang === 'he' ? 'השדרוג נכשל. נסה שוב מאוחר יותר.' : 'Upgrade failed. Please try again later.'));
                      } finally {
                        setUpgradeLoading(false);
                      }
                    }}
                    disabled={upgradeLoading}
                    className="w-full max-w-full box-border flex items-center justify-center gap-2 px-6 py-3 bg-gradient-to-r from-amber-400 to-orange-500 text-white rounded-xl font-bold text-sm shadow-lg hover:shadow-xl transition disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {upgradeLoading ? (
                      <><Loader2 className="w-5 h-5 animate-spin" /> {lang === 'he' ? 'מעבר לתשלום...' : 'Redirecting to payment...'}</>
                    ) : (
                      <><Zap className="w-5 h-5" /> {lang === 'he' ? 'שדרג עכשיו ל-Pro (₪29/חודש)' : 'Upgrade to Pro Now (₪29/month)'}</>
                    )}
                  </button>
                  {upgradeError && (
                    <div className="mt-3 text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg p-2">
                      {upgradeError}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Settings Tab */}
          {activeTab === 'settings' && (
            <div className="space-y-4">
              <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                <Settings className="w-5 h-5 text-slate-600" />
                {t.settingsTitle}
              </h3>

              {/* Language Selector */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">{t.settingsLanguage}</label>
                {/* Only Hebrew and English are fully translated; the partial French/Spanish
                    copies mixed languages on screen, so they are no longer offered. */}
                <div className="flex p-1 gap-1 rounded-xl bg-slate-100" role="radiogroup" aria-label={t.settingsLanguage}>
                  {['he', 'en'].map(code => (
                    <button
                      key={code}
                      type="button"
                      role="radio"
                      aria-checked={lang === code}
                      onClick={() => { if (onLangChange && code !== lang) onLangChange(code); }}
                      className={`flex-1 h-10 rounded-lg text-sm font-semibold transition ${lang === code ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                    >
                      {LANGUAGE_NAMES[code]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Weather and daily tips on the home screen */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">{lang === 'he' ? 'מזג אוויר וטיפים' : 'Weather and tips'}</label>
                <p className="text-xs text-slate-400 mb-2">{lang === 'he' ? 'מוצגים במסך הבית. הטיפים לא עולים נקודות.' : 'Shown on the home screen. Tips cost no points.'}</p>
                <div className="space-y-2">
                  {[
                    { key: 'weather', label: lang === 'he' ? 'תחזית מזג אוויר' : 'Weather forecast' },
                    { key: 'tips', label: lang === 'he' ? 'טיפים להיום' : 'Tips for today' }
                  ].map(row => (
                    <label key={row.key} className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-slate-50 cursor-pointer">
                      <span className="text-sm text-slate-700">{row.label}</span>
                      <input
                        type="checkbox"
                        role="switch"
                        checked={tipsPrefs[row.key]}
                        onChange={(e) => setTipsPrefs(setDailyTipsPrefs({ [row.key]: e.target.checked }))}
                        className="w-5 h-5 accent-violet-600"
                      />
                    </label>
                  ))}
                </div>
              </div>

              {/* The AI's proposals: saved at once with a fix button, or approved first */}
              <div>
                <label className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-slate-50 cursor-pointer">
                  <span className="text-sm text-slate-700">
                    {lang === 'he' ? 'שאל אותי לפני שמירה' : 'Ask me before saving'}
                    <span className="block text-xs text-slate-400">{lang === 'he' ? 'כבוי: ה-AI שומר מיד ומציג "קבעתי" עם כפתור תקן.' : 'Off: the AI saves at once and shows "I scheduled" with a fix button.'}</span>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={askBeforeSave}
                    onChange={(e) => setAskBefore(setAskBeforeSave(e.target.checked))}
                    className="w-5 h-5 accent-violet-600"
                  />
                </label>
              </div>

              {/* Floating AI button (desktop browsers only) */}
              {isDesktopBrowser() && (
                <div>
                  <label className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-slate-50 cursor-pointer">
                    <span>
                      <span className="block text-sm font-medium text-slate-700">{lang === 'he' ? 'כפתור AI צף במסך' : 'Floating AI button'}</span>
                      <span className="block text-xs text-slate-400">{lang === 'he' ? 'אפשר לגרור אותו, ולחיצה פותחת את הצ׳אט' : 'Drag it anywhere; click to open the chat'}</span>
                    </span>
                    <input
                      type="checkbox"
                      role="switch"
                      checked={floatingChat}
                      onChange={(e) => setFloatingChatPref(e.target.checked)}
                      className="w-5 h-5 accent-violet-600"
                    />
                  </label>
                </div>
              )}

              {/* Timezone Selector */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1 flex items-center gap-1.5">
                  <Globe className="w-4 h-4 text-slate-500" />
                  {t.settingsTimezone || 'Timezone'}
                </label>
                <p className="text-xs text-slate-400 mb-2">{t.settingsTimezoneDesc || 'Select your timezone for time display and event scheduling'}</p>
                <select
                  value={selectedTimezone || 'Asia/Jerusalem'}
                  onChange={(e) => {
                    if (onTimezoneChange) onTimezoneChange(e.target.value);
                  }}
                  className="w-full max-w-full box-border px-3 py-2 border rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500"
                >
                  {(timezoneOptions || []).map(tz => (
                    <option key={tz.value} value={tz.value}>{tz.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">{t.settingsDefaultStart}</label>
                <input
                  type="time"
                  value={settingsData.defaultStart}
                  onChange={(e) => setSettingsData(prev => ({ ...prev, defaultStart: e.target.value }))}
                  className="w-full max-w-full box-border px-3 py-2 border rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">{t.settingsDefaultEnd}</label>
                <input
                  type="time"
                  value={settingsData.defaultEnd}
                  onChange={(e) => setSettingsData(prev => ({ ...prev, defaultEnd: e.target.value }))}
                  className="w-full max-w-full box-border px-3 py-2 border rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {/* Profile Settings - Default Location */}
              <div className="border-t border-slate-200 pt-4 mt-2">
                <h4 className="text-sm font-bold text-slate-700 mb-3 flex items-center gap-2">
                  <Settings className="w-4 h-4 text-slate-500" />
                  {t.profileTitle}
                </h4>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">{t.profileDefaultLocation}</label>
                  <p className="text-xs text-slate-400 mb-2">{t.profileLocationDesc}</p>
                  <select
                    value={selectedLocation || 'none'}
                    onChange={(e) => {
                      if (onLocationChange) onLocationChange(e.target.value);
                    }}
                    className="w-full max-w-full box-border px-3 py-2 border rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="none">{t.noLocation}</option>
                    <option value="jerusalem">Jerusalem</option>
                    <option value="newyork">New York</option>
                    <option value="london">London</option>
                    <option value="losangeles">Los Angeles</option>
                  </select>
                </div>

                {/* Detect Location Button */}
                <div className="mt-3">
                  <button
                    onClick={handleDetectLocation}
                    disabled={detectLoading}
                    className="w-full max-w-full box-border flex items-center justify-center gap-2 px-3 py-2.5 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg hover:bg-indigo-100 transition text-sm font-medium disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {detectLoading ? (
                      <><Loader2 className="w-4 h-4 animate-spin" /> {t.detectLocationLoading || 'Detecting location...'}</>
                    ) : (
                      <><MapPin className="w-4 h-4" /> {t.detectLocation || 'Detect Location 📍'}</>
                    )}
                  </button>
                  {detectedCity && (
                    <div className="mt-2 flex items-center gap-1.5 text-xs bg-green-50 text-green-700 border border-green-200 rounded-lg p-2">
                      <MapPin className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {(t.detectLocationSuccess || 'Location detected: {city}').replace('{city}', detectedCity)}
                        {' · '}
                        {(t.timezoneDetected || 'Timezone: {timezone}').replace('{timezone}', Intl.DateTimeFormat().resolvedOptions().timeZone)}
                      </span>
                    </div>
                  )}
                  {detectError && (
                    <div className="mt-2 text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg p-2">
                      {detectError}
                    </div>
                  )}
                </div>
              </div>

              {/* Siri / iOS Shortcuts Integration */}
              <div className="border-t border-slate-200 pt-4 mt-2">
                <h4 className="text-sm font-bold text-slate-700 mb-3 flex items-center gap-2">
                  <Mic className="w-4 h-4 text-blue-500" />
                  {lang === 'he' ? 'Siri / קיצורי דרך' : 'Siri / Shortcuts'}
                </h4>
                <p className="text-xs text-slate-400 mb-3">
                  {lang === 'he'
                    ? 'חבר את CalendAI ל-Siri באייפון שלך כדי להוסיף אירועים באמצעות הקול'
                    : 'Connect CalendAI to Siri on your iPhone to add events using your voice'}
                </p>
                <button
                  onClick={() => setShowSiriModal(true)}
                  className="w-full max-w-full box-border flex items-center justify-center gap-2 px-3 py-2.5 bg-gradient-to-r from-blue-500 to-indigo-600 text-white rounded-xl hover:shadow-lg transition text-sm font-medium shadow-md"
                >
                  <Mic className="w-4 h-4" />
                  {lang === 'he' ? 'חיבור לסירי' : 'Connect to Siri'}
                </button>
              </div>

              {/* Outlook calendar sync */}
              <OutlookCalendarCard lang={lang} user={user} />

              <button
                onClick={handleSettingsSave}
                className="w-full max-w-full box-border px-4 py-2 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 transition text-sm"
              >
                {settingsSaved ? `✓ ${t.settingsSaved}` : t.settingsSave}
              </button>
            </div>
          )}

          {/* Install Tab - Always available, never disabled */}
          {activeTab === 'install' && (
            <div className="text-center py-6">
              <div className={`w-16 h-16 bg-gradient-to-br from-blue-400 to-purple-500 rounded-full flex items-center justify-center mx-auto mb-4 shadow-lg`}>
                <Download className="w-8 h-8 text-white" />
              </div>
              <h3 className="text-xl font-bold text-slate-800 mb-2">{t.sidebarInstall}</h3>
              <p className="text-sm text-slate-500 mb-6">
                {lang === 'he'
                  ? 'הוסף את CalendAI למסך הבית שלך לגישה מהירה מכל מקום'
                  : 'Add CalendAI to your home screen for quick access from anywhere'}
              </p>

              {/* Native apps (App Store / TestFlight, Google Play) */}
              <div className="mb-6 p-4 rounded-2xl bg-slate-50 border border-slate-200">
                <p className="text-sm font-bold text-slate-700 mb-3">
                  {lang === 'he' ? 'הורדת האפליקציה לטלפון' : 'Get the phone app'}
                </p>
                <DownloadAppButtons lang={lang} />
              </div>
              <p className="text-xs text-slate-400 mb-3">
                {lang === 'he' ? 'או הוסיפו את האתר למסך הבית:' : 'Or add the website to your home screen:'}
              </p>

              {/* Already installed indicator */}
              {isStandalone() && (
                <div className="mb-4 p-3 bg-green-50 border border-green-200 rounded-lg flex items-center gap-2 text-sm text-green-700">
                  <CheckCircle className="w-5 h-5 text-green-500 shrink-0" />
                  <span>{t.pwaInstalled || (lang === 'he' ? 'האפליקציה כבר מותקנת במסך הבית שלך! ✅' : 'The app is already installed on your home screen! ✅')}</span>
                </div>
              )}

              {/* Install button - always clickable */}
              <button
                onClick={handleInstallClick}
                className={`w-full max-w-full box-border px-6 py-3 rounded-xl font-bold text-sm shadow-lg transition flex items-center justify-center gap-2 ${installBtn.style}`}
              >
                <InstallIcon className="w-5 h-5" />
                {installBtn.text}
              </button>

              {/* Browser detection info (subtle) */}
              <p className="text-[10px] text-slate-400 mt-3">
                {installPrompt
                  ? (lang === 'he' ? 'זוהה: דפדפן תומך התקנה' : 'Detected: install-capable browser')
                  : isIosSafari()
                    ? (lang === 'he' ? 'זוהה: Safari באייפון/אייפד' : 'Detected: Safari on iPhone/iPad')
                    : isIosNonSafari()
                      ? (lang === 'he' ? 'זוהה: דפדפן iOS שאינו Safari' : 'Detected: non-Safari iOS browser')
                      : isStandalone()
                        ? (lang === 'he' ? 'האפליקציה פועלת במסך הבית' : 'App is running from home screen')
                        : (lang === 'he' ? 'לחץ לקבלת הוראות התקנה ידניות' : 'Click for manual install instructions')}
              </p>
            </div>
          )}
        </div>

        {/* Signed out: the bottom row signs in, where the signed-in row would log out */}
        {!user && onLogin && (
          <div className="sidebar-footer">
            <button onClick={onLogin} className="w-full flex items-center gap-2 p-3 border-t border-slate-200 text-start hover:bg-slate-50">
              <div className="w-8 h-8 bg-slate-100 rounded-full flex items-center justify-center text-slate-500">
                <User className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0 text-sm font-medium text-slate-500 truncate">{lang === 'he' ? 'אורח/ת' : 'Guest'}</div>
              <span className="text-xs text-brand font-bold flex items-center gap-1">
                <LogIn className="w-3.5 h-3.5" />{lang === 'he' ? 'התחברות' : 'Sign in'}
              </span>
            </button>
          </div>
        )}

        {/* Signed-in row at the bottom of the other tabs; tapping it opens the account tab */}
        {user && activeTab !== 'account' && (
          <div className="sidebar-footer">
            <button onClick={() => setActiveTab('account')} className="w-full flex items-center gap-2 p-3 border-t border-slate-200 text-start hover:bg-slate-50">
              {user.photo ? (
                <img src={user.photo} alt="" className="w-8 h-8 rounded-full" />
              ) : (
                <div className="w-8 h-8 bg-blue-100 rounded-full flex items-center justify-center text-blue-600 font-bold text-sm">
                  {user.displayName?.charAt(0) || 'U'}
                </div>
              )}
              <div className="flex-1 min-w-0 text-sm font-medium text-slate-700 truncate">{user.displayName || user.email}</div>
              <span className="text-xs text-red-500 font-medium flex items-center gap-1">
                <LogOut className="w-3.5 h-3.5" />{t.logout}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* iOS Safari Guide Modal */}
      {showIosGuide && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-[9999]" onClick={() => setShowIosGuide(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6" onClick={e => e.stopPropagation()}>
            <div className="text-center">
              <div className="w-16 h-16 bg-gradient-to-br from-blue-500 to-cyan-500 rounded-full flex items-center justify-center mx-auto mb-4 shadow-lg">
                <Download className="w-8 h-8 text-white" />
              </div>
              <h3 className="text-lg font-bold text-slate-800 mb-2">{t.pwaIosSafariTitle || (lang === 'he' ? 'הוסף למסך הבית' : 'Add to Home Screen')}</h3>
              <p className="text-sm text-slate-500 mb-4">{t.pwaIosSafariDesc || (lang === 'he' ? 'בצע את השלבים הבאים כדי להוסיף את CalendAI למסך הבית:' : 'Follow these steps to add CalendAI to your home screen:')}</p>
              <div className="bg-slate-50 rounded-lg p-4 space-y-3 mb-4" style={{ textAlign: isRTL ? 'right' : 'left' }}>
                <div className="flex items-center gap-3 text-sm text-slate-700">
                  <span className="w-8 h-8 bg-blue-100 text-blue-600 rounded-full flex items-center justify-center text-xs font-bold shrink-0">1</span>
                  <span>{t.pwaIosSafariStep1 || (lang === 'he' ? 'לחץ על כפתור השיתוף ⎘ (מלבן עם חץ למעלה)' : 'Tap the share button ⎘ (square with arrow pointing up)')}</span>
                </div>
                <div className="flex items-center gap-3 text-sm text-slate-700">
                  <span className="w-8 h-8 bg-blue-100 text-blue-600 rounded-full flex items-center justify-center text-xs font-bold shrink-0">2</span>
                  <span>{t.pwaIosSafariStep2 || (lang === 'he' ? 'גלול מטה ובחר "הוסף למסך הבית" (Add to Home Screen)' : 'Scroll down and select "Add to Home Screen"')}</span>
                </div>
                <div className="flex items-center gap-3 text-sm text-slate-700">
                  <span className="w-8 h-8 bg-blue-100 text-blue-600 rounded-full flex items-center justify-center text-xs font-bold shrink-0">3</span>
                  <span>{t.pwaIosSafariStep3 || (lang === 'he' ? 'לחץ על "הוסף" (Add) בפינה העליונה' : 'Tap "Add" at the top right corner')}</span>
                </div>
              </div>
            </div>
            <button onClick={() => setShowIosGuide(false)} className="w-full px-4 py-3 bg-blue-600 text-white rounded-xl font-bold text-sm shadow-lg hover:bg-blue-700 transition">
              {t.cancel || (lang === 'he' ? 'הבנתי!' : 'Got it!')}
            </button>
          </div>
        </div>
      )}

      {/* Desktop Browser Install Guide Modal */}
      {showDesktopGuide && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-[9999]" onClick={() => setShowDesktopGuide(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6" onClick={e => e.stopPropagation()}>
            <div className="text-center">
              <div className="w-16 h-16 bg-gradient-to-br from-blue-500 to-purple-600 rounded-full flex items-center justify-center mx-auto mb-4 shadow-lg">
                <Download className="w-8 h-8 text-white" />
              </div>
              <h3 className="text-lg font-bold text-slate-800 mb-2">
                {lang === 'he' ? 'התקנה מהדפדפן' : 'Install from your browser'}
              </h3>
              <p className="text-sm text-slate-500 mb-4" style={{ textAlign: isRTL ? 'right' : 'left' }}>
                {lang === 'he'
                  ? 'ב-Chrome או Edge: חפש סמל התקנה (⊕ או מחשב קטן) בצד ימין של שורת הכתובת ולחץ עליו. בדפדפנים אחרים (Safari/Firefox) אפשר להוסיף את הדף למועדפים לגישה מהירה.'
                  : 'In Chrome or Edge: look for an install icon (⊕ or a small monitor) at the right side of the address bar and click it. In other browsers (Safari/Firefox) you can bookmark this page for quick access.'}
              </p>
            </div>
            <button onClick={() => setShowDesktopGuide(false)} className="w-full px-4 py-3 bg-blue-600 text-white rounded-xl font-bold text-sm shadow-lg hover:bg-blue-700 transition">
              {t.cancel || (lang === 'he' ? 'הבנתי!' : 'Got it!')}
            </button>
          </div>
        </div>
      )}

      {/* Siri Setup Modal */}
      {showSiriModal && (
        <SiriSetupModal lang={lang} user={user} onClose={() => setShowSiriModal(false)} />
      )}

      {/* iOS Non-Safari Message Modal */}
      {showIosNonSafariMsg && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-[9999]" onClick={() => setShowIosNonSafariMsg(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6" onClick={e => e.stopPropagation()}>
            <div className="text-center">
              <div className="w-16 h-16 bg-gradient-to-br from-amber-400 to-orange-500 rounded-full flex items-center justify-center mx-auto mb-4 shadow-lg">
                <ExternalLink className="w-8 h-8 text-white" />
              </div>
              <h3 className="text-lg font-bold text-slate-800 mb-2">{t.pwaIosNonSafariTitle || (lang === 'he' ? 'פתח ב-Safari' : 'Open in Safari')}</h3>
              <p className="text-sm text-slate-500 mb-6">{t.pwaIosNonSafariDesc || (lang === 'he' ? 'כדי להתקין באייפון, יש לפתוח את האתר בדפדפן Safari' : 'To install on iPhone, please open this site in Safari browser')}</p>
              <button
                onClick={() => {
                  const safariUrl = window.location.href;
                  window.location.href = safariUrl;
                }}
                className="w-full px-4 py-3 bg-gradient-to-r from-amber-400 to-orange-500 text-white rounded-xl font-bold text-sm shadow-lg hover:shadow-xl transition"
              >
                {t.pwaOpenInSafari || (lang === 'he' ? 'פתח ב-Safari' : 'Open in Safari')}
              </button>
              <button onClick={() => setShowIosNonSafariMsg(false)} className="w-full mt-3 text-sm text-slate-400 hover:text-slate-600 py-2 transition">
                {t.cancel || (lang === 'he' ? 'בטל' : 'Cancel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}