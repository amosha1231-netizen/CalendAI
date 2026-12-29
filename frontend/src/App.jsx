import React, { useState, useEffect, useCallback, useRef, Suspense, lazy } from "react";
import { wazeNavigateUrl } from "./utils/waze";
import { motion } from "framer-motion";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { Calendar, Send, Clock, AlertCircle, LogIn, LogOut, User, Trash2, CalendarDays, Sparkles, Loader2, AlertTriangle, Wand2, X, MapPin, Shield, Filter, Moon, Edit3, Check, ChevronLeft, ChevronRight, Sun, Bell, BellRing, CalendarCheck, RotateCcw, Share2, Download, Eye, EyeOff, ExternalLink, Copy, Mail, Mic, MicOff, Home, Zap, ChevronDown, ChevronUp, FileText, Layout, Trophy, Image, Upload, Search, CalendarPlus, BookOpen, Users, ListChecks, LayoutGrid, AlarmClock, Wallet, BarChart3, CheckSquare, GraduationCap, Link2, Briefcase, Settings, Plus, CalendarClock } from "lucide-react";
import { staggerContainerVariants, staggerItemVariants } from "./hooks/useStaggeredAnimation";
import GlobalSearch from "./components/GlobalSearch";
import MonthlyCalendar from "./components/MonthlyCalendar";
import DayView from "./components/DayView";
import ViewNavigation from "./components/ViewNavigation";
import { HomeGreeting, NextUpCard } from "./components/HomeHeader";
import LocationSelector from "./components/LocationSelector";
import Privacy from "./components/Privacy";
import ErrorBoundary from "./components/ErrorBoundary";
import SidebarDrawer from "./components/SidebarDrawer";
import FirstRunGuide, { shouldAutoShowGuide, markGuideDone } from "./components/FirstRunGuide";
import FriendGiftModal from "./components/FriendGiftModal";
import { captureInviteFromUrl, redeemPendingInvite, claimPromoOnce, friendInviteMessage, usePromoActive } from "./utils/friendInvite";
import { importPendingMeeting } from "./utils/pendingMeeting";
import AdminInvitesPage from "./pages/AdminInvites";
import TermsAcceptModal, { TermsCheckbox } from "./components/TermsAcceptModal";
import { installOverlayScrollLock } from "./utils/overlayScrollLock";
import FloatingChatButton from "./components/FloatingChatButton";
import BottomNav, { NavSheet, getNavLabels } from "./components/BottomNav";
import MeetingWizard from "./components/MeetingWizard";
import MeetLinkCard from "./components/MeetLinkCard";
import LuxuryLoader from "./components/LuxuryLoader";
import ManualEventForm from "./components/ManualEventForm";
import SendInvite from "./components/SendInvite";
import HistoryModal from "./components/HistoryModal";
import ParsePreviewCard, { toPreviewItem } from "./components/ParsePreviewCard";
import SavedParseCard from "./components/SavedParseCard";
import BusinessHoursChatCard from "./components/BusinessHoursChatCard";
import CancelPreviewCard from "./components/CancelPreviewCard";
import PublicGoals from "./components/PublicGoals";
import ChallengeCommunity from "./components/ChallengeCommunity";
import DailyJournal from "./components/DailyJournal";
import SmartAlarm from "./components/SmartAlarm";
import Routines, { consumeSharedRoutineParam, clearSharedRoutineParam, ResumeWorkoutBanner } from "./components/Routines";
import WeekStrip from "./components/WeekStrip";
import { formatTimeString } from "./utils/timeFormat";
import { TasksTodayCard, TasksSheet, notifyTasksChanged } from "./components/TasksToday";
import { MeetingsSheet, consumeMeetingLink, clearPendingMeeting, MEETINGS_CHANGED_EVENT } from "./components/CommunityMeetings";
import { HomeworkCard, HomeworkChip, HomeworkDetail, CoursesSheet, useHomework, homeworkOnDate, consumeCourseLink, clearPendingCourse } from "./components/Homework";
import { WeatherChip, WeatherSheet, DailyTipsCard } from "./components/DailyTips";
import { startLiveSync, sameData } from "./utils/liveSync";
import PlansSheet from "./components/PlansSheet";
import Reminders, { RemindersPinger, ReminderChip, remindersOnDate, consumeRemindersParam } from "./components/Reminders";

// ── Lazy-loaded page chunks ──
const LandingPage = lazy(() => import("./components/LandingPage"));
const AuthSuccess = lazy(() => import("./pages/AuthSuccess"));
const GuestBookingView = lazy(() => import("./components/GuestBookingView"));
const InviteRsvpView = lazy(() => import("./components/InviteRsvpView"));
const Booking = lazy(() => import("./components/Booking"));
const MutualScheduler = lazy(() => import("./components/MutualScheduler"));
const ProviderDirectory = lazy(() => import("./components/ProviderDirectory"));
const ProviderBookingView = lazy(() => import("./components/ProviderBookingView"));
const ProviderProfileEditor = lazy(() => import("./components/ProviderProfileEditor"));
const ExpectedExpenses = lazy(() => import("./components/ExpectedExpenses"));
import PrivacyPolicyPage from "./pages/PrivacyPolicy";
import DeleteAccountPage from "./pages/DeleteAccount";
import AdminCostsPage from "./pages/AdminCosts";
import TermsPage from "./pages/Terms";
import translations from "./i18n";
import safeStorage from "./utils/safeStorage";
import { prepareImageForUpload } from "./utils/imageResize";
import { isNativeApp, startOAuth } from './utils/nativeApp';
import { unregisterNativePush } from './utils/nativePush';
import { reportClientError, waitUntilVisible } from './utils/clientLog';
import { reportLeaving, reportBack } from './utils/backgroundParse';
import { getAskBeforeSave } from './utils/askBeforeSave';
import { isAppleSignInAvailable, signInWithApple } from './utils/appleSignIn';
import AppleLogo from './components/AppleLogo';
import { isIapAvailable } from './utils/inAppPurchase';
import InAppCreditsSheet from './components/InAppCreditsSheet';
import { openCheckout, readCheckoutResponse, consumePaymentSuccessParam, CREDITS_PURCHASED_EVENT, notifyCreditsPurchased } from './utils/lemonCheckout';
import { isIosWhatsApp, isIosSafari, isIosNonSafari, isStandalone } from "./utils/browserDetection";
import { normalizeCredits, normalizeUserCredits, formatCredits } from "./utils/credits";

// Below this many points the header chip turns into a "Buy" button (about 10 AI actions left).
const LOW_CREDITS = 60;
import { isShabbatClosedNow as isShabbatNowAtUser, loadShabbatClosureSetting } from "./utils/shabbatHelper";
import { getUserTimeZone, setUserTimeZone, presetLocationForTimeZone, formatUtcOffset, PRESET_LOCATIONS } from "./utils/userLocation";
import { eventsOnDate } from "./utils/eventOccurrence";
import useLongPress from "./hooks/useLongPress";
import EventKindMenu from "./components/EventKindMenu";

// ── JWT Decode helper (client-side expiry check) ──
function decodeJwtPayload(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payload = JSON.parse(atob(parts[1]));
    return payload;
  } catch (e) {
    return null;
  }
}

function isJwtExpired(token) {
  const payload = decodeJwtPayload(token);
  if (!payload || !payload.exp) return true;
  const now = Math.floor(Date.now() / 1000);
  return payload.exp < now;
}

// ── Module-level declarations (using var/function to avoid TDZ) ──
var API_BASE = import.meta.env.VITE_API_URL || "";
var INPUT_DRAFT_KEY = 'calendai-input-draft';

function hasValidJwt() {
  try {
    const token = safeStorage.getItem('token') || safeStorage.getItem('calendai-jwt');
    return !!token && !isJwtExpired(token);
  } catch (e) {
    return false;
  }
}

// JWT auth header for raw fetch() calls below — withCredentials cookies alone
// aren't reliable (e.g. iOS Safari drops third-party session cookies), and the
// backend's auth check looks for this Bearer token first. Without it, requests
// from a logged-in user silently fall back to an anonymous/guest bucket.
function getAuthHeaders() {
  try {
    const token = safeStorage.getItem('token') || safeStorage.getItem('calendai-jwt');
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch (e) {
    return {};
  }
}

function RECURRENCE_OPTIONS(lang) {
  return [
    { value: "once", label: translations[lang].recurrenceOnce },
    { value: "daily", label: translations[lang].recurrenceDaily },
    { value: "weekly", label: translations[lang].recurrenceWeekly },
    { value: "monthly", label: translations[lang].recurrenceMonthly },
    { value: "yearly", label: translations[lang].recurrenceYearly }
  ];
}

function REMINDER_MINUTES_OPTIONS(lang) {
  return [
    { value: 0, label: translations[lang].reminderNone },
    { value: 5, label: translations[lang].reminder5min },
    { value: 15, label: translations[lang].reminder15min },
    { value: 30, label: translations[lang].reminder30min },
    { value: 60, label: translations[lang].reminder1hour }
  ];
}

var LOCATION_LABELS = {
  jerusalem: "Jerusalem",
  newyork: "New York",
  london: "London",
  losangeles: "Los Angeles"
};

// ── Guest Usage Limit Constants ──
var GUEST_MAX_ACTIONS = 10;
var GUEST_COUNT_KEY = 'calendai-guest-usage-count';
var GUEST_DATA_KEY = 'calendai-guest-temp-data';

function playNotificationSound() {
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const oscillator = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    oscillator.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    oscillator.frequency.value = 880;
    oscillator.type = "sine";
    gainNode.gain.setValueAtTime(0.3, audioCtx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.5);
    oscillator.start(audioCtx.currentTime);
    oscillator.stop(audioCtx.currentTime + 0.5);
  } catch (e) {
    // Audio not supported
  }
}

function getInitialIntent() {
  if (typeof window === 'undefined') return { isAuthCallback: false, authFailed: false, wantsBooking: false };
  const params = new URLSearchParams(window.location.search);
  return {
    hasToken: !!params.get('oauth_code'),
    isAuthCallback: params.get('login') === 'success' || params.get('auth') === 'success',
    authFailed: params.get('auth') === 'failed',
    wantsBooking: params.get('book') === 'true' || params.get('book') === '1',
  };
}

// ── JWT Token Management (local helpers for email auth) ──
function setJwtToken(token) {
  try { safeStorage.setItem('token', token); safeStorage.setItem('calendai-jwt', token); } catch (e) {}
}

// ── Language configuration ──
// Only Hebrew and English are fully translated. French/Spanish were partial and
// showed a mix of languages, so a saved 'fr'/'es' now falls back to Hebrew.
const LANGUAGE_CYCLE = ['he', 'en'];

// ── Timezone options ──
const TIMEZONE_OPTIONS = [
  { value: 'Asia/Jerusalem', label: 'Jerusalem (UTC+2/UTC+3)' },
  { value: 'America/New_York', label: 'New York (UTC-5/UTC-4)' },
  { value: 'America/Chicago', label: 'Chicago (UTC-6/UTC-5)' },
  { value: 'America/Denver', label: 'Denver (UTC-7/UTC-6)' },
  { value: 'America/Los_Angeles', label: 'Los Angeles (UTC-8/UTC-7)' },
  { value: 'Europe/London', label: 'London (UTC+0/UTC+1)' },
  { value: 'Europe/Paris', label: 'Paris (UTC+1/UTC+2)' },
  { value: 'Europe/Berlin', label: 'Berlin (UTC+1/UTC+2)' },
  { value: 'Europe/Madrid', label: 'Madrid (UTC+1/UTC+2)' },
  { value: 'Asia/Dubai', label: 'Dubai (UTC+4)' },
  { value: 'Asia/Tokyo', label: 'Tokyo (UTC+9)' },
  { value: 'Asia/Shanghai', label: 'Shanghai (UTC+8)' },
  { value: 'Australia/Sydney', label: 'Sydney (UTC+10/UTC+11)' },
  { value: 'Pacific/Auckland', label: 'Auckland (UTC+12/UTC+13)' },
];

// ── Inner component that runs INSIDE BrowserRouter + AuthProvider ──
function AppRoutes() {
  // Language state - load from localStorage or default to 'he'
  const [lang, setLang] = useState(() => {
    try {
      // ?lang=en / ?lang=he (used by the English search result and hreflang links)
      // wins over the saved choice, so a shared English link opens in English.
      const fromUrl = typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('lang')
        : null;
      if (fromUrl && LANGUAGE_CYCLE.includes(fromUrl)) {
        try { safeStorage.setItem('calendai-lang', fromUrl); } catch { /* storage unavailable */ }
        return fromUrl;
      }
      const saved = safeStorage.getItem('calendai-lang');
      if (saved && LANGUAGE_CYCLE.includes(saved)) return saved;
      return 'he';
    } catch { return 'he'; }
  });
  const t = translations[lang] || translations['he'];

  // Timezone state
  const [selectedTimezone, setSelectedTimezone] = useState(() => getUserTimeZone());

  const [showPrivacy, setShowPrivacy] = useState(false);
  // The home request box keeps an unsent request in storage, so it survives a
  // failed request, a login redirect (Google sign-in reloads the page) or the
  // app being closed. It is cleared only once the request is actually saved.
  // A draft is kept for 2 hours at most, so an old request never shows up
  // in the box days later. Old drafts saved as plain text are dropped.
  const [inputText, setInputText] = useState(() => {
    try {
      const raw = safeStorage.getItem(INPUT_DRAFT_KEY);
      if (!raw) return "";
      const saved = JSON.parse(raw);
      if (!saved || typeof saved.text !== 'string' || !saved.at) return "";
      if (Date.now() - saved.at > 2 * 60 * 60 * 1000) return "";
      return saved.text;
    } catch (e) { return ""; }
  });
  // Text the app filled in by itself (a tap on an empty hour). It is not
  // saved as a draft, so it is gone the next time the app opens.
  const autoFilledInputRef = useRef("");
  // Text sent to the AI and not yet saved (the box is emptied while it runs).
  const pendingInputRef = useRef("");
  // True when the last request failed for a reason a retry can fix.
  const [parseRetryable, setParseRetryable] = useState(false);
  // recurrence and eventType are now determined by the AI from natural language text
  // Manual dropdowns have been removed — the AI parses schedules and frequencies intelligently.
  const DEFAULT_EVENT_TYPE = 'activity';
  const DEFAULT_DURATION = 60;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [conflicts, setConflicts] = useState([]);
  // What the AI understood from the last chat request, awaiting the user's OK.
  const [parsePreview, setParsePreview] = useState(null);
  // A business owner's "פתח לי את מחר 16-19": the confirm card (BusinessHoursChatCard).
  const [hoursCard, setHoursCard] = useState(null);
  const [previewSaving, setPreviewSaving] = useState(false);
  // "קבעתי: ..." with a fix button: what the AI just saved without asking.
  const [savedCard, setSavedCard] = useState(null);
  // "בטל את התזכורת על המקרר": what matched, waiting for the user to confirm.
  const [cancelPreview, setCancelPreview] = useState(null);
  // Set by "Not this: add it as new" so the next send skips the cancel check.
  const noCancelRef = useRef(false);
  const parseButtonRef = useRef(null);
  // Leaving the app mid-request or with the card open: the server saves the proposal (utils/backgroundParse).
  const inflightParseRef = useRef(null);   // { text, location, eventType, duration } while the AI works
  const leftWithParseRef = useRef(false);  // the server was told this proposal may be saved without us
  const backgroundCheckRef = useRef(null); // promise of the "I'm back" answer
  const parsePreviewRef = useRef(null);
  const previewSavingRef = useRef(false);

  // Voice-to-Text State
  const [isListening, setIsListening] = useState(false);
  const [speechSupported] = useState(() => {
    try {
      return typeof window !== 'undefined' && (!!window.SpeechRecognition || !!window.webkitSpeechRecognition);
    } catch { return false; }
  });
  const recognitionRef = useRef(null);
  const inputTextRef = useRef("");
  inputTextRef.current = inputText;

  const [isRescheduleOpen, setIsRescheduleOpen] = useState(false);
  const [rescheduleLoading, setRescheduleLoading] = useState(false);
  const [reschedulePreview, setReschedulePreview] = useState(null);
  const [rescheduleError, setRescheduleError] = useState("");
  const [rescheduleStep, setRescheduleStep] = useState("choose");
  const [rescheduleDelay, setRescheduleDelay] = useState(null);
  const [gapsResult, setGapsResult] = useState(null);
  const [rescheduleMode, setRescheduleMode] = useState(null);
  const [selectedGaps, setSelectedGaps] = useState([]);
  const [rescheduleCustomText, setRescheduleCustomText] = useState("");
  const [rescheduleCustomLoading, setRescheduleCustomLoading] = useState(false);
  const [rescheduleQuickAction, setRescheduleQuickAction] = useState(null);
  const [rescheduleQuickActionLoading, setRescheduleQuickActionLoading] = useState(false);

  const [isFreeSlotsOpen, setIsFreeSlotsOpen] = useState(false);
  const [freeSlotsData, setFreeSlotsData] = useState(null);
  const [freeSlotsLoading, setFreeSlotsLoading] = useState(false);
  const [freeSlotsError, setFreeSlotsError] = useState("");
  const [freeSlotsDay, setFreeSlotsDay] = useState("Today");

  const [editModalData, setEditModalData] = useState(null);
  const [editLoading, setEditLoading] = useState(false);

  const [locationFilter, setLocationFilter] = useState("all");
  const { user, isPro, isAuthenticated, authLoading, authStatus, handleLogin, handleLogout, setUser, setIsPro, checkAuth } = useAuth();

  const handleMicrosoftLogin = useCallback(() => {
    startOAuth(`${API_BASE}/api/auth/microsoft`);
  }, []);

  // Smart Auth: show login prompt for save operations
  const [showLoginPrompt, setShowLoginPrompt] = useState(false);
  const [pendingAction, setPendingAction] = useState(null);

  const intentRef = useRef(getInitialIntent());

  // ── View State ──
  const [currentView, setCurrentView] = useState(() => {
    if (intentRef.current.wantsBooking) return 'booking';
    try {
      // Check if we have a valid (non-expired) JWT token stored
      const token = safeStorage.getItem('calendai-jwt') || safeStorage.getItem('token');
      if (token && !isJwtExpired(token)) return 'dashboard';
      // Fallback to isLoggedIn flag for backward compatibility
      const isLoggedIn = safeStorage.getItem('calendai-isLoggedIn') === 'true';
      if (isLoggedIn) return 'dashboard';
      return 'landing';
    } catch { return 'landing'; }
  });
  // ?rsvp=<token>: a guest answering a known-time invite (no account needed).
  const [rsvpToken, setRsvpToken] = useState(() => {
    try {
      const token = new URLSearchParams(window.location.search).get('rsvp');
      return token && /^[A-Za-z0-9_-]{8,40}$/.test(token) ? token : null;
    } catch { return null; }
  });
  const [guestBookingId, setGuestBookingId] = useState(() => {
    const pathMatch = typeof window !== 'undefined' ? window.location.pathname.match(/^\/book\/(.+)$/) : null;
    if (pathMatch && pathMatch[1]) {
      return pathMatch[1];
    }
    const params = new URLSearchParams(window.location.search);
    const bookParam = params.get('book');
    if (bookParam && bookParam !== 'true' && bookParam !== '1') {
      return bookParam;
    }
    return null;
  });

  // While a drawer, sheet or modal is open, only it scrolls, never the page behind it.
  useEffect(() => {
    try { return installOverlayScrollLock(); } catch (e) { return undefined; }
  }, []);

  // ?business=1 comes from a tapped "new appointment" notification.
  useEffect(() => {
    if (!isAuthenticated) return;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('business') !== '1') return;
      params.delete('business');
      const rest = params.toString();
      window.history.replaceState({}, document.title, window.location.pathname + (rest ? `?${rest}` : ''));
      setShowProviderProfileEditor(true);
    } catch (e) {}
  }, [isAuthenticated]);

  // A course link opened before signing in: show its join screen once signed in.
  useEffect(() => {
    if (!isAuthenticated) return;
    const code = consumeCourseLink();
    if (code) setCoursesSheet(prev => prev || { code });
  }, [isAuthenticated]);


  // ?homework=1 comes from a tapped homework notification.
  useEffect(() => {
    if (!isAuthenticated) return;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('homework') !== '1') return;
      params.delete('homework');
      const rest = params.toString();
      window.history.replaceState({}, document.title, window.location.pathname + (rest ? `?${rest}` : ''));
      setCoursesSheet({});
    } catch (e) {}
  }, [isAuthenticated]);

  // ?mutual=1 comes from a tapped "a friend wants to find a time" notification.
  useEffect(() => {
    if (!isAuthenticated) return;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('mutual') !== '1') return;
      params.delete('mutual');
      const rest = params.toString();
      window.history.replaceState({}, document.title, window.location.pathname + (rest ? `?${rest}` : ''));
      setCurrentView('mutual');
    } catch (e) {}
  }, [isAuthenticated]);

  useEffect(() => {
    // Leave the landing page once signed in, but keep a booking link (?book=true) open.
    if (isAuthenticated) {
      setCurrentView(view => (view === 'landing' ? 'dashboard' : view));
    }
  }, [isAuthenticated]);

  // Keep the document's language and direction in step with the UI language
  // (screen readers, native controls and fixed elements depend on them).
  useEffect(() => {
    try {
      if (typeof document !== 'undefined') {
        document.documentElement.lang = lang;
        document.documentElement.dir = lang === 'he' ? 'rtl' : 'ltr';
      }
    } catch (e) {}
  }, [lang]);

  // ── Re-check view when user returns to the app (iOS visibility fix) ──
  useEffect(() => {
    const handleVisibility = () => {
      if (!document.hidden && !isAuthenticated) {
        // Check if we have a valid token that wasn't picked up yet
        try {
          const token = safeStorage.getItem('calendai-jwt') || safeStorage.getItem('token');
          if (token && !isJwtExpired(token)) {
            setCurrentView('dashboard');
          }
        } catch (e) {}
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleVisibility);
    };
  }, [isAuthenticated]);

  const [schedule, setSchedule] = useState({
    Sunday: [], Monday: [], Tuesday: [], Wednesday: [],
    Thursday: [], Friday: [], Saturday: [], Today: []
  });
  const scheduleHistoryRef = useRef([]);
  const [actionHistoryCount, setActionHistoryCount] = useState(0);

  const [expandedDays, setExpandedDays] = useState({});
  const [dayDetailModal, setDayDetailModal] = useState(null);
  const [showAlarmSettings, setShowAlarmSettings] = useState(false);
  
  // ── Calendar View State (day / weekly / monthly) ──
  const [calendarView, setCalendarView] = useState('day');
  const [dayOffset, setDayOffset] = useState(0); // 0 = today, 1 = tomorrow, -1 = yesterday

  function getInitialNotificationPerm() {
    try {
      if (typeof Notification !== 'undefined') return Notification.permission;
    } catch (e) {}
    return 'denied';
  }
  const [notificationPerm, setNotificationPerm] = useState(getInitialNotificationPerm);
  const [toasts, setToasts] = useState([]);
  const notifiedRemindersRef = useRef(new Set());

  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  // ── First-run guide: opens once for a new account, and again from the account menu ──
  const [showGuide, setShowGuide] = useState(false);
  const guideCheckedRef = useRef(null);
  useEffect(() => {
    if (!isAuthenticated || !user) return;
    const id = String(user._id || user.id || user.email || '');
    if (guideCheckedRef.current === id) return;
    if (!shouldAutoShowGuide(user)) return;
    // Let the home screen settle first. The user object is replaced when
    // /api/auth/me answers, which cancels this timer, so the check is marked
    // done only once the guide really opens (otherwise it never showed).
    const timer = setTimeout(() => {
      guideCheckedRef.current = id;
      setShowGuide(true);
    }, 900);
    return () => clearTimeout(timer);
  }, [isAuthenticated, user]);
  const closeGuide = () => {
    setShowGuide(false);
    markGuideDone(user);
  };

  const [guestUsageCount, setGuestUsageCount] = useState(() => {
    try {
      return parseInt(safeStorage.getItem(GUEST_COUNT_KEY) || '0', 10);
    } catch { return 0; }
  });
  const [showGuestLimitModal, setShowGuestLimitModal] = useState(false);
  const [showCreditsModal, setShowCreditsModal] = useState(false);
  // Store apps: Apple / Google in-app purchase sheet. null | 'menu' | 'out'
  const [iapSheet, setIapSheet] = useState(null);
  const [creditsError, setCreditsError] = useState("");
  const [checkoutLoading, setCheckoutLoading] = useState(false);

  // ── Advanced Options Toggle ──
  const [showAdvanced, setShowAdvanced] = useState(false);

  // ── Bottom Nav Active Tab ──
  const [navSheet, setNavSheet] = useState(null); // null | 'meet' | 'tools'
  const [drawerTab, setDrawerTab] = useState('settings');

  // Tasks sheet (write a task, ideas, join challenges) and the packages screen.
  const [showTasks, setShowTasks] = useState(false);
  const [showWeather, setShowWeather] = useState(false);
  const [showPlans, setShowPlans] = useState(false);

  const handleBuyCredits = useCallback(() => {
    // App Store / Play rules: digital purchases inside the store apps must use
    // Apple / Google billing, so the apps never open the web checkout.
    if (isNativeApp()) {
      if (!isIapAvailable()) return;
      if (!user) { setShowLoginPrompt(true); return; }
      setIapSheet('menu');
      return;
    }
    // The website first shows the packages and what each one gives.
    setShowPlans(true);
  }, [user, setShowLoginPrompt]);

  const startWebCheckout = useCallback(async (product = 'credits') => {
    if (isNativeApp()) return;
    if (!user) {
      setShowPlans(false);
      setShowLoginPrompt(true);
      return;
    }
    setCheckoutLoading(true);
    setError("");
    try {
      const token = safeStorage.getItem('token') || safeStorage.getItem('calendai-jwt');
      const res = await fetch(`${API_BASE}/api/payments/create-checkout`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ lang, product: product === 'pro' ? 'pro' : 'credits' }),
        credentials: "include"
      });
      const data = await readCheckoutResponse(res, lang);
      if (!res.ok) {
        throw new Error(data.error || (lang === 'he' ? 'שגיאה ביצירת דף התשלום.' : 'Failed to create checkout session.'));
      }
      if (data.url || data.paddle) {
        setShowPlans(false);
        await openCheckout(data.url, { onSuccess: notifyCreditsPurchased, provider: data.provider, paddle: data.paddle });
        setCheckoutLoading(false);
      } else {
        throw new Error('Invalid response from server.');
      }
    } catch (err) {
      console.error('Checkout error:', err);
      setShowPlans(false);
      setError(err.message);
      setCheckoutLoading(false);
    }
  }, [user, lang, setShowLoginPrompt, setError]);

  // Out of AI credits. The store apps (iOS/Android) must not point to a purchase,
  // so only the website mentions buying more.
  const showOutOfCredits = useCallback(() => {
    if (isIapAvailable() && user) {
      setIapSheet('out');
      return;
    }
    setCreditsError(isNativeApp()
      ? (lang === 'he' ? 'נגמרו לך הקרדיטים לפעולות AI.' : 'You have used all your AI credits.')
      : (lang === 'he' ? 'נגמרו לך הקרדיטים! אנא רכוש חבילת פעולות נוספת כדי להמשיך להשתמש ב-AI.' : 'You ran out of credits! Please purchase an additional action pack to continue using the AI.'));
    setShowCreditsModal(true);
  }, [lang, user]);

  const [showWizard, setShowWizard] = useState(false);
  const [showSendInvite, setShowSendInvite] = useState(false);
  const [showManualEvent, setShowManualEvent] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showPublicGoals, setShowPublicGoals] = useState(false);
  // "Create a challenge" from the search opens the challenges screen on its form.
  const [publicGoalsCreate, setPublicGoalsCreate] = useState(null); // null | { title }
  useEffect(() => {
    if (!showPublicGoals) setPublicGoalsCreate(null);
  }, [showPublicGoals]);
  const [showChallengeDetail, setShowChallengeDetail] = useState(false);
  const [selectedChallengeId, setSelectedChallengeId] = useState(null);
  // A challenge's community page (posts, everyone's completion %), from tasks, circles or search.
  const openChallengePage = useCallback((goalId) => {
    if (!goalId) return;
    setSelectedChallengeId(String(goalId));
    setShowChallengeDetail(true);
  }, []);
  // Lecturer courses and homework (components/Homework.jsx). A course link
  // (/c/<code>) opens the join screen, also before signing in.
  const [coursesSheet, setCoursesSheet] = useState(() => {
    const code = consumeCourseLink();
    return code ? { code } : null;
  }); // null | { code? }
  // Recurring community meetings (components/CommunityMeetings.jsx): a /m/<code> link
  // opens the join screen, a tapped notification (?meeting=<id>) opens the meeting.
  const [meetingsSheet, setMeetingsSheet] = useState(() => consumeMeetingLink()); // null | { code? , id? }
  const [homeworkDetail, setHomeworkDetail] = useState(null);
  const homework = useHomework(user);
  const openCourses = useCallback(() => setCoursesSheet({}), []);
  const [showProviderDirectory, setShowProviderDirectory] = useState(false);
  const [showProviderBooking, setShowProviderBooking] = useState(false);
  const [selectedProviderId, setSelectedProviderId] = useState(null);
  const [showProviderProfileEditor, setShowProviderProfileEditor] = useState(false);
  const [providerEditorTab, setProviderEditorTab] = useState(null);
  const [showExpenses, setShowExpenses] = useState(false);
  const [expensePrefill, setExpensePrefill] = useState(null);
  const [expenseSuggestions, setExpenseSuggestions] = useState([]);
  const [showJournal, setShowJournal] = useState(false);
  // Routines & shared challenges (components/Routines.jsx)
  const [routinesView, setRoutinesView] = useState(null); // null | 'today' | 'progress' | 'discover'
  const [routinesRefresh, setRoutinesRefresh] = useState(0);
  const [routinesOpenId, setRoutinesOpenId] = useState(null); // open this routine right away (back to workout)
  // Reminders (components/Reminders.jsx); ?reminders=1 comes from a tapped notification
  const [showReminders, setShowReminders] = useState(() => consumeRemindersParam());
  const [remindersRefresh, setRemindersRefresh] = useState(0);
  const [reminderList, setReminderList] = useState([]);
  const [sharedRoutineCode, setSharedRoutineCode] = useState(() => consumeSharedRoutineParam());
  // A shared routine link opens once the user is signed in.
  useEffect(() => {
    if (sharedRoutineCode && user) setRoutinesView(view => view || 'today');
  }, [sharedRoutineCode, user]);
  const [showMobileSearch, setShowMobileSearch] = useState(false);
  const closeMobileSearch = useCallback(() => setShowMobileSearch(false), []);

  const [installPrompt, setInstallPrompt] = useState(null);
  const [showPwaPopup, setShowPwaPopup] = useState(false);
  const [pwaDismissed, setPwaDismissed] = useState(() => {
    try { return safeStorage.getItem('calendai-pwa-dismissed') === 'true'; } catch { return false; }
  });

  const [showPwaBanner, setShowPwaBanner] = useState(false);
  const [pwaBannerDismissed, setPwaBannerDismissed] = useState(() => {
    try { return safeStorage.getItem('calendai-pwa-banner-dismissed') === 'true'; } catch { return false; }
  });

  const [showEmailAuth, setShowEmailAuth] = useState(false);
  const [authMode, setAuthMode] = useState('login');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [showAuthPassword, setShowAuthPassword] = useState(false);
  const [authName, setAuthName] = useState('');
  const [authAcceptTerms, setAuthAcceptTerms] = useState(false);
  const [emailAuthLoading, setEmailAuthLoading] = useState(false);
  const [authError, setAuthError] = useState('');
  const [appleLoginBusy, setAppleLoginBusy] = useState(false);
  const [appleLoginError, setAppleLoginError] = useState('');


  const [profileLocation, setProfileLocation] = useState(() => {
    try { return safeStorage.getItem('calendai-profile-location') || 'none'; } catch { return 'none'; }
  });
  // The preset sent to the server (working hours). The time zone itself always
  // travels with every request (see utils/authFetch.js), so users outside the
  // four presets still get their own "today" and Google Calendar times.
  const selectedLocation = profileLocation !== 'none'
    ? profileLocation
    : (presetLocationForTimeZone(selectedTimezone) || 'jerusalem');
  const timezoneOptions = TIMEZONE_OPTIONS.some(tz => tz.value === selectedTimezone)
    ? TIMEZONE_OPTIONS
    : [{ value: selectedTimezone, label: `${selectedTimezone.replace(/_/g, ' ')} (${formatUtcOffset(selectedTimezone)})` }, ...TIMEZONE_OPTIONS];


  const incrementGuestUsage = useCallback(() => {
    setGuestUsageCount(prev => {
      const next = prev + 1;
      safeStorage.setItem(GUEST_COUNT_KEY, String(next));
      return next;
    });
  }, []);

  const saveGuestTempData = useCallback((actionType, data) => {
    try {
      const existing = JSON.parse(safeStorage.getItem(GUEST_DATA_KEY) || '[]');
      existing.push({ type: actionType, data, timestamp: Date.now() });
      safeStorage.setItem(GUEST_DATA_KEY, JSON.stringify(existing));
    } catch (e) {}
  }, []);

  const checkGuestActionLimit = useCallback(() => {
    if (user) return true;
    if (guestUsageCount < GUEST_MAX_ACTIONS) return true;
    setShowGuestLimitModal(true);
    return false;
  }, [user, guestUsageCount]);

  const syncGuestDataToBackend = useCallback(async () => {
    try {
      const raw = safeStorage.getItem(GUEST_DATA_KEY);
      if (!raw) return;
      const guestData = JSON.parse(raw);
      if (!Array.isArray(guestData) || guestData.length === 0) return;
      for (const entry of guestData) {
        if (entry.type === 'parse' && entry.data?.text) {
          await fetch(`${API_BASE}/api/parse-schedule`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...getAuthHeaders() },
            body: JSON.stringify({
              text: entry.data.text,
              ...(entry.data.recurrence && { recurrence: entry.data.recurrence }),
              location: entry.data.location || 'jerusalem'
            }),
            credentials: "include"
          });
        }
      }
      safeStorage.removeItem(GUEST_DATA_KEY);
      safeStorage.removeItem(GUEST_COUNT_KEY);
      setGuestUsageCount(0);
    } catch (e) {
      console.error('Failed to sync guest data:', e);
    }
  }, []);

  const handleShareApp = useCallback(async () => {
    const shareUrl = 'https://www.calendai.org/';
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'CalendAI',
          text: t.shareAppDesc || 'CalendAI - העוזר החכם שלך לניהול הזמן',
          url: shareUrl,
        });
      } catch (e) {
        if (e.name !== 'AbortError') {
          copyToClipboardFallback(shareUrl);
        }
      }
    } else {
      copyToClipboardFallback(shareUrl);
    }
  }, []);

  function copyToClipboardFallback(text) {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(() => {
        setSuccess(t.shareLinkCopied || 'הקישור הועתק!');
      }).catch(() => {
        const textArea = document.createElement('textarea');
        textArea.value = text;
        document.body.appendChild(textArea);
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
        setSuccess(t.shareLinkCopied || 'הקישור הועתק!');
      });
    } else {
      const textArea = document.createElement('textarea');
      textArea.value = text;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
      setSuccess(t.shareLinkCopied || 'הקישור הועתק!');
    }
  }

  // ── Shabbat Mode ──
  // Shabbat follows the user's own location (time zone / GPS), not Jerusalem.
  const [showShabbatOverlay, setShowShabbatOverlay] = useState(() => isShabbatNowAtUser());

  useEffect(() => {
    const checkShabbat = () => {
      setShowShabbatOverlay(isShabbatNowAtUser());
    };
    checkShabbat();
    loadShabbatClosureSetting().then(checkShabbat);
    const interval = setInterval(checkShabbat, 60000);
    return () => clearInterval(interval);
  }, [selectedTimezone]);

  const handleParseOriginalRef = useRef(null);

  const handleLoginRequired = useCallback((action) => {
    // A valid saved login counts even while the user profile is still loading
    // (e.g. right after opening the app); the server has the final say.
    if (!user && !hasValidJwt()) {
      setPendingAction(action);
      setShowLoginPrompt(true);
      return true;
    }
    return false;
  }, [user]);

  useEffect(() => {
    const handler = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
      if (!isStandalone() && !pwaDismissed) {
        setShowPwaPopup(true);
      }
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, [pwaDismissed]);

  useEffect(() => {
    // Without a browser install prompt, the popup only has content (manual
    // steps) on iOS; elsewhere it would open empty.
    if (!isStandalone() && !pwaDismissed && !installPrompt && (isIosSafari() || isIosNonSafari())) {
      const timer = setTimeout(() => {
        setShowPwaPopup(true);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [pwaDismissed, installPrompt]);

  useEffect(() => {
    if (isStandalone()) {
      setShowPwaPopup(false);
    }
  }, []);

  useEffect(() => {
    if (!isStandalone() && !pwaBannerDismissed) {
      const timer = setTimeout(() => {
        setShowPwaBanner(true);
      }, 60000);
      return () => clearTimeout(timer);
    }
  }, [pwaBannerDismissed]);

  const handleInstallClick = async () => {
    if (installPrompt) {
      installPrompt.prompt();
      const result = await installPrompt.userChoice;
      if (result.outcome === 'accepted') {
        setInstallPrompt(null);
        setShowPwaPopup(false);
        setShowPwaBanner(false);
      }
    }
  };

  const handleDismissPwa = () => {
    setShowPwaPopup(false);
    setPwaDismissed(true);
    safeStorage.setItem('calendai-pwa-dismissed', 'true');
  };

  const handleDismissPwaBanner = () => {
    setShowPwaBanner(false);
    setPwaBannerDismissed(true);
    safeStorage.setItem('calendai-pwa-banner-dismissed', 'true');
  };

  // Bumped on every schedule change, so a background refresh that started
  // before a local edit never overwrites that edit with older server data.
  const scheduleVersionRef = useRef(0);
  useEffect(() => { scheduleVersionRef.current += 1; }, [schedule]);

  const fetchSchedule = useCallback(async ({ background = false } = {}) => {
    const startedAt = scheduleVersionRef.current;
    try {
      const res = await fetch(`${API_BASE}/api/schedule`, { credentials: "include", headers: getAuthHeaders(), cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (!data.schedule) return;
        if (background && scheduleVersionRef.current !== startedAt) return;
        // Same data: keep the old object so nothing re-renders or reloads.
        setSchedule(prev => (sameData(prev, data.schedule) ? prev : data.schedule));
      }
    } catch (err) {
      if (!background) console.error("Failed to fetch schedule:", err);
    }
  }, []);

  // Joining, leaving or changing a meeting changes the calendar: reload it.
  useEffect(() => {
    const reload = () => fetchSchedule({ background: true });
    window.addEventListener(MEETINGS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(MEETINGS_CHANGED_EVENT, reload);
  }, [fetchSchedule]);

  // A meeting link opened before signing in, or a tapped meeting notification.
  useEffect(() => {
    if (!isAuthenticated) return;
    const link = consumeMeetingLink();
    if (link) setMeetingsSheet(prev => prev || link);
  }, [isAuthenticated]);

  // Changes made in another browser or device on the same account show up here
  // when this tab comes back into view, and every minute while it is open.
  const signedIn = Boolean(user);
  useEffect(() => {
    if (!signedIn) return undefined;
    return startLiveSync(() => {
      fetchSchedule({ background: true });
      notifyTasksChanged({ background: true });
    });
  }, [signedIn, fetchSchedule]);

  const refreshUserCredits = useCallback(async () => {
    if (!user) return;
    try {
      const token = safeStorage.getItem('token') || safeStorage.getItem('calendai-jwt');
      const res = await fetch(`${API_BASE}/api/auth/me?t=${Date.now()}`, {
        credentials: "include",
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (res.ok) {
        const data = await res.json();
        if (data.user) {
          const normalizedUser = normalizeUserCredits(data.user);
          setUser(normalizedUser);
          if (setIsPro) setIsPro(data.user?.isPro === true || data.user?.isPro === 'true');
          try { safeStorage.setItem('calendai-user', JSON.stringify(normalizedUser)); } catch (e) {}
        }
      }
    } catch (e) {
      console.warn("Failed to refresh user credits:", e);
    }
  }, [user, setUser, setIsPro]);

  // ── After a purchase (overlay success event or return from the checkout redirect),
  // refresh credits a few times: the Lemon Squeezy webhook can land a few seconds later.
  // A ref keeps the timers alive when `user` (and so refreshUserCredits) changes mid-refresh.
  const refreshUserCreditsRef = useRef(refreshUserCredits);
  refreshUserCreditsRef.current = refreshUserCredits;
  const hasUser = Boolean(user);
  useEffect(() => {
    if (!hasUser) return undefined;
    // Timers are deliberately not cleared on cleanup: a late credits refresh is
    // harmless, and clearing would drop it (StrictMode re-runs effects once).
    const refreshSoon = () => {
      [0, 3000, 8000].forEach(delay => setTimeout(() => refreshUserCreditsRef.current(), delay));
    };
    if (consumePaymentSuccessParam()) refreshSoon();
    window.addEventListener(CREDITS_PURCHASED_EVENT, refreshSoon);
    return () => window.removeEventListener(CREDITS_PURCHASED_EVENT, refreshSoon);
  }, [hasUser]);

  // ── Friend invite (?invite=CODE): once signed in, redeem the free Pro month ──
  const [friendGift, setFriendGift] = useState(null);
  // The store apps never show or redeem Pro gifts or promotions (App Store 3.1.1).
  const promoActive = usePromoActive() && !isNativeApp();
  const friendUserId = user?._id || user?.id || '';
  useEffect(() => {
    if (!isAuthenticated || !friendUserId || isNativeApp()) return undefined;
    let cancelled = false;
    try { captureInviteFromUrl(); } catch (e) {}
    const showGift = (result) => {
      if (cancelled || !result) return;
      setFriendGift(friendInviteMessage(result, lang));
      if (result.ok) [0, 2500].forEach(delay => setTimeout(() => refreshUserCreditsRef.current(), delay));
    };
    redeemPendingInvite().then(result => {
      if (result) return showGift(result);
      // No personal link: a brand-new Google/Apple account may get the open promotion's month.
      return claimPromoOnce(String(friendUserId)).then(promo => showGift(promo));
    }).catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, friendUserId]);

  // A meeting the guest confirmed before signing in (utils/pendingMeeting): add it to the calendar now.
  useEffect(() => {
    if (!isAuthenticated || !friendUserId) return undefined;
    let cancelled = false;
    importPendingMeeting().then(result => {
      if (cancelled || !result || !result.ok) return;
      fetchSchedule();
      if (result.added) setSuccess(lang === 'he' ? 'הפגישה נוספה ליומן שלך, ונזכיר לך לפניה 📅' : 'The meeting was added to your calendar, and we will remind you before it 📅');
    }).catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, friendUserId]);

  const saveScheduleState = useCallback(() => {
    scheduleHistoryRef.current.push(JSON.parse(JSON.stringify(schedule)));
    setActionHistoryCount(prev => prev + 1);
  }, [schedule]);

  useEffect(() => {
    let pingInterval;
    const startPing = () => {
      pingInterval = setInterval(() => {
        fetch(`${API_BASE}/api/health`, { method: 'GET', cache: 'no-store' })
          .catch(() => {});
      }, 5 * 60 * 1000);
    };
    const stopPing = () => {
      if (pingInterval) clearInterval(pingInterval);
    };
    startPing();
    const handleVisibility = () => {
      if (document.hidden) {
        stopPing();
      } else {
        startPing();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      stopPing();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  const handleBookingConfirm = useCallback(async (bookingData) => {
    if (handleLoginRequired('booking')) return;
    if (!checkGuestActionLimit()) return;
    saveScheduleState();
    const { day, slots, guestName, duration } = bookingData;
    try {
      let firstSlotTime = '';
      for (const slot of slots) {
        const totalStartMinutes = slot.hour * 60 + slot.minute;
        const totalEndMinutes = totalStartMinutes + duration;
        const endHour24 = Math.floor(totalEndMinutes / 60) % 24;
        const endMin = totalEndMinutes % 60;
        const startH12 = slot.hour % 12 || 12;
        const startAmpm = slot.hour >= 12 ? 'PM' : 'AM';
        const endH12 = endHour24 % 12 || 12;
        const endAmpm = endHour24 >= 12 ? 'PM' : 'AM';
        const startTime = `${String(startH12).padStart(2, '0')}:${String(slot.minute).padStart(2, '0')} ${startAmpm}`;
        const endTime = `${String(endH12).padStart(2, '0')}:${String(endMin).padStart(2, '0')} ${endAmpm}`;
        if (!firstSlotTime) firstSlotTime = startTime;
        if (user) {
          const res = await fetch(`${API_BASE}/api/schedule/add-to-free-slot`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...getAuthHeaders() },
            body: JSON.stringify({
              day: day,
              startTime,
              endTime,
              title: `פגישה עם ${guestName}`,
              recurrence: 'once',
              location: selectedLocation
            }),
            credentials: "include"
          });
          if (!res.ok) throw new Error('Failed to book slot');
        } else {
          setSchedule(prev => {
            const updated = { ...prev };
            const dayEvents = updated[day] || [];
            updated[day] = [...dayEvents, {
              title: `פגישה עם ${guestName}`,
              startTime,
              endTime,
              recurrence: 'once',
              location: selectedLocation
            }];
            return updated;
          });
        }
      }
      if (user) {
        await fetchSchedule();
      }
      setSuccess(t.bookingConfirmation);
      if (!user) {
        incrementGuestUsage();
        saveGuestTempData('booking', { day, slots, guestName, duration, location: selectedLocation });
      }
      const toastId = Date.now();
      const meetingTime = firstSlotTime || '';
      const toastMessage = t.bookingToastMessage
        .replace('{guestName}', guestName || '')
        .replace('{meetingTime}', meetingTime);
      setToasts(prev => [...prev, {
        id: toastId,
        title: t.bookingToastTitle,
        message: toastMessage
      }]);
      setTimeout(() => {
        setToasts(prev => prev.filter(t => t.id !== toastId));
      }, 8000);
    } catch (err) {
      setError(err.message);
    }
  }, [schedule, selectedLocation, fetchSchedule, t, handleLoginRequired, checkGuestActionLimit, user, incrementGuestUsage, saveGuestTempData]);

  const toggleLanguage = () => {
    const currentIndex = LANGUAGE_CYCLE.indexOf(lang);
    const nextIndex = (currentIndex + 1) % LANGUAGE_CYCLE.length;
    const newLang = LANGUAGE_CYCLE[nextIndex];
    setLang(newLang);
    safeStorage.setItem('calendai-lang', newLang);
  };

  const handleTimezoneChange = (newTimezone) => {
    setUserTimeZone(newTimezone);
    setSelectedTimezone(getUserTimeZone());
  };

  const requestNotificationPermission = useCallback(async () => {
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === "default") {
        const perm = await Notification.requestPermission();
        setNotificationPerm(perm);
      }
    } catch (e) {}
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => requestNotificationPermission(), 3000);
    return () => clearTimeout(timer);
  }, [requestNotificationPermission]);

  useEffect(() => {
    const interval = setInterval(() => {
      const now = new Date();
      const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      const todayName = dayNames[now.getDay()];
      const todayEvents = eventsOnDate([
        ...(schedule['Today'] || []),
        ...(schedule[todayName] || [])
      ], now);
      for (const event of todayEvents) {
        const reminderMin = event.reminderMinutesBefore;
        if (!reminderMin || reminderMin <= 0) continue;
        const timeMatch = event.startTime?.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
        if (!timeMatch) continue;
        let eventHour = parseInt(timeMatch[1], 10);
        const eventMin = parseInt(timeMatch[2], 10);
        const isPM = timeMatch[3].toUpperCase() === 'PM';
        if (isPM && eventHour !== 12) eventHour += 12;
        if (!isPM && eventHour === 12) eventHour = 0;
        const eventDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), eventHour, eventMin, 0);
        const alertTime = new Date(eventDate.getTime() - reminderMin * 60000);
        const timeDiff = now.getTime() - alertTime.getTime();
        if (timeDiff >= 0 && timeDiff < 31000) {
          const reminderKey = `${event.title}_${todayName}_${reminderMin}_${event.startTime}`;
          if (!notifiedRemindersRef.current.has(reminderKey)) {
            notifiedRemindersRef.current.add(reminderKey);
            if (notificationPerm === "granted") {
              try {
                new Notification(t.reminderTitle, {
                  body: `📅 ${event.title} ${t.reminderStartsIn} ${reminderMin} ${t.reminderMinutes}`,
                  icon: "/icon.svg"
                });
              } catch (e) {}
            }
            playNotificationSound();
            const toastId = Date.now();
            setToasts(prev => [...prev, {
              id: toastId,
              title: event.title,
              message: `${t.reminderStartsIn} ${reminderMin} ${t.reminderMinutes} (${event.startTime})`
            }]);
            setTimeout(() => {
              setToasts(prev => prev.filter(t => t.id !== toastId));
            }, 8000);
          }
        }
      }
    }, 30000);
    return () => clearInterval(interval);
  }, [schedule, notificationPerm, lang]);

  useEffect(() => { fetchSchedule(); }, [fetchSchedule]);

  const handleToggleListening = useCallback(() => {
    if (isListening) {
      if (recognitionRef.current) {
        try { recognitionRef.current.stop(); } catch (e) {}
      }
      setIsListening(false);
      return;
    }
    try {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRecognition) return;
      const recognition = new SpeechRecognition();
      recognitionRef.current = recognition;
      recognition.lang = lang === 'he' ? 'he-IL' : 'en-US';
      recognition.continuous = false;
      // Interim results let the user see their words appear while they speak.
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      const baseText = inputTextRef.current ? `${inputTextRef.current.trim()} ` : '';
      recognition.onstart = () => { setIsListening(true); setError(''); };
      recognition.onresult = (event) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }
        setInputText(`${baseText}${transcript}`.trimStart());
      };
      recognition.onerror = (event) => {
        console.warn('Speech recognition error:', event.error);
        setIsListening(false);
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setError(lang === 'he'
            ? 'אין גישה למיקרופון. אפשרו גישה למיקרופון בהגדרות הדפדפן ונסו שוב.'
            : 'Microphone access is blocked. Allow microphone access in your browser settings and try again.');
        } else if (event.error === 'no-speech') {
          setError(lang === 'he' ? 'לא שמענו כלום. נסו שוב ודברו קרוב למיקרופון.' : "We didn't hear anything. Try again and speak close to the mic.");
        }
      };
      recognition.onend = () => { setIsListening(false); };
      recognition.start();
    } catch (e) {
      console.warn('Speech recognition failed:', e);
      setIsListening(false);
    }
  }, [isListening, lang]);

  const handleUndo = async () => {
    if (scheduleHistoryRef.current.length === 0) return;
    const previousSchedule = scheduleHistoryRef.current.pop();
    setActionHistoryCount(prev => prev - 1);
    setSchedule(previousSchedule);
    try {
      await fetch(`${API_BASE}/api/schedule`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ schedule: previousSchedule }),
        credentials: "include"
      });
      const toastId = Date.now();
      setToasts(prev => [...prev, {
        id: toastId,
        title: t.undoToast || 'Undo successful',
        message: ''
      }]);
      setTimeout(() => {
        setToasts(prev => prev.filter(t => t.id !== toastId));
      }, 4000);
    } catch (err) {
      console.error("Undo sync failed:", err);
    }
  };

  const handleSlotClick = (day, slot) => {
    const [hour, minute] = slot.split(':').map(Number);
    const pad = (n) => String(n).padStart(2, '0');
    const nextHour = (hour + 1) % 24;
    const DAY_KEYS = { Sunday: 'daySunday', Monday: 'dayMonday', Tuesday: 'dayTuesday', Wednesday: 'dayWednesday', Thursday: 'dayThursday', Friday: 'dayFriday', Saturday: 'daySaturday' };
    const dayName = (DAY_KEYS[day] && t[DAY_KEYS[day]]) || day;
    let text;
    if (lang === 'he') {
      // "ביום שני 20:00-21:00" (the day name already starts with "יום").
      text = `ב${dayName} ${pad(hour)}:${pad(minute)}-${pad(nextHour)}:${pad(minute)} `;
    } else {
      const hour12 = hour % 12 || 12;
      const ampm = hour >= 12 ? 'PM' : 'AM';
      const nextHour12 = nextHour % 12 || 12;
      const nextAmpm = nextHour >= 12 ? 'PM' : 'AM';
      text = `${t.slotClickPrefix} ${dayName} ${t.slotClickFrom}${pad(hour12)}:${pad(minute)} ${ampm} ${t.slotClickUntil} ${pad(nextHour12)}:${pad(minute)} ${nextAmpm} `;
    }
    autoFilledInputRef.current = text;
    setInputText(text);
    const ta = document.querySelector('textarea');
    if (ta) ta.focus();
  };

  // Images attached to the composer (up to MAX_COMPOSER_IMAGES). They are sent
  // together with the typed text as one AI request when the user presses send.
  const MAX_COMPOSER_IMAGES = 10;
  const [selectedImages, setSelectedImages] = useState([]); // [{ id, file, preview }]
  const [imageParsing, setImageParsing] = useState(false);

  const handleImageSelect = async (e) => {
    const picked = Array.from(e.target.files || []).filter(f => !f.type || f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name || ''));
    // Reset so picking the same photo again still fires onChange.
    if (e.target) e.target.value = '';
    if (picked.length === 0) return;
    const room = MAX_COMPOSER_IMAGES - selectedImages.length;
    if (room <= 0) {
      setError(t.tooManyImages || `אפשר לצרף עד ${MAX_COMPOSER_IMAGES} תמונות.`);
      return;
    }
    if (picked.length > room) {
      setError(t.tooManyImages || `אפשר לצרף עד ${MAX_COMPOSER_IMAGES} תמונות.`);
    } else {
      setError("");
    }
    const prepared = await Promise.all(picked.slice(0, room).map(prepareImageForUpload));
    const items = prepared.map((file, i) => ({
      id: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      preview: (() => { try { return URL.createObjectURL(file); } catch (err) { return ''; } })(),
    }));
    setSelectedImages(prev => [...prev, ...items].slice(0, MAX_COMPOSER_IMAGES));
  };

  const revokePreviews = (list) => {
    list.forEach(img => { try { if (img.preview) URL.revokeObjectURL(img.preview); } catch (err) {} });
  };

  const handleRemoveImage = (id) => {
    setSelectedImages(prev => {
      const gone = prev.filter(img => img.id === id);
      revokePreviews(gone);
      return prev.filter(img => img.id !== id);
    });
  };

  const clearSelectedImages = () => {
    setSelectedImages(prev => { revokePreviews(prev); return []; });
    if (imageInputRef.current) imageInputRef.current.value = '';
  };

  const handleParseImage = async () => {
    if (selectedImages.length === 0 || imageParsing) return;
    if (showShabbatOverlay) {
      setError(t.shabbatBlockError || 'לא ניתן לתזמן פעילויות בשבת. נחזור לפעילות בצאת השבת.');
      return;
    }
    if (handleLoginRequired('parse')) return;
    if (!checkGuestActionLimit()) return;
    saveScheduleState();
    setImageParsing(true);
    setError("");
    setSuccess("");
    setParseRetryable(false);
    try {
      const formData = new FormData();
      selectedImages.forEach(img => formData.append('images', img.file, img.file.name || 'image.jpg'));
      const note = inputText.trim();
      if (note) formData.append('note', note);
      const token = safeStorage.getItem('token') || safeStorage.getItem('calendai-jwt');
      const res = await fetch(`${API_BASE}/api/parse-image`, {
        method: "POST",
        headers: token ? { 'Authorization': `Bearer ${token}` } : {},
        body: formData,
        credentials: "include"
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 402) {
        showOutOfCredits();
        return;
      }
      if (!res.ok) {
        if (data.isBlocked && data.blockedMessage) throw new Error(data.blockedMessage);
        if (data.error) throw new Error(data.error);
        else throw new Error(t.failedRequest + " " + res.status);
      }
      setSuccess(data.replyMessage || `${t.successAdded} ${data.count || 0} ${t.successEvents}`);
      // Sent: clear the images and the note that went with them.
      clearSelectedImages();
      if (note) {
        setInputText("");
        try { safeStorage.removeItem(INPUT_DRAFT_KEY); } catch (e) {}
      }
      if (data.aiCredits !== undefined) {
        setUser(prev => prev ? { ...prev, aiCredits: data.aiCredits } : prev);
      }
      await fetchSchedule();
    } catch (err) {
      // Images and text stay in the composer so the user can try again.
      setError(err.message);
    } finally {
      setImageParsing(false);
    }
  };

  const imageInputRef = useRef(null);

  const applyCreditsFromResponse = (data) => {
    if (data.aiCredits !== undefined && data.aiCredits !== null) {
      const normalizedCredits = normalizeCredits(data.aiCredits);
      setUser(prev => prev ? { ...prev, aiCredits: normalizedCredits } : prev);
      try {
        const stored = JSON.parse(safeStorage.getItem('calendai-user') || 'null');
        if (stored) {
          stored.aiCredits = normalizedCredits;
          safeStorage.setItem('calendai-user', JSON.stringify(stored));
        }
      } catch (e) {}
    } else {
      refreshUserCredits();
    }
  };

  // Shows the result of a save (events, reminders, overlaps, expense ideas).
  // Google Calendar sync happens on the server as part of the save.
  const applySavedParseResult = async (data) => {
    if (data.conflicts?.length > 0) setConflicts(data.conflicts);
    else setConflicts([]);
    if (data.suggestedExpenses?.length > 0) setExpenseSuggestions(data.suggestedExpenses);
    if (data.reminders?.length > 0) setRemindersRefresh(n => n + 1);
    await fetchSchedule();
    setSuccess(data.replyMessage || `${t.successAdded} ${data.events?.length || 0} ${t.successEvents}`);
  };

  // Keep the unsent request in storage (see INPUT_DRAFT_KEY).
  useEffect(() => {
    try {
      const draft = inputText || pendingInputRef.current;
      if (draft && draft !== autoFilledInputRef.current) safeStorage.setItem(INPUT_DRAFT_KEY, JSON.stringify({ text: draft, at: Date.now() }));
      else safeStorage.removeItem(INPUT_DRAFT_KEY);
    } catch (e) {}
  }, [inputText, loading, parsePreview]);

  useEffect(() => {
    if (!error) setParseRetryable(false);
  }, [error]);

  useEffect(() => { parsePreviewRef.current = parsePreview; }, [parsePreview]);
  useEffect(() => { previewSavingRef.current = previewSaving; }, [previewSaving]);

  // Leaving the app before approving: after a few seconds the server saves what the AI
  // proposed (plain additions only) and sends "I scheduled ... for you". Coming back
  // within that time cancels it; later, the app shows what was saved.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onChange = () => {
      try {
        if (document.visibilityState === 'hidden') {
          if (leftWithParseRef.current || previewSavingRef.current || getAskBeforeSave()) return;
          const preview = parsePreviewRef.current;
          const inflight = inflightParseRef.current;
          if (preview && preview.items?.length) {
            leftWithParseRef.current = true;
            reportLeaving({
              request: { text: preview.text, location: selectedLocation, eventType: DEFAULT_EVENT_TYPE, duration: DEFAULT_DURATION },
              items: preview.items, edited: preview.edited, lang, headers: getAuthHeaders()
            });
          } else if (inflight) {
            leftWithParseRef.current = true;
            reportLeaving({ request: inflight, lang, headers: getAuthHeaders() });
          }
        } else if (document.visibilityState === 'visible' && leftWithParseRef.current) {
          leftWithParseRef.current = false;
          const check = reportBack(getAuthHeaders()).then(async ({ saved }) => {
            if (saved) {
              clearInputDraft();
              setParsePreview(null);
              setConflicts([]);
              setRemindersRefresh(n => n + 1);
              await fetchSchedule();
              setSuccess('');
              setSavedCard({
                items: (saved.input || []).map(toPreviewItem), text: '', edited: true,
                savedEvents: saved.savedEvents || [], reminderIds: saved.reminderIds || []
              });
            }
            return { saved };
          });
          backgroundCheckRef.current = check;
        }
      } catch (e) {}
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  });

  const clearInputDraft = () => {
    pendingInputRef.current = "";
    try { safeStorage.removeItem(INPUT_DRAFT_KEY); } catch (e) {}
  };

  const handleParse = async () => {
    if (selectedImages.length > 0) return handleParseImage();
    if (!inputText.trim()) return;
    if (showShabbatOverlay) {
      setError(t.shabbatBlockError || 'לא ניתן לתזמן פעילויות בשבת. נחזור לפעילות בצאת השבת.');
      return;
    }
    if (handleLoginRequired('parse')) return;
    if (!checkGuestActionLimit()) return;
    // Clear input immediately and reset button state for responsive UX.
    // Keep the submitted text so a failed request can put it back.
    const submittedText = inputText;
    const restoreInput = () => {
      pendingInputRef.current = "";
      setInputText(prev => prev || submittedText);
    };
    pendingInputRef.current = submittedText;
    try { safeStorage.setItem(INPUT_DRAFT_KEY, JSON.stringify({ text: submittedText, at: Date.now() })); } catch (e) {}
    setInputText("");
    setLoading(true);
    setParseRetryable(false);
    setError("");
    setSuccess("");
    setParsePreview(null);
    setSavedCard(null);
    setHoursCard(null);
    setCancelPreview(null);
    const noCancel = noCancelRef.current;
    noCancelRef.current = false;
    backgroundCheckRef.current = null;
    leftWithParseRef.current = false;
    inflightParseRef.current = { text: submittedText, location: selectedLocation, eventType: DEFAULT_EVENT_TYPE, duration: DEFAULT_DURATION };
    const startedAt = Date.now();
    let stage = 'send';
    let httpStatus = '';
    try {
      const sendParse = () => fetch(`${API_BASE}/api/parse-schedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ text: submittedText, location: selectedLocation, eventType: DEFAULT_EVENT_TYPE, duration: DEFAULT_DURATION, preview: true, ...(noCancel ? { noCancel: true } : {}) }),
        credentials: "include"
      });
      let res;
      try {
        res = await sendParse();
      } catch (networkErr) {
        // The phone dropped the answer (e.g. "Load failed" on iOS, or the
        // phone was locked while the AI was working). Ask once more, after the
        // app is back on screen: if the server already answered, it resends
        // that preview free.
        reportClientError({ where: 'parse', stage: 'send-retry', error: networkErr, elapsedMs: Date.now() - startedAt });
        await waitUntilVisible();
        await new Promise(resolve => setTimeout(resolve, 1200));
        res = await sendParse();
      }
      httpStatus = res.status;
      stage = 'read';
      if (!res.ok) {
        restoreInput();
        const errorData = await res.json().catch(() => ({}));
        if (errorData.isBlocked === true) {
          setError(errorData.blockedMessage || errorData.replyMessage || t.shabbatBlockError);
          return;
        }
        if (res.status === 409 && errorData.hasConflict === true) {
          setError(errorData.conflictMessage || errorData.replyMessage || 'יש כבר פעילות בזמן הזה. האם להוסיף בכל זאת או לקבוע לזמן אחר?');
          return;
        }
        if (res.status === 401) {
          // Session/token no longer valid: AI actions require a logged-in account.
          setShowLoginPrompt(true);
          return;
        }
        if (res.status === 402) {
          showOutOfCredits();
          return;
        }
        // Busy AI, server waking up or a gateway error: the text is back in
        // the box and the same request can simply be sent again.
        if (errorData.retryable === true || res.status === 429 || res.status >= 500) {
          reportClientError({ where: 'parse', stage: 'status', status: res.status, error: errorData.error || '', elapsedMs: Date.now() - startedAt });
          setParseRetryable(true);
          setError(errorData.retryable === true && errorData.error
            ? errorData.error
            : (t.requestFailedRetry || `${t.failedRequest} ${res.status}`));
          return;
        }
        stage = 'server';
        throw new Error(errorData.error || `${t.failedRequest} ${res.status}`);
      }
      const data = await res.json();
      stage = 'show';
      applyCreditsFromResponse(data);
      // The server already saved this proposal while we were away: do not show it again.
      if (backgroundCheckRef.current) {
        const back = await backgroundCheckRef.current;
        if (back && back.saved) return;
      }
      if (data.businessHours) {
        // Opening/closing the business's booking hours: confirm on a card.
        if (data.businessHours.action === 'ask') restoreInput();
        else clearInputDraft();
        setConflicts([]);
        setHoursCard({ change: data.businessHours, text: submittedText, slug: data.slug || null });
        return;
      }
      if (data.cancelPreview && Array.isArray(data.items) && data.items.length) {
        setConflicts([]);
        setCancelPreview({ mode: data.mode, scope: data.scope, items: data.items, selected: data.items.map(() => true), text: submittedText });
        return;
      }
      if (!data.preview) {
        // Server without preview support saved directly.
        clearInputDraft();
        saveScheduleState();
        await applySavedParseResult(data);
        return;
      }
      const items = (data.events || []).map(toPreviewItem);
      if (items.length === 0) {
        restoreInput();
        setError(t.previewEmpty || data.replyMessage || t.failedRequest);
        return;
      }
      setConflicts([]);
      // Plain additions are saved right away and shown as "I scheduled ..." with a fix
      // button. Anything that overlaps an existing activity still waits for approval.
      if (!getAskBeforeSave() && items.every(item => !item.conflicts.length) && await autoSaveItems(items, submittedText)) return;
      setParsePreview({ items, text: submittedText, replyMessage: data.replyMessage, edited: false });
    } catch (err) {
      restoreInput();
      if (stage !== 'server') reportClientError({ where: 'parse', stage, status: httpStatus, error: err, elapsedMs: Date.now() - startedAt });
      if (stage === 'send' && err instanceof TypeError) {
        // fetch() itself failed twice: no connection, or the server is unreachable.
        setParseRetryable(true);
        setError(t.requestFailedRetry || err.message);
      } else if (stage === 'read' || stage === 'show') {
        // The answer arrived but could not be read or shown. Trying again
        // gets the same preview back from the server, free.
        setParseRetryable(true);
        setError(t.requestFailedRetry || err.message);
      } else {
        setError(err.message);
      }
    } finally {
      inflightParseRef.current = null;
      setLoading(false);
    }
  };

  // Saves a clean proposal without asking. Returns false when it could not (the card is shown instead).
  const autoSaveItems = async (items, text) => {
    try {
      const events = items.map(({ key, conflicts: _conflicts, ...ev }) => ev);
      const res = await fetch(`${API_BASE}/api/parse-schedule/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ events, text, edited: false, location: selectedLocation }),
        credentials: "include"
      });
      if (!res.ok) return false;
      const data = await res.json();
      clearInputDraft();
      saveScheduleState();
      if (data.suggestedExpenses?.length > 0) setExpenseSuggestions(data.suggestedExpenses);
      if (data.reminders?.length > 0) setRemindersRefresh(n => n + 1);
      await fetchSchedule();
      setSavedCard({
        items, text, edited: false,
        savedEvents: data.events || [], reminderIds: (data.reminders || []).map(r => r && r.id).filter(Boolean)
      });
      return true;
    } catch (e) {
      return false;
    }
  };

  // "Fix": take back what was just saved and open it as an editable proposal.
  const handleFixSaved = async () => {
    if (!savedCard || previewSaving) return;
    setPreviewSaving(true);
    setError("");
    try {
      const res = await fetch(`${API_BASE}/api/parse-schedule/revert`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ events: savedCard.savedEvents, reminderIds: savedCard.reminderIds }),
        credentials: "include"
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `${t.failedRequest} ${res.status}`);
      }
      saveScheduleState();
      setRemindersRefresh(n => n + 1);
      await fetchSchedule();
      setParsePreview({ items: savedCard.items, text: savedCard.text, edited: savedCard.edited === true });
      setSavedCard(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setPreviewSaving(false);
    }
  };

  const handleConfirmPreview = async () => {
    if (!parsePreview || previewSaving) return;
    setPreviewSaving(true);
    setError("");
    backgroundCheckRef.current = null;
    try {
      const events = parsePreview.items.map(({ key, conflicts: _conflicts, ...ev }) => ev);
      const res = await fetch(`${API_BASE}/api/parse-schedule/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ events, text: parsePreview.text, edited: parsePreview.edited, location: selectedLocation }),
        credentials: "include"
      });
      if (!res.ok) {
        if (res.status === 401) {
          setShowLoginPrompt(true);
          return;
        }
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `${t.failedRequest} ${res.status}`);
      }
      const data = await res.json();
      clearInputDraft();
      saveScheduleState();
      setParsePreview(null);
      await applySavedParseResult(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setPreviewSaving(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelPreview || previewSaving) return;
    const items = cancelPreview.items.filter((_, i) => cancelPreview.selected?.[i] !== false);
    if (!items.length) return;
    setPreviewSaving(true);
    setError("");
    try {
      saveScheduleState();
      const res = await fetch(`${API_BASE}/api/schedule/cancel-items`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ mode: cancelPreview.mode, items }),
        credentials: "include"
      });
      if (!res.ok) {
        if (res.status === 401) { setShowLoginPrompt(true); return; }
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `${t.failedRequest} ${res.status}`);
      }
      const mode = cancelPreview.mode;
      clearInputDraft();
      setCancelPreview(null);
      setRemindersRefresh(n => n + 1);
      await fetchSchedule();
      setSuccess(mode === 'skip'
        ? `${t.cancelSkipDone || 'Skipped just this time:'} ${items.map(i => i.title).join(', ')}`
        : `${t.cancelDeleteDone || 'Cancelled:'} ${items.map(i => i.title).join(', ')}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setPreviewSaving(false);
    }
  };

  const handleCancelCancelPreview = () => {
    if (previewSaving) return;
    const text = cancelPreview?.text || "";
    pendingInputRef.current = "";
    setCancelPreview(null);
    setInputText(prev => prev || text);
  };

  // The text was not a cancel request after all ("לבטל מנוי ביום ראשון"): send it to the AI to add.
  const handleCancelNotThis = () => {
    if (previewSaving || !cancelPreview) return;
    const text = cancelPreview.text || "";
    setCancelPreview(null);
    noCancelRef.current = true;
    setInputText(text);
    setTimeout(() => { try { parseButtonRef.current?.click(); } catch (e) {} }, 0);
  };

  const handleCancelPreview = () => {
    if (previewSaving) return;
    const text = parsePreview?.text || "";
    pendingInputRef.current = "";
    setParsePreview(null);
    setInputText(prev => prev || text);
  };

  // Sign-in options (email, Apple, Google) in one sheet, from anywhere in the app.
  const openSignIn = () => {
    setIsSidebarOpen(false);
    setAuthMode('login');
    setAuthError('');
    setShowEmailAuth(true);
  };

  // Logging out closes the menu and returns to the start page, where every way to sign in is.
  const handleLogoutToLanding = async () => {
    setIsSidebarOpen(false);
    try { await unregisterNativePush(); } catch (e) {} // stop pushes to this phone for the account
    try { await handleLogout(); } catch (e) {}
    setCurrentView('landing');
  };

  const handleTryGuest = () => {
    setCurrentView('dashboard');
    window.history.replaceState({}, document.title, window.location.pathname);
  };

  const handleRemoveEvent = async (day, index) => {
    saveScheduleState();
    try {
      await fetch(`${API_BASE}/api/schedule/event`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ day, index }),
        credentials: "include"
      });
      setSchedule(prev => {
        const u = { ...prev };
        if (u[day]) u[day] = u[day].filter((_, i) => i !== index);
        return u;
      });
    } catch (err) { console.error(err); }
  };

  // Week view cards use the same long-press menu as the day view.
  const weekPressRef = useRef(null);
  const [weekKindMenu, setWeekKindMenu] = useState(null);
  const { handlers: weekPressHandlers, wasLongPress: weekWasLongPress } = useLongPress(() => {
    if (weekPressRef.current) setWeekKindMenu(weekPressRef.current);
  });

  // Long press → switch an event between a regular event and a task (done circle + ping).
  const handleToggleTask = async (day, index, isTask) => {
    saveScheduleState();
    setSchedule(prev => {
      const u = { ...prev };
      if (u[day] && u[day][index]) {
        u[day] = u[day].map((ev, i) => {
          if (i !== index) return ev;
          const next = { ...ev, isTask };
          if (!isTask) delete next.isTask;
          else next.isReminder = false;
          return next;
        });
      }
      return u;
    });
    try {
      await fetch(`${API_BASE}/api/schedule/event`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ day, index, updates: { isTask } }),
        credentials: "include"
      });
      notifyTasksChanged();
    } catch (err) { console.error(err); }
  };

  // Back from connecting an Outlook calendar (?outlook=connected|failed|expired).
  useEffect(() => {
    try {
      if (typeof window === 'undefined') return;
      const params = new URLSearchParams(window.location.search);
      const outlook = params.get('outlook');
      if (!outlook) return;
      if (outlook === 'connected') {
        setSuccess(lang === 'he' ? 'יומן Outlook חובר. אירועים חדשים ייכנסו גם אליו.' : 'Outlook calendar connected. New events will go there too.');
      } else {
        setError(lang === 'he' ? 'החיבור ל-Outlook לא הושלם. נסו שוב מההגדרות.' : 'Outlook was not connected. Try again from settings.');
      }
      params.delete('outlook');
      const qs = params.toString();
      window.history.replaceState({}, document.title, `${window.location.pathname}${qs ? `?${qs}` : ''}`);
    } catch (e) {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Day view: long press an event and drag it up or down to a new time.
  // The server carries the move to Google Calendar too.
  const handleMoveEvent = async (day, index, times) => {
    if (!times || !times.startTime) return;
    saveScheduleState();
    setSchedule(prev => {
      const u = { ...prev };
      if (u[day] && u[day][index]) {
        u[day] = u[day].map((ev, i) => (i === index ? { ...ev, startTime: times.startTime, endTime: times.endTime } : ev));
      }
      return u;
    });
    try {
      const res = await fetch(`${API_BASE}/api/schedule/event`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ day, index, updates: { startTime: times.startTime, endTime: times.endTime } }),
        credentials: "include"
      });
      if (!res.ok) throw new Error(`${t.failedRequest || 'Request failed'} ${res.status}`);
      notifyTasksChanged();
      setSuccess((t.eventMovedTo || (lang === 'he' ? 'האירוע הוזז ל-{time}' : 'Moved to {time}')).replace('{time}', formatTimeString(times.startTime, lang)));
    } catch (err) {
      setError(err.message);
      fetchSchedule();
    }
  };

  const handleOpenReschedule = () => {
    setIsRescheduleOpen(true);
    setReschedulePreview(null);
    setRescheduleError("");
    setRescheduleStep("choose");
    setRescheduleDelay(null);
    setGapsResult(null);
    setRescheduleMode(null);
    setSelectedGaps([]);
  };

  const handleDelaySelected = async (delayMinutes) => {
    setRescheduleDelay(delayMinutes);
    setRescheduleLoading(true);
    setRescheduleError("");
    try {
      const gapsRes = await fetch(`${API_BASE}/api/reschedule/gaps`, { credentials: "include", headers: getAuthHeaders() });
      const gapsData = await gapsRes.json();
      setGapsResult(gapsData);
      setRescheduleStep("choose");
    } catch (err) { setRescheduleError(err.message); }
    finally { setRescheduleLoading(false); }
  };

  const handleMergeGaps = async () => {
    setRescheduleMode("merge");
    setRescheduleLoading(true);
    setRescheduleError("");
    try {
      const res = await fetch(`${API_BASE}/api/reschedule/merge-gaps`, {
        method: "POST", headers: { "Content-Type": "application/json", ...getAuthHeaders() }, credentials: "include"
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Merge failed");
      setReschedulePreview(data);
      setRescheduleStep("preview");
    } catch (err) { setRescheduleError(err.message); }
    finally { setRescheduleLoading(false); }
  };

  const handleShiftEvents = async () => {
    setRescheduleMode("shift");
    setRescheduleLoading(true);
    setRescheduleError("");
    try {
      const res = await fetch(`${API_BASE}/api/reschedule/shift`, {
        method: "POST", headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ delayMinutes: rescheduleDelay }), credentials: "include"
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Shift failed");
      setReschedulePreview(data);
      setRescheduleStep("preview");
    } catch (err) { setRescheduleError(err.message); }
    finally { setRescheduleLoading(false); }
  };

  const handleReschedule = async (reason) => {
    setRescheduleLoading(true);
    setRescheduleError("");
    try {
      const res = await fetch(`${API_BASE}/api/reschedule`, {
        method: "POST", headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ reason }), credentials: "include"
      });
      if (res.status === 402) { setIsRescheduleOpen(false); showOutOfCredits(); return; }
      if (!res.ok) { const e = await res.json(); throw new Error(e.error || "AI failed"); }
      const data = await res.json();
      setReschedulePreview(data);
      setRescheduleStep("preview");
    } catch (err) { setRescheduleError(err.message); }
    finally { setRescheduleLoading(false); }
  };

  const handleConfirmReschedule = () => {
    if (reschedulePreview?.newSchedule) {
      saveScheduleState();
      setSchedule(reschedulePreview.newSchedule);
      setSuccess(reschedulePreview.summary || t.eventUpdated);
      setIsRescheduleOpen(false);
      setReschedulePreview(null);
    }
  };

  const handleOpenFreeSlots = (day) => {
    handleFindFreeSlots(day, 30);
  };

  const handleFindFreeSlots = async (day, durationMinutes) => {
    setFreeSlotsLoading(true);
    setFreeSlotsError("");
    setFreeSlotsData(null);
    setIsFreeSlotsOpen(true);
    try {
      const dayMapEn = { 'Sunday': 'Sunday', 'Monday': 'Monday', 'Tuesday': 'Tuesday', 'Wednesday': 'Wednesday', 'Thursday': 'Thursday', 'Friday': 'Friday', 'Saturday': 'Saturday' };
      const dayMapHe = { 'ראשון': 'Sunday', 'שני': 'Monday', 'שלישי': 'Tuesday', 'רביעי': 'Wednesday', 'חמישי': 'Thursday', 'שישי': 'Friday', 'שבת': 'Saturday', 'היום': 'Today' };
      const actualDay = dayMapEn[day] || dayMapHe[day] || day || 'Today';
      const res = await fetch(`${API_BASE}/api/schedule/free-slots?day=${actualDay}&duration=${durationMinutes}&location=${selectedLocation}`, { credentials: "include", headers: getAuthHeaders() });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      setFreeSlotsData(data);
    } catch (err) { setFreeSlotsError(err.message); }
    finally { setFreeSlotsLoading(false); }
  };

  const handleSelectFreeSlot = async (slot, title) => {
    if (!title) { setFreeSlotsError(t.freeSlotPrompt.replace(':', '')); return; }
    saveScheduleState();
    setFreeSlotsLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/schedule/add-to-free-slot`, {
        method: "POST", headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ day: freeSlotsData.day, startTime: slot.startTime, endTime: slot.endTime, title, recurrence: 'once', location: selectedLocation }),
        credentials: "include"
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      await fetchSchedule();
      setIsFreeSlotsOpen(false);
      setFreeSlotsData(null);
      setSuccess(`${t.freeSlotAdded} "${title}" ${t.slotClickPrefix} ${slot.startTime}-${slot.endTime}`);
    } catch (err) { setFreeSlotsError(err.message); }
    finally { setFreeSlotsLoading(false); }
  };

  const handleOpenEditModal = (day, index) => {
    const event = schedule[day]?.[index];
    if (!event) return;
    setEditModalData({ day, index, event: { ...event, reminderMinutesBefore: event.reminderMinutesBefore || 0 } });
  };

  const handleEditEvent = async () => {
    if (!editModalData) return;
    saveScheduleState();
    setEditLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/schedule/event`, {
        method: "PUT", headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ day: editModalData.day, index: editModalData.index, updates: editModalData.event }),
        credentials: "include"
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      await fetchSchedule();
      setEditModalData(null);
      setSuccess(t.eventUpdated);
    } catch (err) { setError(err.message); }
    finally { setEditLoading(false); }
  };

  // The event's video link (a meeting set through a link, or a Google event with Meet).
  const meetLinkOf = (ev) => [ev?.meetLink, ev?.hangoutLink, ev?.conferenceLink]
    .find(v => typeof v === 'string' && /^https:\/\//i.test(v)) || null;

  const handleEditInputChange = (field, value) => {
    setEditModalData(prev => ({ ...prev, event: { ...prev.event, [field]: value } }));
  };

  const handlePwaBannerInstall = () => {
    if (installPrompt) {
      handleInstallClick();
    } else if (isIosSafari()) {
      setShowPwaBanner(false);
      setShowPwaPopup(true);
    } else if (isIosNonSafari()) {
      setShowPwaBanner(false);
      setShowPwaPopup(true);
    }
  };

  const recurrenceLabels = {
    once: t.recurrenceOnce,
    daily: t.recurrenceDaily,
    weekly: t.recurrenceWeekly,
    monthly: t.recurrenceMonthly,
    yearly: t.recurrenceYearly,
    forever: t.recurrenceForever
  };
  const dayNamesEn = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const dayNamesLocalized = [t.daySunday, t.dayMonday, t.dayTuesday, t.dayWednesday, t.dayThursday, t.dayFriday, t.daySaturday];
  const todayName = (dayNamesEn && dayNamesEn[new Date().getDay()]) || 'Sunday';
  const todayNameLocalized = (dayNamesLocalized && dayNamesLocalized[new Date().getDay()]) || '';

  const dayTranslations = {
    Sunday: t.daySunday, Monday: t.dayMonday, Tuesday: t.dayTuesday, Wednesday: t.dayWednesday,
    Thursday: t.dayThursday, Friday: t.dayFriday, Saturday: t.daySaturday, Today: `${t.dayToday} (${todayNameLocalized})`
  };


  const allLocationsInEvents = [...new Set(Object.values(schedule).flat().map(e => e.location).filter(Boolean))];

  const timeToSortMinutes = (timeStr) => {
    if (!timeStr) return 0;
    const match = timeStr.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
    if (!match) return 0;
    let hours = parseInt(match[1], 10);
    const minutes = parseInt(match[2], 10);
    const meridiem = match[3]?.toUpperCase();
    if (meridiem === 'PM' && hours !== 12) hours += 12;
    if (meridiem === 'AM' && hours === 12) hours = 0;
    return hours * 60 + minutes;
  };

  // With a date, only the events that really happen on that date (a one-off
  // meeting is stored under its weekday but must not show every week).
  const getSortedDayEvents = (dayKey, date) => {
    const dayEvents = date ? eventsOnDate(getFilteredEvents(dayKey), date) : getFilteredEvents(dayKey);
    return [...dayEvents].sort((a, b) => {
      const aMin = timeToSortMinutes(a.startTime);
      const bMin = timeToSortMinutes(b.startTime);
      return aMin - bMin;
    });
  };

  const getFilteredEvents = (dayKey) => {
    const dayEvents = schedule[dayKey] || [];
    if (locationFilter === "all") return dayEvents;
    return dayEvents.filter(e => e.location === locationFilter);
  };

  const toggleDayExpanded = (dayKey) => {
    setExpandedDays(prev => ({
      ...prev,
      [dayKey]: !prev[dayKey]
    }));
  };

  const openDayDetail = (dayKey) => {
    setDayDetailModal({
      dayKey,
      dayLabel: dayTranslations[dayKey] || dayKey,
      events: getSortedDayEvents(dayKey)
    });
  };

  // Public business page: calendai.org/b/<address>. Open to anyone, no sign-in.
  const businessSlugMatch = typeof window !== 'undefined' ? window.location.pathname.match(/^\/b\/([A-Za-z0-9-]{3,40})\/?$/) : null;
  if (businessSlugMatch) {
    return (
      <Suspense fallback={<LuxuryLoader />}>
        <ProviderBookingView slug={businessSlugMatch[1].toLowerCase()} asPage lang={lang} user={user} />
      </Suspense>
    );
  }

  if (typeof window !== 'undefined' && window.location.pathname === '/privacy') {
    return <PrivacyPolicyPage lang={lang} />;
  }

  if (typeof window !== 'undefined' && window.location.pathname === '/delete-account') {
    return <DeleteAccountPage />;
  }

  if (typeof window !== 'undefined' && window.location.pathname === '/admin/costs') {
    return <AdminCostsPage />;
  }

  if (typeof window !== 'undefined' && window.location.pathname === '/admin/invites') {
    return <AdminInvitesPage />;
  }

  if (typeof window !== 'undefined' && window.location.pathname === '/terms') {
    return <TermsPage lang={lang} />;
  }

  if (typeof window !== 'undefined' && window.location.pathname === '/auth/success') {
    return <AuthSuccess />;
  }

  // Loading guard: show loader while auth is being checked.
  // Checks BOTH safeStorage and localStorage directly for the token.
  // This prevents the landing page from flashing while the OAuth callback
  // token is being saved to storage by AuthContext.
  if (authLoading && !user && !safeStorage.getItem('token') && !safeStorage.getItem('calendai-jwt')) {
    return <LuxuryLoader />;
  }

  if (rsvpToken) {
    return (
      <Suspense fallback={<LuxuryLoader />}>
        <InviteRsvpView token={rsvpToken} lang={lang} isLoggedIn={Boolean(user)} onSignIn={() => handleLogin(lang)} onClose={() => {
          window.history.replaceState({}, document.title, window.location.pathname);
          setRsvpToken(null);
        }} />
      </Suspense>
    );
  }

  if (guestBookingId) {
    return (
      <GuestBookingView
        bookingId={guestBookingId}
        lang={lang}
        isLoggedIn={Boolean(user)}
        onSignIn={() => handleLogin(lang)}
        t={t}
        onClose={() => {
          window.history.replaceState({}, document.title, window.location.pathname);
          setGuestBookingId(null);
          setCurrentView('dashboard');
        }}
      />
    );
  }

  if (showPrivacy) return <Privacy onBack={() => setShowPrivacy(false)} />;

  // Finish a sign-in that returned { token, user } (email/password or Apple).
  const completeTokenLogin = (data) => {
    setJwtToken(data.token);
    if (setUser) setUser(normalizeUserCredits(data.user));
    if (setIsPro) setIsPro(data.user?.isPro === true || data.user?.isPro === 'true');
    try {
      safeStorage.setItem('calendai-isLoggedIn', 'true');
      safeStorage.setItem('calendai-user', JSON.stringify(normalizeUserCredits(data.user)));
    } catch (e) {}
    // The token is stored, so mark the session as signed in right now. Without this the
    // landing screen stayed up after an email sign-up until the page was reloaded.
    try { if (checkAuth) checkAuth(); } catch (e) {}
    setShowEmailAuth(false);
    setShowLoginPrompt(false);
    setShowGuestLimitModal(false);
    setSuccess(lang === 'he' ? 'התחברת בהצלחה!' : 'Logged in successfully!');
  };

  const appleSignInEnabled = isAppleSignInAvailable();
  const handleAppleLogin = async () => {
    if (appleLoginBusy) return;
    setAppleLoginBusy(true);
    setAppleLoginError('');
    try {
      const data = await signInWithApple(API_BASE);
      if (data) completeTokenLogin(data);
    } catch (err) {
      console.warn('[Apple] sign-in failed:', err);
      setAppleLoginError(err?.code === 'apple_email_in_use'
        ? (lang === 'he' ? 'המייל הזה כבר רשום. התחברו בדרך שבה נרשמתם.' : 'This email is already registered. Sign in the way you signed up.')
        : (lang === 'he' ? 'ההתחברות עם Apple נכשלה. נסו שוב.' : 'Sign in with Apple failed. Please try again.'));
    } finally {
      setAppleLoginBusy(false);
    }
  };

  const emailAuthModal = showEmailAuth && (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-[9999]" onClick={() => setShowEmailAuth(false)}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-slate-800">{authMode === 'login' ? (lang === 'he' ? 'התחברות' : 'Login') : (lang === 'he' ? 'הרשמה' : 'Register')}</h3>
          <button onClick={() => setShowEmailAuth(false)} className="p-1 rounded-full hover:bg-slate-100"><X className="w-5 h-5 text-slate-500" /></button>
        </div>
        {authError && <div className="flex items-center gap-2 text-red-600 text-sm mb-4 bg-red-50 p-3 rounded-lg border border-red-200"><AlertCircle className="w-4 h-4" /><span>{authError}</span></div>}
        <div className="space-y-4">
          {authMode === 'register' && (
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">{lang === 'he' ? 'שם' : 'Name'}</label>
              <input type="text" value={authName} onChange={e => setAuthName(e.target.value)}
                className="w-full px-3 py-2 border rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                placeholder={lang === 'he' ? 'הכנס שם' : 'Enter name'} />
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">{lang === 'he' ? 'אימייל' : 'Email'}</label>
            <input type="email" value={authEmail} onChange={e => setAuthEmail(e.target.value)}
              className="w-full px-3 py-2 border rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent" placeholder="email@example.com" />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">{lang === 'he' ? 'סיסמה' : 'Password'}</label>
            <div className="relative">
              <input type={showAuthPassword ? 'text' : 'password'} value={authPassword} onChange={e => setAuthPassword(e.target.value)}
                autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                className="w-full ps-3 pe-10 py-2 border rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent" placeholder="••••••" />
              <button type="button" onClick={() => setShowAuthPassword(v => !v)}
                aria-label={showAuthPassword ? (lang === 'he' ? 'הסתר סיסמה' : 'Hide password') : (lang === 'he' ? 'הצג סיסמה' : 'Show password')}
                aria-pressed={showAuthPassword}
                className="absolute inset-y-0 end-0 flex items-center px-3 text-slate-400 hover:text-slate-600">
                {showAuthPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          {authMode === 'register' && (
            <TermsCheckbox lang={lang} checked={authAcceptTerms} onChange={setAuthAcceptTerms} />
          )}
          <button onClick={async () => {
            setEmailAuthLoading(true);
            setAuthError('');
            try {
              const endpoint = authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
              const body = authMode === 'login'
                ? { email: authEmail, password: authPassword }
                : { email: authEmail, password: authPassword, name: authName, acceptTerms: authAcceptTerms === true };
              const res = await fetch(`${API_BASE}${endpoint}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
              });
              const data = await res.json();
              if (!res.ok) {
                if (data.code === 'terms_required') {
                  throw new Error(lang === 'he' ? 'יש לסמן שקראת ואת/ה מסכים/ה לתנאי השימוש.' : 'Please tick that you have read and agree to the Terms of Service.');
                }
                throw new Error(data.error || 'Authentication failed');
              }
              completeTokenLogin(data);
              setAuthEmail('');
              setAuthPassword('');
              setAuthName('');
              setAuthAcceptTerms(false);
            } catch (err) {
              setAuthError(err.message);
            } finally {
              setEmailAuthLoading(false);
            }
          }} disabled={emailAuthLoading || !authEmail || !authPassword || (authMode === 'register' && !authAcceptTerms)}
            className="w-full px-4 py-3 bg-blue-600 text-white rounded-xl font-medium hover:bg-blue-700 transition shadow-lg disabled:bg-blue-400 disabled:cursor-not-allowed flex items-center justify-center gap-2">
            {emailAuthLoading ? <><Loader2 className="w-4 h-4 animate-spin" /> {lang === 'he' ? 'מתחבר...' : 'Loading...'}</> : (authMode === 'login' ? (lang === 'he' ? 'התחבר' : 'Login') : (lang === 'he' ? 'הירשם' : 'Register'))}
          </button>
          <div className="text-center mt-2">
            <button onClick={() => { setAuthMode(authMode === 'login' ? 'register' : 'login'); setAuthError(''); }}
              className="text-sm text-blue-600 hover:text-blue-800">
              {authMode === 'login' ? (lang === 'he' ? 'אין לך חשבון? הירשם' : "Don't have an account? Register") : (lang === 'he' ? 'יש לך חשבון? התחבר' : 'Already have an account? Login')}
            </button>
          </div>
          <div className="relative my-4">
            <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-slate-200" /></div>
            <div className="relative flex justify-center text-xs"><span className="bg-white px-2 text-slate-400">{lang === 'he' ? 'או' : 'or'}</span></div>
          </div>
          {appleSignInEnabled && (
            <button onClick={handleAppleLogin} disabled={appleLoginBusy}
              className="w-full px-4 py-3 bg-black text-white rounded-xl font-medium hover:bg-neutral-800 transition shadow-sm flex items-center justify-center gap-2 disabled:opacity-60">
              <AppleLogo className="w-4 h-4" /> {lang === 'he' ? 'התחברות עם Apple' : 'Sign in with Apple'}
            </button>
          )}
          <button onClick={() => { setShowEmailAuth(false); handleLogin(lang); }}
            className="w-full px-4 py-3 bg-white border border-slate-300 text-slate-700 rounded-xl font-medium hover:bg-slate-50 transition shadow-sm flex items-center justify-center gap-2">
            <LogIn className="w-4 h-4" /> {t.loginWithGoogle}
          </button>
        </div>
      </div>
    </div>
  );

  if (currentView === 'landing' && !isAuthenticated) {
    return (
      <>
        <LandingPage
          t={t}
          lang={lang}
          onLogin={() => handleLogin(lang)}
          onMicrosoftLogin={handleMicrosoftLogin}
          onAppleLogin={appleSignInEnabled ? handleAppleLogin : null}
          appleLoginBusy={appleLoginBusy}
          appleLoginError={appleLoginError}
          onTryGuest={handleTryGuest}
          onEmailLogin={() => { setAuthError(''); setShowEmailAuth(true); setAuthMode('login'); }}
          toggleLanguage={toggleLanguage}
        />
        {emailAuthModal}
        {meetingsSheet && (
          <MeetingsSheet
            key={meetingsSheet.code || meetingsSheet.id || 'meetings'}
            lang={lang}
            user={user}
            initialCode={meetingsSheet.code || null}
            initialId={meetingsSheet.id || null}
            onClose={() => { setMeetingsSheet(null); clearPendingMeeting(); fetchSchedule && fetchSchedule(); }}
            onRequireLogin={() => { setMeetingsSheet(null); if (currentView !== 'landing') handleLogin(lang); }}
          />
        )}
        {coursesSheet && (
        <CoursesSheet
          key={coursesSheet.code || 'courses'}
          lang={lang}
          user={user}
          initialCode={coursesSheet.code || null}
          onClose={() => { setCoursesSheet(null); clearPendingCourse(); homework.reload(); }}
          onRequireLogin={() => { setCoursesSheet(null); if (currentView !== 'landing') handleLogin(lang); }}
        />
      )}
      </>
    );
  }

  if (currentView === 'booking') {
    return (
      <Booking
        schedule={schedule}
        lang={lang}
        t={t}
        onClose={() => {
          window.history.replaceState({}, document.title, window.location.pathname);
          setCurrentView('dashboard');
        }}
        onBookingConfirm={handleBookingConfirm}
      />
    );
  }

  // Opens a business's booking screen (from search results).
  const openProviderBooking = (providerId) => {
    if (!providerId) return;
    setSelectedProviderId(providerId);
    setShowProviderBooking(true);
  };

  // ── Bottom navigation bar: shown on the dashboard and on every screen opened from it ──
  const renderBottomNav = () => {
    const nl = getNavLabels(lang);
    const credits = user ? normalizeCredits(user.aiCredits) : undefined;
    const meetOpen = currentView === 'mutual' || showWizard || showSendInvite;
    const toolsOpen = showTasks || showReminders || showAlarmSettings || showExpenses || showJournal || showPublicGoals || showChallengeDetail || showHistoryModal || !!coursesSheet || !!meetingsSheet;
    // The account drawer opens from the header avatar; routines live under Tools.
    const activeNav = navSheet || ((routinesView || toolsOpen) ? 'tools' : meetOpen ? 'meet' : 'home');
    const tabs = [
      { id: 'home', label: nl.home, icon: Home, badge: schedule.Today?.length || 0 },
      { id: 'schedule', label: nl.schedule, icon: CalendarDays },
      { id: 'voice', label: nl.voice, icon: isListening ? MicOff : Mic, orb: true, live: isListening },
      { id: 'meet', label: nl.meet, icon: Users },
      { id: 'tools', label: nl.tools, icon: LayoutGrid },
    ];
    // Moving to another tab leaves whatever screen is open, like switching tabs in WhatsApp.
    const closeOpenScreens = () => {
      setNavSheet(null);
      setIsSidebarOpen(false);
      setRoutinesView(null);
      setShowTasks(false);
      setShowWeather(false);
      setShowReminders(false);
      setShowWizard(false);
      setShowSendInvite(false);
      setShowManualEvent(false);
      setShowProviderDirectory(false);
      setShowProviderProfileEditor(false);
      setShowAlarmSettings(false);
      setShowExpenses(false);
      setShowJournal(false);
      setShowPublicGoals(false);
      setShowChallengeDetail(false);
      setCoursesSheet(null);
      setShowHistoryModal(false);
      setDayDetailModal(null);
      setEditModalData(null);
      setIsRescheduleOpen(false);
      setIsFreeSlotsOpen(false);
      if (currentView === 'mutual') setCurrentView('dashboard');
    };
    const selectTab = (id) => {
      if (id === activeNav && id !== 'home' && id !== 'voice' && id !== 'schedule') return;
      closeOpenScreens();
      const scrollToId = (elId) => setTimeout(() => {
        try { document.getElementById(elId)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {}
      }, 60);
      if (id === 'home') {
        setDayOffset(0);
        try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) {}
      } else if (id === 'schedule') {
        setDayOffset(0);
        setCalendarView('weekly');
        scrollToId('home-schedule');
      } else if (id === 'voice') {
        // Start listening right away (inside the tap, so iOS allows the mic),
        // then bring the composer into view; without speech support, focus typing instead.
        if (speechSupported) {
          handleToggleListening();
        } else {
          setTimeout(() => { try { document.getElementById('home-composer-input')?.focus(); } catch (e) {} }, 80);
        }
        scrollToId('home-composer');
      } else if (id === 'routines') {
        setRoutinesView('today');
      } else {
        // 'meet' opens two choices: a known time (calendar invite) or suggesting times
        // (the other side picks; shared by WhatsApp / email / link). Businesses live in
        // "My business" (account menu); customers find them in search.
        setNavSheet(id);
      }
    };
    const run = (fn) => () => { setNavSheet(null); fn(); };
    const sheetItems = {
      meet: [
        { id: 'known-time', label: nl.knownTime, sub: nl.knownTimeSub, icon: CalendarCheck, tone: 'bg-sky-50 text-sky-600', onClick: run(() => setShowSendInvite(true)) },
        { id: 'suggest-times', label: nl.suggestTimes, sub: nl.suggestTimesSub, icon: CalendarClock, tone: 'bg-violet-50 text-violet-600', onClick: run(() => setCurrentView('mutual')) },
      ],
      tools: [
        { id: 'tasks', label: lang === 'he' ? 'משימות ואתגרים' : 'Tasks and challenges', sub: lang === 'he' ? 'עיגול לכל משימה, מחליקים כשמסיימים' : 'A circle per task, swipe when done', icon: CheckSquare, tone: 'bg-emerald-50 text-emerald-600', onClick: run(() => setShowTasks(true)) },
        { id: 'meetings', label: lang === 'he' ? 'מפגשים קבועים' : 'Recurring meetings', sub: lang === 'he' ? 'שולחים קישור לקבוצה, והמפגש נכנס ליומן של כולם' : 'Share a link, the meeting lands in everyone\'s calendar', icon: Users, tone: 'bg-pink-50 text-pink-600', onClick: run(() => setMeetingsSheet({})) },
        { id: 'courses', label: lang === 'he' ? 'קורסים ושיעורי בית' : 'Courses and homework', sub: lang === 'he' ? 'מרצים: פותחים קורס, ושיעורי הבית מופיעים לסטודנטים ביומן' : 'Lecturers: open a course, homework shows in students\' calendars', icon: GraduationCap, tone: 'bg-violet-50 text-violet-600', onClick: run(() => setCoursesSheet({})) },
        { id: 'routines', label: nl.routines, sub: nl.routinesSub, icon: ListChecks, tone: 'bg-violet-50 text-violet-600', onClick: run(() => setRoutinesView('today')) },
        { id: 'alarm', label: nl.alarm, sub: nl.alarmSub, icon: AlarmClock, tone: 'bg-amber-50 text-amber-600', onClick: run(() => setShowAlarmSettings(true)) },
        { id: 'reminders', label: nl.reminders, sub: nl.remindersSub, icon: Bell, tone: 'bg-amber-50 text-amber-600', onClick: run(() => setShowReminders(true)) },
        { id: 'expenses', label: nl.expenses, sub: nl.expensesSub, icon: Wallet, tone: 'bg-emerald-50 text-emerald-600', onClick: run(() => setShowExpenses(true)) },
        { id: 'journal', label: nl.journal, sub: nl.journalSub, icon: BookOpen, tone: 'bg-indigo-50 text-indigo-600', onClick: run(() => setShowJournal(true)) },
        { id: 'challenges', label: nl.challenges, sub: nl.challengesSub, icon: Trophy, tone: 'bg-orange-50 text-orange-600', onClick: run(() => setShowTasks(true)) },
        { id: 'history', label: nl.history, sub: nl.historySub, icon: Clock, tone: 'bg-slate-100 text-slate-600', onClick: run(() => setShowHistoryModal(true)) },
        { id: 'analytics', label: nl.analytics, sub: nl.analyticsSub, icon: BarChart3, tone: 'bg-sky-50 text-sky-600', onClick: run(() => { setDrawerTab('analytics'); setIsSidebarOpen(true); }) },
      ],
    };
    const rtl = lang === 'he';
    return (
      <>
        <BottomNav
          tabs={tabs}
          activeId={activeNav}
          onSelect={selectTab}
          isRTL={rtl}
          screenOpen={activeNav !== 'home' || showManualEvent || showReminders || !!dayDetailModal || !!editModalData || isRescheduleOpen || isFreeSlotsOpen}
        />
        {navSheet && (
          <NavSheet
            title={navSheet === 'meet' ? nl.meetTitle : nl.toolsTitle}
            items={sheetItems[navSheet]}
            onClose={() => setNavSheet(null)}
            isRTL={rtl}
            closeLabel={nl.close}
          />
        )}
      </>
    );
  };

  if (currentView === 'mutual') {
    return (
      <div className="pb-[calc(6.5rem+env(safe-area-inset-bottom))]">
        <MutualScheduler
          lang={lang}
          t={t}
          locationId={selectedLocation}
          schedule={schedule}
          onClose={() => setCurrentView('dashboard')}
          onMeetingConfirmed={fetchSchedule}
          onOpenInvite={() => { setCurrentView('dashboard'); setShowSendInvite(true); }}
          googleConnected={typeof user?.hasGoogleCalendar === 'boolean' ? user.hasGoogleCalendar : undefined}
        />
        {renderBottomNav()}
      </div>
    );
  }

  const isRTL = lang === 'he';
  const SUGGESTION_CHIPS = t.suggestionChips;

  // ── Get accent color for event card ──
  const getEventAccent = (event) => {
    if (event.isSleep) return 'border-indigo-500 bg-indigo-50/20';
    if (event.reminderMinutesBefore > 0) return 'border-amber-400 bg-amber-50/20';
    if (event.eventType === 'notification') return 'border-purple-400 bg-purple-50/20';
    return 'border-blue-500 bg-white';
  };

  return (
    <>
      {/* ── Shabbat Screen Overlay ── */}
      {showShabbatOverlay && (
        <div className="fixed inset-0 z-[10000] bg-gradient-to-b from-indigo-950 via-purple-950 to-slate-900 flex flex-col items-center justify-center p-8" dir="rtl">
          <div className="max-w-md mx-auto text-center">
            <div className="mb-8 flex items-center justify-center gap-6">
              <svg width="48" height="72" viewBox="0 0 48 72" fill="none" xmlns="http://www.w3.org/2000/svg" className="opacity-90">
                <rect x="18" y="52" width="12" height="18" rx="2" fill="#FCD34D" opacity="0.6"/>
                <ellipse cx="24" cy="50" rx="8" ry="4" fill="#FBBF24" opacity="0.4"/>
                <path d="M24 48C20 42 16 38 16 32C16 26 20 22 24 10C28 22 32 26 32 32C32 38 28 42 24 48Z" fill="#FCD34D" opacity="0.9"/>
                <path d="M24 48C22 44 20 40 20 36C20 32 22 30 24 24C26 30 28 32 28 36C28 40 26 44 24 48Z" fill="#FEF3C7" opacity="0.7"/>
                <ellipse cx="24" cy="20" rx="3" ry="5" fill="#FDE68A" opacity="0.5"/>
              </svg>
              <svg width="48" height="72" viewBox="0 0 48 72" fill="none" xmlns="http://www.w3.org/2000/svg" className="opacity-90 scale-x-[-1]">
                <rect x="18" y="52" width="12" height="18" rx="2" fill="#FCD34D" opacity="0.6"/>
                <ellipse cx="24" cy="50" rx="8" ry="4" fill="#FBBF24" opacity="0.4"/>
                <path d="M24 48C20 42 16 38 16 32C16 26 20 22 24 10C28 22 32 26 32 32C32 38 28 42 24 48Z" fill="#FCD34D" opacity="0.9"/>
                <path d="M24 48C22 44 20 40 20 36C20 32 22 30 24 24C26 30 28 32 28 36C28 40 26 44 24 48Z" fill="#FEF3C7" opacity="0.7"/>
                <ellipse cx="24" cy="20" rx="3" ry="5" fill="#FDE68A" opacity="0.5"/>
              </svg>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-amber-100 mb-4">שבת שלום</h1>
            <p className="text-lg text-amber-200/80 font-medium">נחזור לפעילות בצאת השבת</p>
            <div className="mt-8 w-16 h-0.5 bg-amber-300/30 rounded-full mx-auto" />
            <p className="mt-6 text-sm text-amber-100/40">שבת קודש - יום מנוחה</p>
          </div>
        </div>
      )}

      <div className={`min-h-screen bg-canvas text-[#0E1020] font-sans pb-[calc(7rem+env(safe-area-inset-bottom))]`} dir={isRTL ? 'rtl' : 'ltr'}>
        {/* iOS In-App Browser Banner */}
        {isIosWhatsApp() && (
          <div className="fixed top-0 left-0 right-0 z-[99999] bg-amber-50 border-b border-amber-200 px-3 py-2 text-xs text-amber-800 flex items-center justify-between gap-2 shadow-sm" dir="rtl">
            <div className="flex items-center gap-1.5">
              <svg className="w-3.5 h-3.5 text-amber-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span>לקבלת חוויית התחברות מלאה, מומלץ לפתוח ב-Safari</span>
            </div>
            <button
              onClick={() => {
                const url = window.location.href;
                if (navigator.clipboard) {
                  navigator.clipboard.writeText(url).catch(() => {});
                }
                window.location.href = url;
              }}
              className="shrink-0 px-2.5 py-1 bg-amber-600 text-white rounded-md font-medium hover:bg-amber-700 transition text-[10px]"
            >
              פתח ב-Safari
            </button>
            <button
              onClick={(e) => {
                e.currentTarget.closest('.fixed').style.display = 'none';
              }}
              className="shrink-0 p-1 text-amber-400 hover:text-amber-600 transition"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Toast Notifications */}
        {toasts.length > 0 && (
          <div className={`fixed top-4 ${isRTL ? 'left-4' : 'right-4'} z-[100] flex flex-col gap-2 max-w-sm`}>
            {toasts.map(ti => {
              const isUndoToast = ti.title === (t.undoToast || 'Undo successful');
              return (
                <div key={ti.id} className={`bg-white ${isRTL ? 'border-r-4' : 'border-l-4'} ${isUndoToast ? 'border-emerald-500' : 'border-amber-500'} rounded-lg shadow-lg p-4 animate-slide-in flex items-start gap-3`}>
                  {isUndoToast ? (
                    <RotateCcw className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
                  ) : (
                    <BellRing className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-sm text-slate-800">{ti.title}</div>
                    {ti.message && <div className="text-xs text-slate-500 mt-0.5">{ti.message}</div>}
                  </div>
                  <button onClick={() => setToasts(prev => prev.filter(x => x.id !== ti.id))} aria-label={t.close || 'Close'} className="text-slate-300 hover:text-slate-500 p-2 -m-2">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* ── Minimal Header ── */}
        <header className="px-4 sm:px-5 pt-4 pb-2 flex items-center gap-2 max-w-6xl mx-auto">
          {/* Start: avatar (opens the account drawer) + greeting and today's date */}
          <div className="flex-1 sm:flex-none min-w-0">
            <HomeGreeting
              user={user}
              lang={lang}
              showDot={user ? normalizeCredits(user.aiCredits) === 0 : false}
              onOpenAccount={() => { setNavSheet(null); setDrawerTab(user ? 'account' : 'settings'); setIsSidebarOpen(true); }}
            />
          </div>

          {/* Center: Global Search (desktop) */}
          <div className="hidden sm:flex flex-1 justify-center min-w-0">
            <GlobalSearch
              lang={lang}
              user={user}
              onJoinChallenge={(goal) => {
                fetchSchedule();
                notifyTasksChanged();
                setSuccess(lang === "he" ? "🎯 הצטרפת לאתגר! הוא מופיע עכשיו במשימות של היום." : "🎯 Joined the challenge! It now shows in today's tasks.");
              }}
              onViewChallenge={openChallengePage}
              onOpenProvider={openProviderBooking}
              onViewProfile={(profileUser) => {
                setShowPublicGoals(true);
              }}
              onOpenPublicGoals={() => setShowPublicGoals(true)}
              onCreateChallenge={(title) => { setPublicGoalsCreate({ title }); setShowPublicGoals(true); }}
            />
          </div>

          {/* Right: Credits, Trophy, Search Icon, Lang, Auth */}
          <div className="flex items-center gap-2 shrink-0 ms-auto">
            {/* AI points: on the website this is also the way to buy more (a "+" or "Buy" label says so) */}
            {(() => {
              const credits = user ? normalizeCredits(user.aiCredits) : undefined;
              if (credits === undefined || credits === null) return null;
              // The store apps (iOS 3.1.1) show no balance of points bought elsewhere.
              if (isNativeApp()) return null;
              const web = !isNativeApp();
              const empty = credits <= 0;
              const low = web && !empty && credits < LOW_CREDITS;
              return (
                <button
                  onClick={handleBuyCredits}
                  disabled={checkoutLoading || (isNativeApp() && !isIapAvailable())}
                  title={web ? (lang === 'he' ? 'קנה נקודות ל-AI' : 'Buy AI points') : (lang === 'he' ? 'קרדיטים ל-AI' : 'AI credits')}
                  aria-label={web ? (lang === 'he' ? 'נקודות AI, לחצו לקנייה' : 'AI points, tap to buy more') : undefined}
                  className={`flex items-center gap-1 h-[42px] px-3 rounded-[14px] text-xs font-bold transition ${
                    empty
                      ? 'bg-red-50 text-red-600 hover:bg-red-100 animate-pulse'
                      : low
                        ? 'bg-amber-100 text-amber-800 hover:bg-amber-200'
                        : 'bg-brand-soft text-brand hover:bg-[#E3DEFF]'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>{formatCredits(credits)}</span>
                  {web && (empty || low
                    ? <span>{lang === 'he' ? 'קנה' : 'Buy'}</span>
                    : <Plus className="w-3.5 h-3.5" />)}
                </button>
              );
            })()}
            {/* Weather: icon + temperature, tap for the forecast */}
            <WeatherChip lang={lang} onOpen={() => setShowWeather(true)} />
            {/* Mobile Search Icon Toggle */}
            <button
              onClick={() => setShowMobileSearch(true)}
              className="sm:hidden flex items-center justify-center w-[42px] h-[42px] rounded-[14px] bg-white shadow-[0_4px_14px_-8px_rgba(40,30,120,0.3)] text-[#2A2D45] transition"
              title={lang === "he" ? "חיפוש" : "Search"}
              aria-label={lang === "he" ? "חיפוש" : "Search"}
            >
              <Search className="w-5 h-5" />
            </button>
            {/* Auth — signed-in users log out from the avatar menu */}
            {!user && (
              <button onClick={openSignIn} className="flex items-center gap-1 h-[42px] text-xs font-bold px-3 rounded-[14px] bg-aurora text-white shadow-glow transition">
                <LogIn className="w-3.5 h-3.5" />
                <span>{lang === 'he' ? 'התחברות' : 'Sign in'}</span>
              </button>
            )}
          </div>
        </header>

        {/* Mobile search: the header icon opens the search overlay directly */}
        {showMobileSearch && (
          <div className="sm:hidden">
            <GlobalSearch
              lang={lang}
              user={user}
              autoOpen
              onClose={closeMobileSearch}
              onJoinChallenge={(goal) => {
                fetchSchedule();
                notifyTasksChanged();
                setSuccess(lang === "he" ? "🎯 הצטרפת לאתגר! הוא מופיע עכשיו במשימות של היום." : "🎯 Joined the challenge! It now shows in today's tasks.");
              }}
              onViewChallenge={openChallengePage}
              onOpenProvider={openProviderBooking}
              onViewProfile={(profileUser) => setShowPublicGoals(true)}
              onOpenPublicGoals={() => {
                setShowPublicGoals(true);
                setShowMobileSearch(false);
              }}
              onCreateChallenge={(title) => {
                setPublicGoalsCreate({ title });
                setShowPublicGoals(true);
                setShowMobileSearch(false);
              }}
            />
          </div>
        )}

        <main className="px-4 sm:px-5 max-w-6xl mx-auto space-y-4 mt-2">
          {/* ── AI Prompt Floating Card (top of home: chat first, then tips, next event, tasks) ── */}
          <div id="home-composer" className="scroll-mt-4 bg-white p-3.5 sm:p-5 rounded-[24px] shadow-soft">
            {/* Suggestion Chips */}
            <div className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap py-1 mb-3" style={{ scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch' }}>
              <span className="text-xs text-[#A3A6BB] shrink-0">{t.tryForExample}</span>
              {SUGGESTION_CHIPS.map((s, i) => (
                <button key={i} onClick={() => setInputText(s)}
                  className={`h-8 px-3.5 text-[13px] rounded-full transition shrink-0 font-medium ${i === 0 ? 'bg-brand-soft text-brand hover:bg-[#E3DEFF]' : 'bg-white text-[#2A2D45] border border-[#ECEAF3] hover:bg-[#F6F5FB]'}`}>{s}</button>
              ))}
              <button onClick={() => setInputText(t.suggestionSleep)}
                className="h-8 px-3.5 text-[13px] rounded-full border transition bg-white text-[#2A2D45] border-[#ECEAF3] hover:bg-[#F6F5FB] shrink-0 flex items-center gap-1 font-medium">
                <Moon className="w-3 h-3" /> {t.suggestionSleep}
              </button>
            </div>

            {/* Textarea */}
            <div className="relative" style={{ minHeight: '100px' }}>
              <textarea id="home-composer-input" value={inputText} onChange={e => setInputText(e.target.value)}
                className={`w-full p-4 ${isRTL ? 'pl-16' : 'pr-16'} rounded-2xl bg-[#F6F5FB] text-[#0E1020] text-base placeholder-[#A3A6BB] focus:ring-2 focus:ring-brand/40 focus:bg-white border border-transparent focus:border-[#E3DEFF] outline-none transition-all duration-200 resize-none ${isRTL ? 'text-right' : 'text-left'}`}
                rows="3" placeholder={selectedImages.length > 0 ? (t.imageNotePlaceholder || 'הוסיפו הערה לתמונות (לא חובה)...') : t.composerPlaceholder}
                onKeyDown={e => { if (e.key === 'Enter' && e.ctrlKey) handleParse(); }}
              />
              {/* Voice Button */}
              {speechSupported && (
                <button
                  onClick={handleToggleListening}
                  disabled={loading}
                  aria-label={isListening ? (lang === 'he' ? 'הפסקת הקלטה' : 'Stop recording') : (lang === 'he' ? 'הקלטה קולית' : 'Voice input')}
                  className={`absolute bottom-3 ${isRTL ? 'left-2.5' : 'right-2.5'} w-12 h-12 flex items-center justify-center rounded-2xl transition z-10 ${
                    isListening
                      ? 'bg-[#FF5C7A] text-white animate-pulse ring-4 ring-[#FF5C7A]/25'
                      : 'bg-aurora text-white shadow-glow hover:brightness-105'
                  } disabled:opacity-50 disabled:cursor-not-allowed`}
                  title={isListening ? (lang === 'he' ? 'מקשיב... לחץ להפסיק' : 'Listening... Click to stop') : (lang === 'he' ? 'הקלט קול' : 'Voice input')}
                >
                  {isListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                </button>
              )}
            </div>

            {/* Attached images: removable thumbnails, sent together with the text */}
            {selectedImages.length > 0 && (
              <div className="mt-2" dir={isRTL ? 'rtl' : 'ltr'}>
                <div className="flex items-center gap-2.5 overflow-x-auto pt-2.5 pb-1 px-1.5" style={{ scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch' }}>
                  {selectedImages.map((img, i) => (
                    <div key={img.id} className="relative shrink-0">
                      {img.preview ? (
                        <img src={img.preview} alt={`${t.imageAlt || 'תמונה'} ${i + 1}`} className="w-16 h-16 rounded-xl border border-[#ECEAF3] object-cover bg-[#F6F5FB]" />
                      ) : (
                        <div className="w-16 h-16 rounded-xl border border-[#ECEAF3] bg-[#F6F5FB] flex items-center justify-center text-[#A3A6BB]"><Image className="w-5 h-5" /></div>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveImage(img.id)}
                        disabled={imageParsing}
                        aria-label={`${t.removeImage || 'הסר תמונה'} ${i + 1}`}
                        title={t.removeImage || 'הסר תמונה'}
                        className={`absolute -top-1.5 ${isRTL ? '-left-1.5' : '-right-1.5'} w-6 h-6 rounded-full bg-[#0E1020]/80 text-white flex items-center justify-center shadow hover:bg-[#FF5C7A] transition disabled:opacity-40`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                  {selectedImages.length < MAX_COMPOSER_IMAGES && (
                    <label
                      htmlFor="image-upload-input"
                      className="shrink-0 w-16 h-16 rounded-xl border-2 border-dashed border-[#E3DEFF] text-brand flex flex-col items-center justify-center cursor-pointer hover:bg-brand-soft transition text-[11px] font-medium"
                      aria-label={t.addMoreImages || 'הוספת תמונות'}
                    >
                      <Image className="w-4 h-4" />
                      <span>+</span>
                    </label>
                  )}
                </div>
                <p className="text-xs text-[#A3A6BB] mt-1">
                  {(t.imagesAttachedHint || '{n}/{max} תמונות · אפשר לכתוב הערה ואז ללחוץ שליחה')
                    .replace('{n}', selectedImages.length).replace('{max}', MAX_COMPOSER_IMAGES)}
                </p>
              </div>
            )}

            {/* Send Button */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {/* Primary actions get their own full-width row on phones so labels never truncate */}
              <div className="grid grid-cols-2 gap-2 w-full sm:w-auto sm:flex">
              <button ref={parseButtonRef} onClick={handleParse} disabled={loading || imageParsing}
                className="flex items-center justify-center gap-2 bg-aurora text-white px-3 sm:px-5 h-12 rounded-2xl font-bold transition-all duration-200 shadow-glow hover:brightness-105 disabled:opacity-60 disabled:cursor-not-allowed disabled:shadow-none sm:w-44 min-w-0">
                {(loading || imageParsing)
                  ? <><Loader2 className="w-4 h-4 animate-spin" /> <span className="truncate">{imageParsing ? (t.readingImages || 'קורא תמונות...') : t.parsing}</span></>
                  : selectedImages.length > 0
                    ? <><Send className="w-5 h-5 shrink-0" /> <span className="text-sm sm:text-base leading-tight text-center">{(t.sendImages || 'שליחה ({n})').replace('{n}', selectedImages.length)}</span></>
                    : <><Sparkles className="w-5 h-5 shrink-0" /> <span className="text-sm sm:text-base leading-tight text-center">{t.parseButton}</span></>}
              </button>
              {/* Prominent Schedule Event Button */}
              <button
                onClick={() => setShowManualEvent(true)}
                className="flex items-center justify-center gap-2 bg-white border border-[#ECEAF3] text-[#0E1020] px-3 sm:px-5 h-12 rounded-2xl font-bold transition-all duration-200 hover:bg-[#F6F5FB] sm:w-48 min-w-0"
                title={t.manualEventTitle || 'הוספת אירוע ידנית'}
              >
                <CalendarPlus className="w-5 h-5 shrink-0" />
                <span className="text-sm sm:text-base leading-tight text-center">{t.manualEvent || 'אירוע ידני'}</span>
              </button>
              </div>
              {/* Image Upload Button: pick several photos (gallery or camera), they wait in the composer until send */}
              <div className="relative">
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleImageSelect}
                  className="hidden"
                  id="image-upload-input"
                  disabled={imageParsing || selectedImages.length >= MAX_COMPOSER_IMAGES}
                />
                <label
                  htmlFor="image-upload-input"
                  className={`relative flex items-center justify-center gap-1 w-11 h-11 sm:w-auto sm:px-3 sm:py-2.5 rounded-full transition text-xs ${selectedImages.length >= MAX_COMPOSER_IMAGES || imageParsing ? 'text-slate-300 cursor-not-allowed' : 'text-slate-500 hover:text-slate-700 hover:bg-slate-100 cursor-pointer'}`}
                  title={t.uploadImage || 'העלה תמונה'}
                  aria-label={t.uploadImage || 'העלה תמונה'}
                >
                  <Image className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">{t.uploadImage || 'תמונה'}</span>
                  {selectedImages.length > 0 && (
                    <span className={`absolute -top-0.5 ${isRTL ? '-left-0.5' : '-right-0.5'} min-w-[18px] h-[18px] px-1 rounded-full bg-brand text-white text-[10px] font-bold flex items-center justify-center`}>{selectedImages.length}</span>
                  )}
                </label>
              </div>
              <button onClick={handleUndo} disabled={scheduleHistoryRef.current.length === 0} aria-label={t.undo} className="flex items-center justify-center gap-1 text-slate-500 hover:text-slate-700 w-11 h-11 sm:w-auto sm:h-auto sm:px-3 sm:py-2.5 rounded-full hover:bg-slate-100 transition text-sm disabled:opacity-30 disabled:cursor-not-allowed">
                <RotateCcw className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">{t.undo}</span>
              </button>
              <button onClick={() => setShowHistoryModal(true)} aria-label={lang === 'he' ? 'היסטוריית בקשות' : 'Request history'} title={lang === 'he' ? 'היסטוריית בקשות' : 'Request history'} className="flex items-center justify-center gap-1 text-slate-500 hover:text-slate-700 w-11 h-11 sm:w-auto sm:h-auto sm:px-3 sm:py-2.5 rounded-full hover:bg-slate-100 transition text-sm">
                <Clock className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">{lang === 'he' ? 'היסטוריה' : 'History'}</span>
              </button>
              {/* Advanced Toggle */}
              <button
                onClick={() => setShowAdvanced(!showAdvanced)}
                aria-label={t.advanced}
                aria-expanded={showAdvanced}
                className="flex items-center justify-center gap-1 text-xs text-slate-500 hover:text-slate-700 min-w-[44px] min-h-[44px] px-2.5 py-2 rounded-full hover:bg-slate-100 transition"
              >
                {showAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{t.advanced}</span>
              </button>
            </div>
            {/* ── Advanced Options have been removed ── */}
            {/* AI now parses recurrence and event type from natural language text intelligently */}

            {error && (
              <div className="flex items-center gap-2 text-red-600 text-sm mt-3 bg-red-50 p-3 rounded-lg border border-red-200">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span className="flex-1">{error}</span>
                {parseRetryable && inputText.trim() && !loading && (
                  <button
                    type="button"
                    onClick={handleParse}
                    className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-red-200 text-red-700 font-medium hover:bg-red-100 transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {t.retryRequest || 'Retry'}
                  </button>
                )}
              </div>
            )}
            {success && <div className="flex items-center gap-2 text-green-700 text-sm mt-3 bg-green-50 p-3 rounded-lg border border-green-200"><Sparkles className="w-4 h-4 text-green-600 shrink-0" /><span>{success}</span></div>}

            {cancelPreview && (
              <CancelPreviewCard
                preview={cancelPreview}
                onChange={setCancelPreview}
                onConfirm={handleConfirmCancel}
                onCancel={handleCancelCancelPreview}
                onNotThis={handleCancelNotThis}
                saving={previewSaving}
                t={t}
                isRTL={isRTL}
                lang={lang}
              />
            )}

            {parsePreview && (
              <ParsePreviewCard
                preview={parsePreview}
                onChange={setParsePreview}
                onConfirm={handleConfirmPreview}
                onCancel={handleCancelPreview}
                saving={previewSaving}
                t={t}
                dayTranslations={dayTranslations}
                isRTL={isRTL}
              />
            )}

            {savedCard && !parsePreview && (
              <SavedParseCard
                card={savedCard}
                onFix={handleFixSaved}
                onClose={() => setSavedCard(null)}
                saving={previewSaving}
                t={t}
                dayTranslations={dayTranslations}
                isRTL={isRTL}
              />
            )}

            {hoursCard && (
              <BusinessHoursChatCard
                card={hoursCard}
                onChange={setHoursCard}
                onClose={() => setHoursCard(null)}
                onOpenBusiness={() => { setProviderEditorTab('hours'); setShowProviderProfileEditor(true); }}
                apiBase={API_BASE}
                getAuthHeaders={getAuthHeaders}
                lang={lang}
              />
            )}

            {conflicts.length > 0 && (
              <div className="mt-3 space-y-3">
                {conflicts.map((c, idx) => (
                  <div key={idx} className="bg-amber-50 border border-amber-300 rounded-lg p-4">
                    <div className="flex items-center gap-2 text-amber-800 font-semibold mb-2"><AlertTriangle className="w-5 h-5 text-amber-600" /><span>{t.conflictTitle}{dayTranslations[c.day] || c.day}</span></div>
                    <p className="text-sm text-amber-700 mb-2">"{c.event.title}" ({c.event.startTime}-{c.event.endTime}) {t.conflictOverlaps}</p>
                    <ul className="text-sm text-amber-800 list-disc list-inside mb-3 space-y-1">{c.conflicts.map((cc, i) => <li key={i}>{cc.title} ({cc.startTime}-{cc.endTime})</li>)}</ul>
                    {c.suggestions?.length > 0 && (
                      <div><p className="text-sm font-medium text-amber-800 mb-1">{t.conflictSuggestions}</p>
                        <div className="flex flex-wrap gap-2">{c.suggestions.map((s, i) => (
                          <button key={i} onClick={() => setInputText(`${t.conflictChangeTime} ${s.startTime}-${s.endTime} ${t.slotClickPrefix} ${c.day}`)}
                            className="px-3 py-1.5 text-xs rounded-lg border border-amber-300 bg-white text-amber-800 hover:bg-amber-100 transition">{s.label ? `${s.label}: ` : ''}{s.startTime} - {s.endTime}</button>
                        ))}</div>
                      </div>
                    )}
                    <button onClick={() => { setFreeSlotsDay(c.day); handleOpenFreeSlots(c.day); }}
                      className="mt-2 w-full text-center px-3 py-1.5 text-xs rounded-lg border border-green-300 bg-green-50 text-green-700 hover:bg-green-100 transition flex items-center justify-center gap-1">
                      <Sun className="w-3 h-3" /> {t.seeAllFreeSlots}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          {/* Tips for today: weather, schedule and tasks (rule-based, no AI points) */}
          {(() => {
            const now = new Date();
            const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
            const tomorrowName = dayNamesEn[tomorrow.getDay()];
            return (
              <DailyTipsCard
                lang={lang}
                user={user}
                todayEvents={eventsOnDate([...(schedule.Today || []), ...(schedule[todayName] || [])], now)}
                tomorrowEvents={eventsOnDate(schedule[tomorrowName] || [], tomorrow)}
                onOpenForecast={() => setShowWeather(true)}
                onOpenAlarm={() => setShowAlarmSettings(true)}
                onOpenTasks={() => setShowTasks(true)}
              />
            );
          })()}
          <NextUpCard
            schedule={schedule}
            lang={lang}
            onOpen={(ev) => {
              for (const key of ['Today', todayName]) {
                const idx = (schedule[key] || []).indexOf(ev);
                if (idx >= 0) { handleOpenEditModal(key, idx); return; }
              }
            }}
          />
          {/* Today's tasks as circles (in place of the routines card): tap one to swipe it done / not done / later */}
          <ResumeWorkoutBanner lang={lang} user={user} refreshKey={routinesRefresh} onOpen={id => { setRoutinesOpenId(id); setRoutinesView('today'); }} />
          <TasksTodayCard lang={lang} user={user} todayEvents={eventsOnDate(schedule.Today || [], new Date())} onManage={() => setShowTasks(true)} onOpenChallenge={openChallengePage} />
          {/* Homework from the lecturers' courses I joined (shows only once there is a course) */}
          <HomeworkCard lang={lang} homework={homework} onOpenCourses={openCourses} onOpenItem={setHomeworkDetail} />
          {user && (
            <RemindersPinger lang={lang} user={user} refreshKey={remindersRefresh} onReminders={setReminderList} onOpenReminders={() => setShowReminders(true)} />
          )}

          {/* ── Schedule View with Navigation ── */}
          <div id="home-schedule" className="scroll-mt-4 bg-white p-3.5 sm:p-5 rounded-[24px] shadow-soft">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h2 className="text-[19px] font-extrabold tracking-tight text-[#0E1020]">{t.weeklyScheduleTitle}</h2>
              <div className="flex items-center gap-2">
                {allLocationsInEvents.length > 0 && (
                  <div className="flex items-center gap-1.5 text-xs">
                    <Filter className="w-3 h-3 text-slate-400" />
                    <select value={locationFilter} onChange={e => setLocationFilter(e.target.value)}
                      className="text-xs border border-slate-200 rounded-full px-2.5 py-1 bg-white text-slate-600 focus:ring-1 focus:ring-indigo-500">
                      <option value="all">{t.allLocations}</option>
                      {allLocationsInEvents.map(loc => <option key={loc} value={loc}>{LOCATION_LABELS[loc] || loc}</option>)}
                    </select>
                  </div>
                )}
                <button onClick={handleOpenReschedule}
                  className="flex items-center gap-2 bg-brand-soft text-brand h-9 px-3.5 rounded-full hover:bg-[#E3DEFF] transition-all duration-200 text-xs font-bold">
                  <Wand2 className="w-3.5 h-3.5" /> {t.fixSchedule}
                </button>
              </div>
            </div>

            <ViewNavigation
              currentView={calendarView}
              onViewChange={setCalendarView}
              onPrev={() => setDayOffset(prev => prev - 1)}
              onNext={() => setDayOffset(prev => prev + 1)}
              onToday={() => setDayOffset(0)}
              t={t}
              isRTL={isRTL}
            />

            {/* Day View (default) */}
            {calendarView === 'day' && (
              <DayView
                date={(() => {
                  const d = new Date();
                  d.setDate(d.getDate() + dayOffset);
                  return d;
                })()}
                schedule={schedule}
                dayKey={(() => {
                  const d = new Date();
                  d.setDate(d.getDate() + dayOffset);
                  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
                  return dayNames[d.getDay()];
                })()}
                lang={lang}
                t={t}
                onEditEvent={handleOpenEditModal}
                onToggleTask={handleToggleTask}
                onMoveEvent={handleMoveEvent}
                onRemoveEvent={handleRemoveEvent}
                onSlotClick={handleSlotClick}
                locationFilter={locationFilter}
                LOCATION_LABELS={LOCATION_LABELS}
                reminders={(() => {
                  const d = new Date();
                  d.setDate(d.getDate() + dayOffset);
                  return remindersOnDate(reminderList, d);
                })()}
                onOpenReminders={() => setShowReminders(true)}
                homework={(() => {
                  const d = new Date();
                  d.setDate(d.getDate() + dayOffset);
                  return homeworkOnDate(homework.items, d);
                })()}
                onOpenHomework={setHomeworkDetail}
                user={user}
              />
            )}

            {/* Weekly View: seven-day strip, tap a day to see it (components/WeekStrip) */}
            {calendarView === 'weekly' && (
              <WeekStrip
                lang={lang}
                isRTL={isRTL}
                dayNamesEn={dayNamesEn}
                todayName={todayName}
                getDayEvents={getSortedDayEvents}
                getDayReminders={date => [...homeworkOnDate(homework.items, date).map(h => ({ ...h, isHomework: true })), ...remindersOnDate(reminderList, date)]}
                renderReminder={r => (r.isHomework
                  ? <HomeworkChip key={`hw-${r.id}`} item={r} lang={lang} onClick={setHomeworkDetail} />
                  : <ReminderChip key={r.id} reminder={r} lang={lang} onClick={() => setShowReminders(true)} />)}
                onAddForDay={() => setShowManualEvent(true)}
                renderEvent={(dayKey, event, index) => {
                  const actualIndex = schedule[dayKey]?.findIndex(e => e === event);
                  return (
                <div key={index}
                  className={`group relative p-3.5 rounded-2xl border-r-[3px] bg-white shadow-sm flex flex-col gap-1 hover:shadow-md transition cursor-pointer ${getEventAccent(event)}`}
                  onClick={() => { if (weekWasLongPress()) return; if (actualIndex >= 0) handleOpenEditModal(dayKey, actualIndex); }}
                  {...weekPressHandlers}
                  onPointerDown={e => { weekPressRef.current = actualIndex >= 0 ? { event, day: dayKey, index: actualIndex } : null; weekPressHandlers.onPointerDown(e); }}
                  style={{ WebkitTouchCallout: 'none', WebkitUserSelect: 'none', userSelect: 'none' }}>
                  <button onClick={e => { e.stopPropagation(); if (actualIndex >= 0) handleRemoveEvent(dayKey, actualIndex); }}
                    className="absolute -top-1.5 -left-1.5 opacity-0 group-hover:opacity-100 bg-red-500 text-white rounded-full w-5 h-5 flex items-center justify-center transition shadow-sm z-10">
                    <Trash2 className="w-3 h-3" />
                  </button>
                  <div className="font-semibold text-sm text-slate-800 flex items-center gap-1.5">
                    {event.isSleep && <Moon className="w-3.5 h-3.5 text-indigo-500 shrink-0" />}
                    {event.reminderMinutesBefore > 0 && <Bell className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                    {event.isTask && <CheckSquare className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                    <span className="truncate">{event.title}</span>
                    <Edit3 className="w-3 h-3 text-slate-300 opacity-0 group-hover:opacity-100 transition-opacity mr-auto shrink-0" />
                  </div>
                  <div className="flex items-center gap-1 text-xs text-slate-500">
                    <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                    <span dir="ltr">{formatTimeString(event.startTime, lang)} - {formatTimeString(event.endTime, lang)}</span>
                    {event.isSleep && <span className="text-[10px] text-indigo-500 mr-1">{t.sleepLabel}</span>}
                  </div>
                  {event.reminderMinutesBefore > 0 && (
                    <div className="flex items-center gap-1 text-[10px] text-amber-600">
                      <BellRing className="w-2.5 h-2.5" />
                      <span>{t.reminderColon} {event.reminderMinutesBefore} {t.reminderMinutes}</span>
                    </div>
                  )}
                  {event.isTask && (
                    <div className="flex items-center gap-1 text-[10px] text-emerald-700">
                      <BellRing className="w-2.5 h-2.5" />
                      <span>{(t.taskWithPing || 'Task · ping at {time}').replace('{time}', formatTimeString(event.startTime, lang))}</span>
                    </div>
                  )}
                  {event.location && !event.isTask && (
                    <div className="flex items-center gap-1 text-[10px] text-slate-400">
                      <MapPin className="w-2.5 h-2.5" />
                      <span>{LOCATION_LABELS[event.location] || event.location}</span>
                    </div>
                  )}
                  {event.recurrence && <span className="text-[10px] text-blue-500 font-medium">{recurrenceLabels[event.recurrence] || event.recurrence}</span>}
                </div>
                  );
                }}
              />
            )}

            {weekKindMenu && (
              <EventKindMenu
                event={weekKindMenu.event}
                t={t}
                onClose={() => setWeekKindMenu(null)}
                onPick={isTask => { const m = weekKindMenu; setWeekKindMenu(null); handleToggleTask(m.day, m.index, isTask); }}
              />
            )}

            {/* Monthly & Yearly */}
            {calendarView === 'monthly' && (
              <MonthlyCalendar
                schedule={schedule}
                lang={lang}
                onDayClick={date => {
                  // Open that date in the day view (dayOffset counts days from today).
                  const now = new Date();
                  const today0 = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
                  const picked = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
                  setDayOffset(Math.round((picked - today0) / 86400000));
                  setCalendarView('day');
                  try {
                    const el = typeof document !== 'undefined' ? document.getElementById('home-schedule') : null;
                    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  } catch { /* ignore */ }
                }}
              />
            )}
          </div>
        </main>

        <footer className="max-w-6xl mx-auto mt-8 text-center text-xs text-slate-400 border-t pt-4 px-4">
          <p>{t.footerVersion} {typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : t.footerLocal}</p>
          <div className="flex items-center justify-center gap-3 mt-2">
            <button onClick={() => { window.location.href = '/privacy'; }} className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-600 transition"><Shield className="w-3 h-3" /> {t.footerPrivacy}</button>
            <span className="text-slate-300">·</span>
            <button onClick={() => { window.location.href = '/terms'; }} className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-600 transition"><FileText className="w-3 h-3" /> {t.footerTerms}</button>
          </div>
        </footer>


        {/* ── Bottom Navigation Bar (floating, WhatsApp-style) ── */}
        {renderBottomNav()}

        {/* ── Desktop floating AI button (draggable; removable in settings) ── */}
        <FloatingChatButton
          lang={lang}
          onOpen={() => {
            try { document.getElementById('home-composer')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {}
            setTimeout(() => { try { document.getElementById('home-composer-input')?.focus(); } catch (e) {} }, 250);
          }}
        />
      </div>

      {/* Reschedule Modal */}
      {isRescheduleOpen && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setIsRescheduleOpen(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2"><Wand2 className="text-indigo-600" /> {t.rescheduleTitle}</h3>
              <button onClick={() => setIsRescheduleOpen(false)} className="p-1 rounded-full hover:bg-slate-100"><X className="w-5 h-5 text-slate-500" /></button>
            </div>
            {rescheduleLoading ? (
              <div className="text-center p-8"><Loader2 className="w-8 h-8 text-indigo-600 animate-spin mx-auto mb-4" /><p className="text-slate-600">{t.rescheduleLoading}</p><p className="text-sm text-slate-400">{t.rescheduleLoadingSub}</p></div>
            ) : rescheduleStep === "preview" && reschedulePreview ? (
              <div>
                <p className="text-sm text-slate-600 bg-indigo-50 p-3 rounded-lg border border-indigo-200 mb-4"><span className="font-bold">{t.rescheduleOffer}</span> {reschedulePreview.summary}</p>
                <p className="font-semibold text-slate-800 mb-2">{t.reschedulePreview}</p>
                <div className="max-h-60 overflow-y-auto border rounded-lg p-2 bg-slate-50 text-xs font-mono"><pre>{JSON.stringify(reschedulePreview.newSchedule, null, 2)}</pre></div>
                <div className="mt-6 flex items-center justify-end gap-3">
                  <button onClick={handleOpenReschedule} className="text-sm text-slate-600 hover:text-slate-800">{t.cancel}</button>
                  <button onClick={handleConfirmReschedule} className="px-5 py-2 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700">{t.rescheduleConfirm}</button>
                </div>
              </div>
            ) : rescheduleStep === "choose" && rescheduleDelay ? (
              <div>
                <p className="text-sm text-slate-600 mb-4">{t.rescheduleChooseDelay} <strong>{rescheduleDelay}</strong> {t.rescheduleMinutes}</p>
                <div className="flex flex-col gap-3">
                  {gapsResult?.hasGaps ? (
                    <button onClick={handleMergeGaps} className="w-full text-right p-4 bg-green-50 rounded-lg border border-green-300 hover:bg-green-100 transition">
                      <div className="font-medium text-green-800">{t.mergeGaps}</div>
                      <div className="text-sm text-green-600 mt-1">{t.gapsFound} {gapsResult.gapCount} {t.gapsFound2}</div>
                    </button>
                  ) : (
                    <div className="w-full text-right p-4 bg-slate-50 rounded-lg border border-slate-200"><div className="font-medium text-slate-500">{t.noGaps}</div></div>
                  )}
                  <button onClick={handleShiftEvents} className="w-full text-right p-4 bg-indigo-50 rounded-lg border border-indigo-300 hover:bg-indigo-100 transition">
                    <div className="font-medium text-indigo-800">{t.shiftAll} {rescheduleDelay} {t.shiftAll2}</div>
                  </button>
                </div>
                {rescheduleError && <div className="flex items-center gap-2 text-red-600 text-sm mt-4 bg-red-50 p-3 rounded-lg border border-red-200"><AlertCircle className="w-4 h-4" /><span>{rescheduleError}</span></div>}
              </div>
            ) : (
              <div>
                <p className="text-sm text-slate-600 mb-4">{t.chooseDelay}</p>
                <div className="flex flex-col gap-3">
                  {[{ label: t.delay30, delay: 30 }, { label: t.delay1hour, delay: 60 }, { label: t.delayTomorrow, delay: null }].map(item => (
                    <button key={item.label} onClick={() => item.delay ? handleDelaySelected(item.delay) : handleReschedule(item.label)}
                      className="w-full text-right p-3 bg-slate-50 rounded-lg border border-slate-200 hover:bg-indigo-50 hover:border-indigo-300 transition">{item.label}</button>
                  ))}
                </div>
                <div className="mt-4 pt-3 border-t border-slate-200">
                  <p className="text-xs font-semibold text-slate-500 mb-2">{t.rescheduleQuickActions}</p>
                  <div className="flex flex-col gap-2">
                    <button onClick={async () => {
                      setRescheduleQuickActionLoading(true);
                      try {
                        const res = await fetch(`${API_BASE}/api/reschedule/merge-gaps`, {
                          method: "POST", headers: { "Content-Type": "application/json", ...getAuthHeaders() }, credentials: "include"
                        });
                        const data = await res.json();
                        if (res.ok) {
                          setReschedulePreview(data);
                          setRescheduleStep("preview");
                        } else {
                          setRescheduleError(data.error || "Failed");
                        }
                      } catch (err) { setRescheduleError(err.message); }
                      finally { setRescheduleQuickActionLoading(false); }
                    }} disabled={rescheduleQuickActionLoading}
                      className="w-full text-right p-3 bg-amber-50 rounded-lg border border-amber-200 hover:bg-amber-100 transition disabled:opacity-50">
                      <div className="font-medium text-amber-800 text-sm">{t.rescheduleMergeGaps}</div>
                    </button>
                    <button onClick={() => handleReschedule(t.delayTomorrow)}
                      disabled={rescheduleQuickActionLoading}
                      className="w-full text-right p-3 bg-sky-50 rounded-lg border border-sky-200 hover:bg-sky-100 transition disabled:opacity-50">
                      <div className="font-medium text-sky-800 text-sm">{t.rescheduleMovePending}</div>
                    </button>
                    <button onClick={() => handleReschedule(t.rescheduleAddBreak)}
                      disabled={rescheduleQuickActionLoading}
                      className="w-full text-right p-3 bg-emerald-50 rounded-lg border border-emerald-200 hover:bg-emerald-100 transition disabled:opacity-50">
                      <div className="font-medium text-emerald-800 text-sm">{t.rescheduleAddBreak}</div>
                    </button>
                  </div>
                </div>
                <div className="mt-4 pt-3 border-t border-slate-200">
                  <p className="text-xs font-semibold text-slate-500 mb-2">{t.rescheduleFreeText}</p>
                  <div className="flex gap-2">
                    <input type="text" value={rescheduleCustomText} onChange={e => setRescheduleCustomText(e.target.value)}
                      placeholder={t.rescheduleCustomPlaceholder}
                      className="flex-1 px-3 py-2 border rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                      onKeyDown={async e => {
                        if (e.key === 'Enter' && rescheduleCustomText.trim()) {
                          setRescheduleCustomLoading(true);
                          await handleReschedule(rescheduleCustomText.trim());
                          setRescheduleCustomLoading(false);
                        }
                      }}
                    />
                    <button onClick={async () => {
                      if (!rescheduleCustomText.trim()) return;
                      setRescheduleCustomLoading(true);
                      await handleReschedule(rescheduleCustomText.trim());
                      setRescheduleCustomLoading(false);
                    }} disabled={rescheduleCustomLoading || !rescheduleCustomText.trim()}
                      className="px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700 transition disabled:bg-indigo-400 shrink-0">
                      {rescheduleCustomLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : t.rescheduleCustomSubmit}
                    </button>
                  </div>
                </div>
                {rescheduleError && <div className="flex items-center gap-2 text-red-600 text-sm mt-4 bg-red-50 p-3 rounded-lg border border-red-200"><AlertCircle className="w-4 h-4" /><span>{rescheduleError}</span></div>}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Free Slots Modal */}
      {isFreeSlotsOpen && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setIsFreeSlotsOpen(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2"><Sun className="text-green-600" /> {t.freeSlotsTitle}</h3>
              <button onClick={() => setIsFreeSlotsOpen(false)} className="p-1 rounded-full hover:bg-slate-100"><X className="w-5 h-5 text-slate-500" /></button>
            </div>
            {freeSlotsLoading ? (
              <div className="text-center p-8"><Loader2 className="w-8 h-8 text-green-600 animate-spin mx-auto mb-4" /><p className="text-slate-600">{t.freeSlotsLoading}</p></div>
            ) : freeSlotsError ? (
              <div className="flex items-center gap-2 text-red-600 text-sm bg-red-50 p-3 rounded-lg border border-red-200"><AlertCircle className="w-4 h-4" /><span>{freeSlotsError}</span></div>
            ) : freeSlotsData && (
              <div>
                <p className="text-sm text-slate-600 mb-3">{t.freeSlotsFound} <strong>{freeSlotsData.totalFreeSlots}</strong> {t.freeSlotsRequested} {t.slotClickPrefix} {dayTranslations[freeSlotsData.day] || freeSlotsData.day} ({freeSlotsData.requestedDurationMinutes} {t.freeSlotMinutes}):</p>
                {freeSlotsData.freeSlots.length === 0 ? (
                  <p className="text-sm text-slate-500 bg-slate-50 p-3 rounded-lg">{t.noFreeSlots}</p>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto">
                    {freeSlotsData.freeSlots.map((slot, i) => (
                      <button key={i} onClick={() => { const ttl = prompt(t.freeSlotPrompt); if (ttl) handleSelectFreeSlot(slot, ttl); }}
                        className="w-full text-right p-3 bg-green-50 rounded-lg border border-green-200 hover:bg-green-100 transition">
                        <div className="font-medium text-green-800">🕐 {slot.startTime} - {slot.endTime}</div>
                        <div className="text-xs text-green-600 mt-0.5">{t.freeSlotDuration} {slot.durationMinutes} {t.freeSlotMinutes}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Event Edit Modal */}
      {editModalData && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setEditModalData(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2"><Edit3 className="text-blue-600" /> {t.eventEditTitle}</h3>
              <button onClick={() => setEditModalData(null)} className="p-1 rounded-full hover:bg-slate-100"><X className="w-5 h-5 text-slate-500" /></button>
            </div>
            <div className="space-y-4 max-h-[65vh] overflow-y-auto">
              <MeetLinkCard link={meetLinkOf(editModalData.event)} lang={lang} />
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">{t.editTitle}</label>
                <input type="text" value={editModalData.event.title} onChange={e => handleEditInputChange('title', e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">{t.editStartTime}</label>
                <input type="text" value={editModalData.event.startTime} onChange={e => handleEditInputChange('startTime', e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg text-sm text-slate-800 font-mono focus:ring-2 focus:ring-blue-500 focus:border-transparent" placeholder="HH:MM AM/PM" dir="ltr" />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">{t.editEndTime}</label>
                <input type="text" value={editModalData.event.endTime} onChange={e => handleEditInputChange('endTime', e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg text-sm text-slate-800 font-mono focus:ring-2 focus:ring-blue-500 focus:border-transparent" placeholder="HH:MM AM/PM" dir="ltr" />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">{t.editRecurrence}</label>
                <select value={editModalData.event.recurrence || 'weekly'} onChange={e => handleEditInputChange('recurrence', e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent">
                  {RECURRENCE_OPTIONS(lang).map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                </select>
                <div className="mt-2">
                  <label className="block text-xs font-medium text-slate-500 mb-1">{t.recurrenceEndLabel || 'Ends'}</label>
                  <select
                    value={editModalData.event.recurrenceEndType || 'never'}
                    onChange={e => {
                      const val = e.target.value;
                      handleEditInputChange('recurrenceEndType', val);
                      if (val === 'never') {
                        handleEditInputChange('recurrenceEndDate', '');
                      }
                    }}
                    className="w-full px-3 py-2 border rounded-lg text-sm text-slate-800 bg-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  >
                    <option value="never">{t.recurrenceNeverEnds || 'Never Ends'}</option>
                    <option value="date">{t.recurrenceEndsOnDate || 'Ends on date...'}</option>
                  </select>
                  {editModalData.event.recurrenceEndType === 'date' && (
                    <input type="date" value={editModalData.event.recurrenceEndDate || ''} onChange={e => handleEditInputChange('recurrenceEndDate', e.target.value)}
                      className="mt-2 w-full px-3 py-2 border rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
                  )}
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1 flex items-center gap-1">
                  <Bell className="w-4 h-4 text-amber-500" /> {t.reminderLabel}
                </label>
                <select value={editModalData.event.reminderMinutesBefore || 0} onChange={e => handleEditInputChange('reminderMinutesBefore', parseInt(e.target.value))}
                  className="w-full px-3 py-2 border rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent">
                  {REMINDER_MINUTES_OPTIONS(lang).map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <input type="checkbox" id="isSleep" checked={editModalData.event.isSleep || false} onChange={e => handleEditInputChange('isSleep', e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                <label htmlFor="isSleep" className="text-sm text-slate-700 flex items-center gap-1"><Moon className="w-3.5 h-3.5 text-indigo-500" /> {t.editSleepLabel}</label>
              </div>
            </div>
            <div className="mt-6 flex items-center justify-end gap-3">
              <button onClick={() => setEditModalData(null)} className="text-sm text-slate-600 hover:text-slate-800">{t.cancel}</button>
              <button onClick={handleEditEvent} disabled={editLoading}
                className="flex items-center gap-2 px-5 py-2 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 disabled:bg-blue-400 transition">
                {editLoading ? <><Loader2 className="w-4 h-4 animate-spin" /> {t.update}</> : <><Check className="w-4 h-4" /> {t.saveChanges}</>}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Day Detail Modal */}
      {dayDetailModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setDayDetailModal(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4 shrink-0">
              <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                <CalendarDays className="w-5 h-5 text-blue-600" />
                {t.dayDetailTitle}: {dayDetailModal.dayLabel}
                <span className="text-sm font-normal text-slate-400">({dayDetailModal.events.length} {t.dayDetailEvents})</span>
              </h3>
              <button onClick={() => setDayDetailModal(null)} className="p-1 rounded-full hover:bg-slate-100"><X className="w-5 h-5 text-slate-500" /></button>
            </div>
            {dayDetailModal.events.length === 0 ? (
              <div className="flex-1 flex items-center justify-center"><p className="text-sm text-slate-400">{t.noEvents}</p></div>
            ) : (
              <div className="flex-1 overflow-y-auto space-y-2 pr-1">
                {dayDetailModal.events.map((event, index) => {
                  const actualIndex = schedule[dayDetailModal.dayKey]?.findIndex(e => e === event);
                  return (
                    <div key={index}
                      className={`group relative p-4 rounded-xl border-r-[3px] flex flex-col gap-2 hover:shadow-md transition cursor-pointer ${getEventAccent(event)}`}
                      onClick={() => { if (actualIndex >= 0) { setDayDetailModal(null); handleOpenEditModal(dayDetailModal.dayKey, actualIndex); } }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-semibold text-sm text-slate-800 flex items-center gap-1.5 flex-1 min-w-0">
                          {event.isSleep && <Moon className="w-3.5 h-3.5 text-indigo-500 shrink-0" />}
                          {event.reminderMinutesBefore > 0 && <Bell className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                          <span className="truncate">{event.title}</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {actualIndex >= 0 && (
                            <button onClick={e => { e.stopPropagation(); handleRemoveEvent(dayDetailModal.dayKey, actualIndex); setDayDetailModal(prev => prev ? { ...prev, events: prev.events.filter((_, i) => i !== index) } : null); }}
                              className="p-1.5 rounded-lg bg-red-50 text-red-500 hover:bg-red-100 transition opacity-0 group-hover:opacity-100" title={t.delete || 'מחק'}>
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <Edit3 className="w-3.5 h-3.5 text-slate-300 opacity-0 group-hover:opacity-100 transition-opacity" />
                        </div>
                      </div>
                      <div className="flex items-center gap-1 text-xs text-slate-500">
                        <Clock className="w-3 h-3 text-slate-400" />
                        <span dir="ltr" className="font-medium">{event.startTime} - {event.endTime}</span>
                        {event.isSleep && <span className="text-[10px] text-indigo-500 mr-1 bg-indigo-100 px-1.5 py-0.5 rounded">{t.sleepLabel}</span>}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400">
                        {event.location && <span className="flex items-center gap-1"><MapPin className="w-2.5 h-2.5" />{LOCATION_LABELS[event.location] || event.location}</span>}
                        {event.recurrence && <span className="text-blue-500 font-medium">{recurrenceLabels[event.recurrence] || event.recurrence}</span>}
                        {event.reminderMinutesBefore > 0 && <span className="flex items-center gap-1 text-amber-600"><BellRing className="w-2.5 h-2.5" />{t.reminderColon} {event.reminderMinutesBefore} {t.reminderMinutes}</span>}
                      </div>
                      {event.place && (
                        <a href={wazeNavigateUrl(event.place)} target="_blank" rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 bg-sky-50 border border-sky-200 rounded-lg px-2.5 py-1.5 hover:bg-sky-100">
                          <MapPin className="w-3.5 h-3.5" />
                          <span>{t.navigateWaze || 'Navigate in Waze'}: {event.place}</span>
                        </a>
                      )}
                      {event.hasAdvice && event.aiAdvice && (
                        <div className="bg-amber-50 border border-amber-200 rounded-lg p-2 text-xs text-amber-900">
                          <div className="flex items-start gap-1.5"><span className="text-sm">💡</span><span>{event.aiAdvice}</span></div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <div className="mt-4 pt-3 border-t border-slate-100 shrink-0 flex items-center justify-between">
              <p className="text-xs text-slate-400">{t.dayDetailTotal} {dayDetailModal.events.length} {t.dayDetailEvents}</p>
              <button onClick={() => setDayDetailModal(null)} className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800 bg-slate-50 hover:bg-slate-100 rounded-lg transition">{t.close}</button>
            </div>
          </div>
        </div>
      )}

      {/* PWA Install Popup */}
      {showPwaPopup && !isStandalone() && !isNativeApp() && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-[9999]" onClick={handleDismissPwa}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6" onClick={e => e.stopPropagation()}>
            {installPrompt && (
              <div className="text-center">
                <div className="w-16 h-16 bg-gradient-to-br from-blue-500 to-purple-600 rounded-full flex items-center justify-center mx-auto mb-4 shadow-lg">
                  <Download className="w-8 h-8 text-white" />
                </div>
                <h3 className="text-lg font-bold text-slate-800 mb-2">{t.pwaInstall}</h3>
                <p className="text-sm text-slate-500 mb-6">{t.pwaInstallDesc}</p>
                <button onClick={handleInstallClick}
                  className="w-full px-4 py-3 bg-gradient-to-r from-blue-500 to-purple-600 text-white rounded-xl font-bold text-sm shadow-lg hover:shadow-xl transition">
                  {t.pwaInstallButton}
                </button>
              </div>
            )}
            {isIosSafari() && !installPrompt && (
              <div className="text-center">
                <div className="w-16 h-16 bg-gradient-to-br from-blue-500 to-cyan-500 rounded-full flex items-center justify-center mx-auto mb-4 shadow-lg">
                  <Download className="w-8 h-8 text-white" />
                </div>
                <h3 className="text-lg font-bold text-slate-800 mb-2">{t.pwaIosSafariTitle}</h3>
                <p className="text-sm text-slate-500 mb-4">{t.pwaIosSafariDesc}</p>
                <div className="bg-slate-50 rounded-lg p-4 text-right space-y-2 mb-4">
                  <div className="flex items-center gap-2 text-sm text-slate-700">
                    <span className="w-8 h-8 bg-blue-100 text-blue-600 rounded-full flex items-center justify-center text-xs font-bold shrink-0">1</span>
                    <span>{t.pwaIosSafariStep1}</span>
                  </div>
                  <div className="flex items-center gap-2 text-sm text-slate-700">
                    <span className="w-8 h-8 bg-blue-100 text-blue-600 rounded-full flex items-center justify-center text-xs font-bold shrink-0">2</span>
                    <span>{t.pwaIosSafariStep2}</span>
                  </div>
                  <div className="flex items-center gap-2 text-sm text-slate-700">
                    <span className="w-8 h-8 bg-blue-100 text-blue-600 rounded-full flex items-center justify-center text-xs font-bold shrink-0">3</span>
                    <span>{t.pwaIosSafariStep3}</span>
                  </div>
                </div>
              </div>
            )}
            {isIosNonSafari() && !installPrompt && (
              <div className="text-center">
                <div className="w-16 h-16 bg-gradient-to-br from-amber-400 to-orange-500 rounded-full flex items-center justify-center mx-auto mb-4 shadow-lg">
                  <ExternalLink className="w-8 h-8 text-white" />
                </div>
                <h3 className="text-lg font-bold text-slate-800 mb-2">{t.pwaOpenInSafari}</h3>
                <p className="text-sm text-slate-500 mb-6">{t.pwaOpenInSafariDesc}</p>
                <button onClick={() => { window.location.href = window.location.href; }}
                  className="w-full px-4 py-3 bg-gradient-to-r from-amber-400 to-orange-500 text-white rounded-xl font-bold text-sm shadow-lg hover:shadow-xl transition">
                  {t.pwaOpenInSafari}
                </button>
              </div>
            )}
            <button onClick={handleDismissPwa} className="w-full mt-3 text-sm text-slate-400 hover:text-slate-600 py-2 transition">{t.cancel}</button>
          </div>
        </div>
      )}

      {/* Smart PWA Install Banner */}
      {showPwaBanner && !isStandalone() && !isNativeApp() && (
        <div className="fixed bottom-0 left-0 right-0 z-[9999] p-4 animate-slide-up" style={{ marginBottom: '60px' }}>
          <div className="max-w-md mx-auto bg-white rounded-xl shadow-2xl border border-slate-200 p-4 flex items-center gap-3">
            <div className="w-10 h-10 bg-gradient-to-br from-blue-500 to-purple-600 rounded-full flex items-center justify-center shrink-0">
              <Download className="w-5 h-5 text-white" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-slate-800">{t.pwaInstallBanner}</p>
            </div>
            <button onClick={handlePwaBannerInstall}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition shrink-0">
              {installPrompt ? t.pwaInstallBannerAndroid : (isIosSafari() ? t.pwaInstallBannerIos : t.pwaInstallBannerAndroid)}
            </button>
            <button onClick={handleDismissPwaBanner} className="text-slate-400 hover:text-slate-600 shrink-0">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
      )}

      {/* Smart Auth Login Prompt Modal */}
      {showLoginPrompt && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-[9999]" onClick={() => setShowLoginPrompt(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 text-center" onClick={e => e.stopPropagation()}>
            <div className="w-16 h-16 bg-blue-100 rounded-full flex items-center justify-center mx-auto mb-4">
              <LogIn className="w-8 h-8 text-blue-600" />
            </div>
            <h3 className="text-lg font-bold text-slate-800 mb-2">{t.loginToSave}</h3>
            <p className="text-sm text-slate-500 mb-6">{t.loginToSaveDesc}</p>
            <button onClick={() => handleLogin(lang)} className="w-full px-4 py-3 bg-blue-600 text-white rounded-xl font-medium hover:bg-blue-700 transition shadow-lg">{t.loginWithGoogle}</button>
            <button onClick={() => setShowLoginPrompt(false)} className="w-full mt-3 text-sm text-slate-400 hover:text-slate-600 py-2 transition">{t.cancel}</button>
          </div>
        </div>
      )}

      <InAppCreditsSheet
        open={!!iapSheet}
        outOfCredits={iapSheet === 'out'}
        onClose={() => setIapSheet(null)}
        lang={lang}
        user={user}
        credits={user ? normalizeCredits(user.aiCredits) : undefined}
        onPurchased={notifyCreditsPurchased}
      />

      {/* AI Credits Exhausted Modal */}
      {showCreditsModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-[9999]" onClick={() => setShowCreditsModal(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 text-center" onClick={e => e.stopPropagation()}>
            <div className="w-16 h-16 bg-gradient-to-br from-red-400 to-orange-500 rounded-full flex items-center justify-center mx-auto mb-4 shadow-lg">
              <AlertTriangle className="w-8 h-8 text-white" />
            </div>
            <h3 className="text-lg font-bold text-slate-800 mb-2">{lang === 'he' ? 'נגמרו לך הקרדיטים!' : 'You are out of credits!'}</h3>
            <p className="text-sm text-slate-500 mb-6">{creditsError || (lang === 'he' ? 'נגמרו לך הקרדיטים! אנא רכוש חבילת פעולות נוספת כדי להמשיך להשתמש ב-AI.' : 'You ran out of credits! Please purchase an additional action pack to continue using the AI.')}</p>
            {!isNativeApp() ? (
              <button
                onClick={() => { setShowCreditsModal(false); handleBuyCredits(); }}
                disabled={checkoutLoading}
                className="w-full px-4 py-3 bg-gradient-to-r from-amber-400 to-orange-500 text-white rounded-xl font-bold transition shadow-lg flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <Zap className="w-4 h-4" /> {lang === 'he' ? 'לרכישת קרדיטים' : 'Get more credits'}
              </button>
            ) : (
              <button onClick={() => setShowCreditsModal(false)} className="w-full px-4 py-3 bg-blue-600 text-white rounded-xl font-medium hover:bg-blue-700 transition shadow-lg">{lang === 'he' ? 'הבנתי' : 'Got it'}</button>
            )}
            <button onClick={() => setShowCreditsModal(false)} className="w-full mt-3 text-sm text-slate-400 hover:text-slate-600 py-2 transition">{t.cancel}</button>
          </div>
        </div>
      )}

      {/* Guest Usage Limit Modal */}
      {showGuestLimitModal && !user && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-[9999]" onClick={() => setShowGuestLimitModal(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 text-center" onClick={e => e.stopPropagation()}>
            <div className="w-16 h-16 bg-gradient-to-br from-amber-400 to-orange-500 rounded-full flex items-center justify-center mx-auto mb-4 shadow-lg">
              <Sparkles className="w-8 h-8 text-white" />
            </div>
            <h3 className="text-lg font-bold text-slate-800 mb-2">{t.guestLimitTitle}</h3>
            <p className="text-sm text-slate-500 mb-6">{t.guestLimitDesc}</p>
            {promoActive && (
              <p className="-mt-3 mb-5 text-sm font-semibold text-violet-700">{lang === 'he' ? 'ומי שנרשם עכשיו עם Google או Apple מקבל חודש Pro מתנה 🎁' : 'Sign up now with Google or Apple and get a free Pro month 🎁'}</p>
            )}
            <button onClick={() => handleLogin(lang)} className="w-full px-4 py-3 bg-blue-600 text-white rounded-xl font-medium hover:bg-blue-700 transition shadow-lg flex items-center justify-center gap-2"><LogIn className="w-4 h-4" /> {t.loginWithGoogle}</button>
            <button onClick={() => { setShowGuestLimitModal(false); setAuthError(''); setShowEmailAuth(true); setAuthMode('login'); }}
              className="w-full mt-2 px-4 py-3 bg-white border border-slate-300 text-slate-700 rounded-xl font-medium hover:bg-slate-50 transition shadow-sm flex items-center justify-center gap-2"><Mail className="w-4 h-4" /> {lang === 'he' ? 'התחבר עם אימייל' : 'Login with Email'}</button>
            <button onClick={() => setShowGuestLimitModal(false)} className="w-full mt-3 text-sm text-slate-400 hover:text-slate-600 py-2 transition">{t.cancel}</button>
          </div>
        </div>
      )}

      {/* Email/Password Auth Modal */}
      {emailAuthModal}

      {/* Manual Event Form Modal */}
      {showManualEvent && (
        <ManualEventForm
          t={t}
          lang={lang}
          user={user}
          authLoading={authLoading}
          onClose={() => setShowManualEvent(false)}
          onSuccess={() => {
            setShowManualEvent(false);
            fetchSchedule();
          }}
        />
      )}

      {/* Send Calendar Invite Modal */}
      {showSendInvite && (
        <SendInvite
          lang={lang}
          user={user}
          onClose={() => setShowSendInvite(false)}
          onSent={() => fetchSchedule()}
        />
      )}

      {/* Meeting Wizard Modal */}
      {showWizard && (
        <MeetingWizard schedule={schedule} lang={lang} t={t} hostName={user?.name || user?.displayName || user?.email || 'Host'} locationId={selectedLocation} onClose={() => setShowWizard(false)} />
      )}

      {/* History Modal */}
      <HistoryModal
        isOpen={showHistoryModal}
        onClose={() => setShowHistoryModal(false)}
        t={t}
        lang={lang}
        onUndoSuccess={() => {
          // After undoing, refresh the schedule
          fetchSchedule();
          setSuccess(lang === 'he' ? '✅ הפעולה בוטלה בהצלחה!' : '✅ Action undone successfully!');
        }}
      />

      {/* Sidebar Drawer */}
      <SidebarDrawer
        isOpen={isSidebarOpen}
        // Slides in from the avatar's side: right in Hebrew, left in English.
        side={lang === 'he' ? 'right' : 'left'}
        onClose={() => setIsSidebarOpen(false)}
        schedule={schedule}
        lang={lang}
        onLangChange={(newLang) => {
          setLang(newLang);
          safeStorage.setItem('calendai-lang', newLang);
        }}
        t={t}
        user={user}
        isPro={isPro}
        onOpenNativePaywall={() => setIapSheet('menu')}
        onOpenPlans={() => { setIsSidebarOpen(false); setShowPlans(true); }}
        onOpenBusiness={() => { setIsSidebarOpen(false); setShowProviderProfileEditor(true); }}
        onOpenGuide={() => { setIsSidebarOpen(false); setShowGuide(true); }}
        onLogout={handleLogoutToLanding}
        onLogin={openSignIn}
        initialTab={drawerTab}
        title={drawerTab === 'analytics' ? getNavLabels(lang).analytics : getNavLabels(lang).me}
        selectedLocation={profileLocation !== 'none' ? profileLocation : selectedLocation}
        onLocationChange={(loc) => {
          setProfileLocation(loc);
          try { safeStorage.setItem('calendai-profile-location', loc); } catch (e) {}
          // Picking a city also means living in its time zone.
          if (PRESET_LOCATIONS[loc]) handleTimezoneChange(PRESET_LOCATIONS[loc]);
        }}
        selectedTimezone={selectedTimezone}
        onTimezoneChange={handleTimezoneChange}
        timezoneOptions={timezoneOptions}
      />

      {showGuide && <FirstRunGuide lang={lang} onClose={closeGuide} />}

      {friendGift && <FriendGiftModal lang={lang} title={friendGift.title} body={friendGift.body} onClose={() => setFriendGift(null)} />}

      {/* Signed in but has not ticked the current Terms yet (Google/Microsoft/Apple sign-up, or Terms changed) */}
      {isAuthenticated && user?.currentTermsVersion && user.termsVersion !== user.currentTermsVersion && (
        <TermsAcceptModal
          lang={lang}
          version={user.currentTermsVersion}
          onAccepted={(data) => {
            const next = { ...user, termsVersion: data.termsVersion, termsAcceptedAt: data.termsAcceptedAt };
            if (setUser) setUser(next);
            try { safeStorage.setItem('calendai-user', JSON.stringify(next)); } catch (e) {}
          }}
          onSignOut={handleLogoutToLanding}
        />
      )}

      {/* Smart alarm: always mounted so it can ring from any screen */}
      <SmartAlarm
        lang={lang}
        t={t}
        schedule={schedule}
        settingsOpen={showAlarmSettings}
        onCloseSettings={() => setShowAlarmSettings(false)}
      />

      {/* Public Goals & Challenges Modal */}
      {showPublicGoals && (
        <PublicGoals
          lang={lang}
          user={user}
          onClose={() => { setShowPublicGoals(false); setPublicGoalsCreate(null); }}
          startCreating={!!publicGoalsCreate}
          initialTitle={publicGoalsCreate?.title || ''}
          onJoinChallenge={(goal) => {
            fetchSchedule();
            notifyTasksChanged();
            setSuccess(lang === "he" ? "🎯 הצטרפת לאתגר! הוא מופיע עכשיו במשימות של היום." : "🎯 Joined the challenge! It now shows in today's tasks.");
          }}
          onViewChallenge={(goalId) => {
            setSelectedChallengeId(goalId);
            setShowChallengeDetail(true);
          }}
        />
      )}

      {/* Challenge Detail Modal */}
      {showChallengeDetail && selectedChallengeId && (
        <ChallengeCommunity
          key={selectedChallengeId}
          goalId={selectedChallengeId}
          lang={lang}
          user={user}
          onClose={() => {
            setShowChallengeDetail(false);
            setSelectedChallengeId(null);
          }}
          onJoinChallenge={(goal) => {
            fetchSchedule();
            notifyTasksChanged();
            setSuccess(lang === "he" ? "🎯 הצטרפת לאתגר! הוא מופיע עכשיו במשימות של היום." : "🎯 Joined the challenge! It now shows in today's tasks.");
          }}
        />
      )}

      {/* Provider Directory Modal */}
      {showProviderDirectory && (
        <Suspense fallback={null}>
          <ProviderDirectory
            lang={lang}
            user={user}
            onClose={() => setShowProviderDirectory(false)}
            onSelectProvider={(providerId) => {
              setSelectedProviderId(providerId);
              setShowProviderBooking(true);
            }}
          />
        </Suspense>
      )}

      {/* Provider Booking Modal */}
      {showProviderBooking && selectedProviderId && (
        <Suspense fallback={null}>
          <ProviderBookingView
            providerId={selectedProviderId}
            lang={lang}
            user={user}
            onClose={() => {
              setShowProviderBooking(false);
              setSelectedProviderId(null);
            }}
            onBookingConfirmed={fetchSchedule}
          />
        </Suspense>
      )}

      {/* Provider Profile Editor Modal */}
      {showProviderProfileEditor && (
        <Suspense fallback={null}>
          <ProviderProfileEditor
            lang={lang}
            user={user}
            onClose={() => { setShowProviderProfileEditor(false); setProviderEditorTab(null); }}
            onBookingCancelled={fetchSchedule}
            initialTab={providerEditorTab || undefined}
          />
        </Suspense>
      )}

      {/* Recurring reminders ("every day at 8: take a pill") */}
      {showReminders && (
        <Reminders
          lang={lang}
          user={user}
          onClose={() => { setShowReminders(false); setRemindersRefresh(n => n + 1); }}
          onChanged={() => setRemindersRefresh(n => n + 1)}
          onRequireLogin={() => { setShowReminders(false); handleLogin(lang); }}
        />
      )}

      {showWeather && (
        <WeatherSheet lang={lang} onClose={() => setShowWeather(false)} />
      )}
      {meetingsSheet && (
          <MeetingsSheet
            key={meetingsSheet.code || meetingsSheet.id || 'meetings'}
            lang={lang}
            user={user}
            initialCode={meetingsSheet.code || null}
            initialId={meetingsSheet.id || null}
            onClose={() => { setMeetingsSheet(null); clearPendingMeeting(); fetchSchedule && fetchSchedule(); }}
            onRequireLogin={() => { setMeetingsSheet(null); if (currentView !== 'landing') handleLogin(lang); }}
          />
      )}
      {coursesSheet && (
        <CoursesSheet
          key={coursesSheet.code || 'courses'}
          lang={lang}
          user={user}
          initialCode={coursesSheet.code || null}
          onClose={() => { setCoursesSheet(null); clearPendingCourse(); homework.reload(); }}
          onRequireLogin={() => { setCoursesSheet(null); if (currentView !== 'landing') handleLogin(lang); }}
        />
      )}
      {homeworkDetail && (
        <HomeworkDetail lang={lang} item={homeworkDetail} onClose={() => { setHomeworkDetail(null); homework.reload(); }} onToggle={homework.setDone} />
      )}
      {showTasks && (
        <TasksSheet lang={lang} user={user} todayEvents={eventsOnDate(schedule.Today || [], new Date())} onClose={() => setShowTasks(false)} onOpenChallenge={openChallengePage} />
      )}
      {showPlans && !isNativeApp() && (
        <PlansSheet
          lang={lang}
          user={user}
          credits={user ? normalizeCredits(user.aiCredits) : undefined}
          busy={checkoutLoading}
          onBuy={product => startWebCheckout(product)}
          onClose={() => setShowPlans(false)}
        />
      )}

      {/* Routines, progress and shared challenges */}
      {routinesView && (
        <Routines
          lang={lang}
          user={user}
          initialTab={routinesView || 'today'}
          initialOpenId={routinesOpenId}
          sharedCode={user ? sharedRoutineCode : null}
          onSharedHandled={() => { clearSharedRoutineParam(); setSharedRoutineCode(null); }}
          onClose={() => { setRoutinesView(null); setRoutinesOpenId(null); setRoutinesRefresh(n => n + 1); }}
          onChanged={() => setRoutinesRefresh(n => n + 1)}
          onRequireLogin={() => { setRoutinesView(null); handleLogin(lang); }}
        />
      )}

      {/* Daily Journal Modal */}
      <DailyJournal
        isOpen={showJournal}
        onClose={() => setShowJournal(false)}
        lang={lang}
        t={t}
        user={user}
      />

      {/* Expected Expenses Modal */}
      {showExpenses && (
        <Suspense fallback={null}>
          <ExpectedExpenses
            lang={lang}
            prefill={expensePrefill}
            onConsumedPrefill={() => setExpensePrefill(null)}
            onClose={() => setShowExpenses(false)}
          />
        </Suspense>
      )}

      {/* Expected-Expense Suggestion Banners — shown after the AI schedules a
          cost-bearing life event (e.g. "חתונה ב-15/3"), one at a time. */}
      {!showExpenses && expenseSuggestions.length > 0 && (
        <div className="fixed bottom-4 inset-x-4 sm:inset-x-auto sm:right-4 sm:left-auto z-[9998] max-w-sm mx-auto sm:mx-0" dir={isRTL ? 'rtl' : 'ltr'}>
          <div className="bg-white border border-emerald-200 shadow-xl rounded-2xl p-4 flex items-start gap-3">
            <span className="text-2xl">💰</span>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-slate-800">
                {lang === 'he'
                  ? `רוצה לעקוב אחרי ההוצאה הצפויה של "${expenseSuggestions[0].title}"?`
                  : `Want to track the expected expense for "${expenseSuggestions[0].title}"?`}
              </p>
              <div className="flex gap-2 mt-2">
                <button
                  onClick={() => {
                    setExpensePrefill(expenseSuggestions[0]);
                    setShowExpenses(true);
                    setExpenseSuggestions(prev => prev.slice(1));
                  }}
                  className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-medium hover:bg-emerald-700 transition"
                >
                  {lang === 'he' ? '➕ הוסף כהוצאה צפויה' : '➕ Add as Expected Expense'}
                </button>
                <button
                  onClick={() => setExpenseSuggestions(prev => prev.slice(1))}
                  className="px-3 py-1.5 bg-gray-100 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-200 transition"
                >
                  {lang === 'he' ? 'לא כעת' : 'Not now'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ── Root App ──
function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Suspense fallback={<LuxuryLoader />}>
          <AppRoutes />
        </Suspense>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default function AppWithBoundary() {
  return (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}
