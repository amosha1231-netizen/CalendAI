import React, { useState, useEffect, useCallback } from "react";
import { X, Loader2, Check, Plus, Trash2, Briefcase, CalendarClock, Ban, Link2, Copy, ExternalLink, Phone, MessageCircle, Pencil, Wand2, CreditCard, CircleCheck } from "lucide-react";
import { TermsCheckbox } from "./TermsAcceptModal";
import safeStorage from "../utils/safeStorage";
import { formatDateShort, businessPageUrl } from "../utils/businessTime";
import BusinessHoursGrid, { ClosedDatesEditor, ExtraHoursEditor } from "./BusinessHoursGrid";

// The sections of "My business", one tab each.
const TABS = [
  { id: "store", he: "החנות", en: "Store" },
  { id: "hours", he: "שעות לתורים", en: "Booking hours" },
  { id: "bookings", he: "תורים", en: "Appointments" },
  { id: "services", he: "שירותים", en: "Services" },
  { id: "payment", he: "תשלום", en: "Payment" },
];

const NOTICE_OPTIONS = [0, 30, 60, 120, 180, 720, 1440];
const DAYS_AHEAD_OPTIONS = [7, 14, 30, 60, 90, 180];

function noticeLabel(min, lang) {
  if (min === 0) return lang === "he" ? "אפשר גם ברגע האחרון" : "Last minute is fine";
  if (min < 60) return lang === "he" ? `${min} דקות לפני` : `${min} minutes before`;
  if (min < 1440) return lang === "he" ? (min === 60 ? "שעה לפני" : `${min / 60} שעות לפני`) : `${min / 60} hour${min === 60 ? "" : "s"} before`;
  return lang === "he" ? "יום לפני" : "1 day before";
}

var API_BASE = import.meta.env.VITE_API_URL || "";

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const DAY_LABELS_HE = { Sunday: "ראשון", Monday: "שני", Tuesday: "שלישי", Wednesday: "רביעי", Thursday: "חמישי", Friday: "שישי" };
const DAY_LABELS_EN = { Sunday: "Sunday", Monday: "Monday", Tuesday: "Tuesday", Wednesday: "Wednesday", Thursday: "Thursday", Friday: "Friday" };

// Mirror backend/routes/providerRoutes.js' MAX_SERVICES/MAX_AVAILABILITY_ROWS
// so "Add" silently stops instead of letting the user build a list the PUT
// /api/providers/me save will just reject outright.
const MAX_SERVICES = 20;
const MAX_AVAILABILITY_ROWS = 50;

const CATEGORY_OPTIONS = ['general', 'barber', 'trainer', 'consultant', 'therapist'];
const CATEGORY_LABELS_HE = { general: "⭐ כללי", barber: "💇 מספרה", trainer: "🏋️ מאמן", consultant: "💼 יועץ", therapist: "🧘 מטפל" };
const CATEGORY_LABELS_EN = { general: "⭐ General", barber: "💇 Barber", trainer: "🏋️ Trainer", consultant: "💼 Consultant", therapist: "🧘 Therapist" };

export default function ProviderProfileEditor({ lang, user, onClose, onBookingCancelled, initialTab }) {
  const isRtl = lang === "he";
  const dayLabels = lang === "he" ? DAY_LABELS_HE : DAY_LABELS_EN;
  const categoryLabels = lang === "he" ? CATEGORY_LABELS_HE : CATEGORY_LABELS_EN;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const [enabled, setEnabled] = useState(false);
  const [businessName, setBusinessName] = useState("");
  const [bio, setBio] = useState("");
  const [category, setCategory] = useState("general");
  const [locationId, setLocationId] = useState("jerusalem");
  const [locations, setLocations] = useState([]);
  const [services, setServices] = useState([]);
  const [availability, setAvailability] = useState([]);
  const [closedDates, setClosedDates] = useState([]);
  const [extraHours, setExtraHours] = useState([]);
  const [tab, setTab] = useState(initialTab || "store");
  const [slug, setSlug] = useState("");
  const [slugDraft, setSlugDraft] = useState("");
  const [editingSlug, setEditingSlug] = useState(false);
  const [copied, setCopied] = useState(false);
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [minNoticeMinutes, setMinNoticeMinutes] = useState(60);
  const [maxDaysAhead, setMaxDaysAhead] = useState(60);
  // Up-front payment through the business's own link (Bit, PayBox, Grow...).
  const [paymentMode, setPaymentMode] = useState("onsite");
  const [paymentLink, setPaymentLink] = useState("");
  const [depositAmount, setDepositAmount] = useState("");
  const [paymentPolicy, setPaymentPolicy] = useState("");
  const [markingPaidId, setMarkingPaidId] = useState(null);
  // Opening the business needs a tick on the Terms (once per Terms version).
  const [termsVersion, setTermsVersion] = useState(null);
  const [currentTermsVersion, setCurrentTermsVersion] = useState(null);
  const [acceptTerms, setAcceptTerms] = useState(false);

  const [bookings, setBookings] = useState([]);
  const [bookingsLoading, setBookingsLoading] = useState(false);
  const [bookingsError, setBookingsError] = useState("");
  const [cancellingId, setCancellingId] = useState(null);

  const needsTerms = enabled && !!currentTermsVersion && termsVersion !== currentTermsVersion;

  const getToken = () => {
    try {
      return safeStorage.getItem("token") || safeStorage.getItem("calendai-jwt") || "";
    } catch (e) {
      return "";
    }
  };

  useEffect(() => {
    (async () => {
      setLoading(true);
      setError("");
      try {
        const token = getToken();
        const [profileRes, locationsRes] = await Promise.all([
          fetch(`${API_BASE}/api/providers/me`, { headers: token ? { Authorization: `Bearer ${token}` } : {} }),
          fetch(`${API_BASE}/api/locations`)
        ]);
        const data = await profileRes.json();
        if (!profileRes.ok) throw new Error(data.error || "Failed to load profile");
        const p = data.providerProfile || {};
        setEnabled(!!p.enabled);
        setTermsVersion(p.termsVersion || null);
        setCurrentTermsVersion(data.currentTermsVersion || null);
        setBusinessName(p.businessName || "");
        setBio(p.bio || "");
        setCategory(p.category || "general");
        setLocationId(p.locationId || "jerusalem");
        setServices(p.services || []);
        setAvailability(p.availability || []);
        setClosedDates(Array.isArray(p.closedDates) ? p.closedDates : []);
        setExtraHours(Array.isArray(p.extraHours) ? p.extraHours : []);
        setSlug(p.slug || "");
        setSlugDraft(p.slug || "");
        setPhone(p.phone || "");
        setAddress(p.address || "");
        if (Number.isFinite(p.minNoticeMinutes)) setMinNoticeMinutes(p.minNoticeMinutes);
        if (Number.isFinite(p.maxDaysAhead)) setMaxDaysAhead(p.maxDaysAhead);
        const pay = p.payment || {};
        setPaymentMode(pay.mode || "onsite");
        setPaymentLink(pay.link || "");
        setDepositAmount(pay.depositAmount ? String(pay.depositAmount) : "");
        setPaymentPolicy(pay.policy || "");
        if (locationsRes.ok) {
          const locData = await locationsRes.json();
          setLocations(locData.locations || []);
        }
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const loadBookings = useCallback(async () => {
    setBookingsLoading(true);
    setBookingsError("");
    try {
      const token = getToken();
      const res = await fetch(`${API_BASE}/api/providers/my-bookings`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load bookings");
      setBookings(data.bookings || []);
    } catch (err) {
      setBookingsError(err.message);
    } finally {
      setBookingsLoading(false);
    }
  }, []);

  useEffect(() => { loadBookings(); }, [loadBookings]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !saving) onClose(); };
    try { document.addEventListener("keydown", onKey); } catch (e) {}
    return () => { try { document.removeEventListener("keydown", onKey); } catch (e) {} };
  }, [onClose, saving]);

  const handleCancelBooking = async (bookingId) => {
    setCancellingId(bookingId);
    try {
      const token = getToken();
      const res = await fetch(`${API_BASE}/api/providers/bookings/${bookingId}/cancel`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to cancel booking");
      setBookings(prev => prev.filter(b => b._id !== bookingId));
      // Cancelling pulls the mirrored event out of the provider's (this
      // user's) own `schedule` document server-side — tell the dashboard to
      // refetch so a stale cancelled meeting doesn't linger in its calendar view.
      if (onBookingCancelled) onBookingCancelled();
    } catch (err) {
      setBookingsError(err.message);
    } finally {
      setCancellingId(null);
    }
  };

  const handleMarkPaid = async (bookingId, paid) => {
    setMarkingPaidId(bookingId);
    try {
      const token = getToken();
      const res = await fetch(`${API_BASE}/api/providers/bookings/${bookingId}/payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ paid })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update payment");
      setBookings(prev => prev.map(b => b._id === bookingId ? { ...b, paymentStatus: data.booking.paymentStatus } : b));
    } catch (err) {
      setBookingsError(err.message);
    } finally {
      setMarkingPaidId(null);
    }
  };

  const addService = () => {
    if (services.length >= MAX_SERVICES) return;
    setServices([...services, { name: "", duration: 30, price: 0, active: true }]);
  };
  const updateService = (index, field, value) => {
    setServices(services.map((s, i) => i === index ? { ...s, [field]: value } : s));
  };
  const removeService = (index) => {
    setServices(services.filter((_, i) => i !== index));
  };

  const addAvailabilityRow = () => {
    if (availability.length >= MAX_AVAILABILITY_ROWS) return;
    setAvailability([...availability, { day: "Sunday", startTime: "09:00 AM", endTime: "05:00 PM" }]);
  };
  const updateAvailabilityRow = (index, field, value) => {
    setAvailability(availability.map((r, i) => i === index ? { ...r, [field]: value } : r));
  };
  const removeAvailabilityRow = (index) => {
    setAvailability(availability.filter((_, i) => i !== index));
  };
  // One tap for the common case: Sunday to Thursday with the same hours
  // (taken from the first row when there is one), Friday left as it was.
  const fillSundayToThursday = () => {
    const first = availability[0] || { startTime: "09:00 AM", endTime: "05:00 PM" };
    const keep = availability.filter(r => r.day === "Friday");
    const week = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"].map(day => ({ day, startTime: first.startTime, endTime: first.endTime }));
    setAvailability([...week, ...keep]);
  };

  const pageUrl = slug ? businessPageUrl(slug) : "";
  const shareText = lang === "he"
    ? `לקביעת תור אצל ${businessName || "העסק שלי"}: ${pageUrl}`
    : `Book an appointment with ${businessName || "my business"}: ${pageUrl}`;
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(pageUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) { /* clipboard blocked: the link is visible to copy by hand */ }
  };

  const handleSave = async () => {
    if (needsTerms && !acceptTerms) {
      setTab("store");
      setError(lang === "he" ? "כדי לפתוח את העסק יש לסמן שקראת ואת/ה מסכים/ה לתנאי השימוש." : "To open your business, tick that you have read and agree to the Terms.");
      return;
    }
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const token = getToken();
      const res = await fetch(`${API_BASE}/api/providers/me`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          enabled,
          ...(enabled && acceptTerms ? { acceptTerms: true } : {}),
          businessName,
          bio,
          category,
          locationId,
          services: services.map(s => ({ ...s, name: s.name.trim(), duration: Number(s.duration), price: Number(s.price) || 0 })),
          availability,
          closedDates,
          extraHours,
          phone,
          address,
          minNoticeMinutes,
          maxDaysAhead,
          payment: {
            mode: paymentMode,
            link: paymentLink.trim(),
            depositAmount: paymentMode === "deposit" ? Number(depositAmount) || 0 : 0,
            policy: paymentPolicy.trim()
          },
          ...(editingSlug && slugDraft.trim() && slugDraft.trim().toLowerCase() !== slug ? { slug: slugDraft.trim().toLowerCase() } : {})
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save");
      setServices(data.providerProfile.services || []);
      setAvailability(data.providerProfile.availability || []);
      setClosedDates(data.providerProfile.closedDates || []);
      setExtraHours(data.providerProfile.extraHours || []);
      setSlug(data.providerProfile.slug || "");
      setSlugDraft(data.providerProfile.slug || "");
      setTermsVersion(data.providerProfile.termsVersion || null);
      if (data.currentTermsVersion) setCurrentTermsVersion(data.currentTermsVersion);
      setEditingSlug(false);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 p-4" dir={isRtl ? "rtl" : "ltr"} onClick={saving ? undefined : onClose}>
      <div
        className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col"
        role="dialog" aria-modal="true" aria-label={lang === "he" ? "העסק שלי" : "My business"}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Briefcase className="w-6 h-6 text-indigo-500" />
            <h2 className="text-xl font-bold text-gray-900 dark:text-white">
              {lang === "he" ? "העסק שלי" : "My business"}
            </h2>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-full transition">
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>

        {loading ? (
          <div className="flex-1 flex items-center justify-center py-12">
            <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {/* Sections: one place for everything the business needs */}
            <div className="flex flex-wrap gap-1.5" role="tablist">
              {TABS.map(tb => (
                <button key={tb.id} type="button" role="tab" aria-selected={tab === tb.id} onClick={() => setTab(tb.id)}
                  className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${tab === tb.id ? "bg-indigo-600 text-white border-indigo-600" : "bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-200 border-gray-200 dark:border-gray-600"}`}>
                  {lang === "he" ? tb.he : tb.en}
                </button>
              ))}
            </div>

            {tab === "store" && (
              <>
            {/* Enable toggle */}
            <label className="flex items-center justify-between gap-3 p-3 bg-indigo-50 dark:bg-indigo-900/20 rounded-xl border border-indigo-200 dark:border-indigo-800 cursor-pointer">
              <span className="text-sm font-medium text-gray-900 dark:text-white">
                {lang === "he" ? "העסק פתוח לתורים (עמוד עסק + חיפוש באפליקציה)" : "Open for bookings (business page + in-app search)"}
              </span>
              <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="w-5 h-5 accent-indigo-600" />
            </label>

            {needsTerms && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-800 p-3 space-y-2">
                <p className="text-xs text-amber-900 dark:text-amber-100">
                  {lang === "he"
                    ? "עסקים ב-CalendAI צריכים להתאים לרוח השירות (צניעות וערכי תורה). אנחנו רשאים לא לאשר או להסיר עסק או תוכן שאינו ראוי. השירות אינו פעיל בשבת, ולא ניתן לקבוע בו תורים לשבת."
                    : "Businesses on CalendAI must fit the spirit of the service (modesty and Torah values). We may refuse or remove a business or content that is not appropriate. The service is not active on Shabbat, and no appointments can be booked for Shabbat."}
                </p>
                <TermsCheckbox lang={lang} checked={acceptTerms} onChange={setAcceptTerms} business />
              </div>
            )}

            {/* Public page link */}
            {enabled && (
              <div className="rounded-2xl p-4 bg-gradient-to-br from-violet-600 to-pink-500 text-white space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Link2 className="w-4 h-4" />
                  {lang === "he" ? "הקישור לקביעת תורים אצלך" : "Your booking link"}
                </div>
                {!slug ? (
                  <p className="text-xs text-white/90">
                    {lang === "he" ? "שמור כדי לקבל קישור קבוע לשיתוף עם לקוחות." : "Save to get a permanent link to share with customers."}
                  </p>
                ) : editingSlug ? (
                  <div className="flex items-center gap-1 bg-white/15 rounded-xl px-3 py-2" dir="ltr">
                    <span className="text-xs text-white/80 shrink-0">{businessPageUrl("").replace(/^https?:\/\//, "")}</span>
                    <input
                      value={slugDraft}
                      onChange={(e) => setSlugDraft(e.target.value.replace(/[^A-Za-z0-9-]/g, "").slice(0, 40))}
                      className="flex-1 min-w-0 bg-transparent text-sm font-semibold text-white placeholder-white/60 focus:outline-none"
                      placeholder="my-business"
                      aria-label={lang === "he" ? "כתובת העמוד" : "Page address"}
                    />
                  </div>
                ) : (
                  <div className="text-sm font-semibold break-all" dir="ltr">{pageUrl.replace(/^https?:\/\//, "")}</div>
                )}
                {slug && (
                  <div className="flex flex-wrap gap-2">
                    <button onClick={copyLink} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/20 hover:bg-white/30 text-xs font-medium">
                      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? (lang === "he" ? "הועתק" : "Copied") : (lang === "he" ? "העתק" : "Copy")}
                    </button>
                    <a href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/20 hover:bg-white/30 text-xs font-medium">
                      <MessageCircle className="w-3.5 h-3.5" />{lang === "he" ? "שתף בוואטסאפ" : "Share on WhatsApp"}
                    </a>
                    <a href={pageUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/20 hover:bg-white/30 text-xs font-medium">
                      <ExternalLink className="w-3.5 h-3.5" />{lang === "he" ? "צפה בעמוד" : "View page"}
                    </a>
                    <button onClick={() => { setEditingSlug(v => !v); setSlugDraft(slug); }} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/20 hover:bg-white/30 text-xs font-medium">
                      <Pencil className="w-3.5 h-3.5" />{editingSlug ? (lang === "he" ? "בטל שינוי" : "Cancel") : (lang === "he" ? "שנה כתובת" : "Change address")}
                    </button>
                  </div>
                )}
                {editingSlug && (
                  <p className="text-[11px] text-white/80">
                    {lang === "he" ? "אותיות באנגלית, ספרות ומקפים. שנה ושמור; הקישור הישן יפסיק לעבוד." : "Letters, digits and hyphens. Save to apply; the old link stops working."}
                  </p>
                )}
              </div>
            )}

            {/* Business info */}
            <div className="space-y-3">
              <input
                type="text"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder={lang === "he" ? "שם העסק / שלך" : "Business / your name"}
                className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <textarea
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder={lang === "he" ? "ספר קצת על השירות שלך..." : "Tell clients about your service..."}
                rows={2}
                className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.slice(0, 30))}
                  placeholder={lang === "he" ? "טלפון העסק" : "Business phone"}
                  dir="ltr"
                  className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value.slice(0, 200))}
                  placeholder={lang === "he" ? "כתובת (רחוב ועיר)" : "Address (street and city)"}
                  className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {CATEGORY_OPTIONS.map(c => <option key={c} value={c}>{categoryLabels[c]}</option>)}
              </select>
              <select
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
                className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {locations.length === 0 && (
                  <option value={locationId || 'jerusalem'}>{locationId || 'jerusalem'}</option>
                )}
                {locations.map(loc => (
                  <option key={loc.id} value={loc.id}>{loc.label} ({loc.timezone})</option>
                ))}
              </select>
              <p className="text-xs text-gray-400">
                {lang === "he"
                  ? "אזור הזמן של בית העסק — קובע את שעות הפעילות והזמינות."
                  : "Your business's timezone — used for your availability and booking hours."}
              </p>
            </div>

            {/* Booking rules */}
            <div>
              <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2">
                {lang === "he" ? "כללי הזמנה" : "Booking rules"}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs text-gray-500 dark:text-gray-400 space-y-1">
                  <span>{lang === "he" ? "הכי מאוחר לקבוע" : "Latest booking"}</span>
                  <select value={minNoticeMinutes} onChange={(e) => setMinNoticeMinutes(Number(e.target.value))} disabled={saving}
                    className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white">
                    {(NOTICE_OPTIONS.includes(minNoticeMinutes) ? NOTICE_OPTIONS : [...NOTICE_OPTIONS, minNoticeMinutes].sort((a, b) => a - b))
                      .map(m => <option key={m} value={m}>{noticeLabel(m, lang)}</option>)}
                  </select>
                </label>
                <label className="text-xs text-gray-500 dark:text-gray-400 space-y-1">
                  <span>{lang === "he" ? "כמה זמן מראש אפשר לקבוע" : "How far ahead"}</span>
                  <select value={maxDaysAhead} onChange={(e) => setMaxDaysAhead(Number(e.target.value))} disabled={saving}
                    className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white">
                    {(DAYS_AHEAD_OPTIONS.includes(maxDaysAhead) ? DAYS_AHEAD_OPTIONS : [...DAYS_AHEAD_OPTIONS, maxDaysAhead].sort((a, b) => a - b))
                      .map(d => <option key={d} value={d}>{lang === "he" ? `עד ${d} ימים קדימה` : `Up to ${d} days`}</option>)}
                  </select>
                </label>
              </div>
            </div>

              </>
            )}

            {tab === "hours" && (
              <>
            {/* Hours open for booking */}
            <BusinessHoursGrid lang={lang} availability={availability} onChange={setAvailability} disabled={saving} />
            <ExtraHoursEditor lang={lang} rows={extraHours} onChange={setExtraHours} disabled={saving} />
            <ClosedDatesEditor lang={lang} dates={closedDates} onChange={setClosedDates} disabled={saving} />
            <details className="rounded-xl border border-gray-200 dark:border-gray-700 p-3">
              <summary className="text-xs font-semibold text-gray-500 cursor-pointer">{lang === "he" ? "עריכה מדויקת בשורות (דקות לא עגולות)" : "Exact editing in rows (odd minutes)"}</summary>
              <div className="mt-3">
            {/* Availability */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                  {lang === "he" ? "זמינות שבועית" : "Weekly availability"}
                </h3>
                <button
                  onClick={addAvailabilityRow}
                  disabled={saving || availability.length >= MAX_AVAILABILITY_ROWS}
                  className="text-xs font-medium text-indigo-600 hover:text-indigo-700 flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Plus className="w-3.5 h-3.5" /> {lang === "he" ? "הוסף יום" : "Add day"}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-xs text-gray-400">
                  {lang === "he" ? "שבת אינה נתמכת. להפסקה, הוסף שתי שורות לאותו יום." : "Saturday is not supported. For a break, add two rows for the same day."}
                </p>
                <button onClick={fillSundayToThursday} disabled={saving} className="shrink-0 text-xs font-medium text-violet-600 hover:text-violet-700 inline-flex items-center gap-1 disabled:opacity-50">
                  <Wand2 className="w-3.5 h-3.5" />{lang === "he" ? "א׳–ה׳ באותן שעות" : "Sun–Thu, same hours"}
                </button>
              </div>
              <div className="space-y-2">
                {availability.map((row, i) => (
                  <div key={i} className="flex gap-2 items-center bg-gray-50 dark:bg-gray-700/50 p-2 rounded-lg">
                    <select
                      value={row.day}
                      onChange={(e) => updateAvailabilityRow(i, "day", e.target.value)}
                      disabled={saving}
                      className="px-2 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg text-xs bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                    >
                      {DAYS.map(d => <option key={d} value={d}>{dayLabels[d]}</option>)}
                    </select>
                    <input
                      type="time"
                      value={to24h(row.startTime)}
                      onChange={(e) => updateAvailabilityRow(i, "startTime", to12h(e.target.value))}
                      disabled={saving}
                      className="px-2 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg text-xs bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                    />
                    <span className="text-xs text-gray-400">–</span>
                    <input
                      type="time"
                      value={to24h(row.endTime)}
                      onChange={(e) => updateAvailabilityRow(i, "endTime", to12h(e.target.value))}
                      disabled={saving}
                      className="px-2 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg text-xs bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                    />
                    <button onClick={() => removeAvailabilityRow(i)} disabled={saving} className="p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-lg shrink-0 disabled:opacity-50">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                {availability.length === 0 && (
                  <p className="text-xs text-gray-400 text-center py-3">
                    {lang === "he" ? "הוסף לפחות שורת זמינות אחת." : "Add at least one availability row."}
                  </p>
                )}
              </div>
            </div>

              </div>
            </details>
              </>
            )}

            {tab === "bookings" && (
              <>
            {/* Upcoming bookings */}
            <div>
              <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-1.5">
                <CalendarClock className="w-4 h-4" />
                {lang === "he" ? "תורים קרובים" : "Upcoming appointments"}
              </h3>
              {bookingsLoading ? (
                <div className="flex justify-center py-4"><Loader2 className="w-5 h-5 animate-spin text-indigo-600" /></div>
              ) : bookingsError ? (
                <div className="text-sm text-red-600 bg-red-50 dark:bg-red-900/30 rounded-lg p-3">{bookingsError}</div>
              ) : bookings.length === 0 ? (
                <p className="text-xs text-gray-400 text-center py-3">
                  {lang === "he" ? "אין הזמנות קרובות." : "No upcoming bookings."}
                </p>
              ) : (
                <div className="space-y-2">
                  {bookings.map(b => (
                    <div key={b._id} className="flex gap-2 items-center justify-between bg-gray-50 dark:bg-gray-700/50 p-2.5 rounded-lg">
                      <div className="min-w-0 text-xs text-gray-700 dark:text-gray-300">
                        <div className="font-medium truncate">{b.guestName} · {b.serviceName}</div>
                        <div className="text-gray-400">
                          {formatDateShort(b.date, lang)} · <span dir="ltr">{to24h(b.startTime)}–{to24h(b.endTime)}</span>
                        </div>
                        {b.guestNotes && <div className="text-gray-500 truncate">{b.guestNotes}</div>}
                        {(b.paymentStatus === "pending" || b.paymentStatus === "paid") && (
                          <button
                            onClick={() => handleMarkPaid(b._id, b.paymentStatus !== "paid")}
                            disabled={markingPaidId === b._id}
                            className={`mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium disabled:opacity-50 ${b.paymentStatus === "paid" ? "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300" : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"}`}
                            title={b.paymentStatus === "paid" ? (lang === "he" ? "לחיצה מחזירה ל'ממתין לתשלום'" : "Tap to mark unpaid") : (lang === "he" ? "סמן ששולם" : "Mark as paid")}
                          >
                            {markingPaidId === b._id ? <Loader2 className="w-3 h-3 animate-spin" /> : b.paymentStatus === "paid" ? <CircleCheck className="w-3 h-3" /> : <CreditCard className="w-3 h-3" />}
                            {b.paymentStatus === "paid"
                              ? (lang === "he" ? `שולם ₪${b.amountDue}` : `Paid ₪${b.amountDue}`)
                              : (lang === "he" ? `ממתין לתשלום ₪${b.amountDue} · סמן ששולם` : `Awaiting ₪${b.amountDue} · mark paid`)}
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {b.guestPhone && (
                          <>
                            <a href={`tel:${b.guestPhone.replace(/[^\d+]/g, "")}`} className="p-1.5 text-violet-600 hover:bg-violet-50 dark:hover:bg-violet-900/30 rounded-lg" title={b.guestPhone}>
                              <Phone className="w-4 h-4" />
                            </a>
                            <a href={`https://wa.me/${waNumber(b.guestPhone)}`} target="_blank" rel="noopener noreferrer" className="p-1.5 text-green-600 hover:bg-green-50 dark:hover:bg-green-900/30 rounded-lg" title="WhatsApp">
                              <MessageCircle className="w-4 h-4" />
                            </a>
                          </>
                        )}
                      <button
                        onClick={() => handleCancelBooking(b._id)}
                        disabled={cancellingId === b._id}
                        className="shrink-0 p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-lg disabled:opacity-50"
                        title={lang === "he" ? "בטל הזמנה" : "Cancel booking"}
                      >
                        {cancellingId === b._id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Ban className="w-4 h-4" />}
                      </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

              </>
            )}

            {tab === "services" && (
              <>
            {/* Services */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                  {lang === "he" ? "שירותים" : "Services"}
                </h3>
                <button
                  onClick={addService}
                  disabled={saving || services.length >= MAX_SERVICES}
                  className="text-xs font-medium text-indigo-600 hover:text-indigo-700 flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Plus className="w-3.5 h-3.5" /> {lang === "he" ? "הוסף שירות" : "Add service"}
                </button>
              </div>
              <div className="space-y-2">
                {services.map((s, i) => (
                  <div key={i} className={`flex gap-2 items-center bg-gray-50 dark:bg-gray-700/50 p-2 rounded-lg ${s.active === false ? "opacity-50" : ""}`}>
                    <input
                      type="checkbox"
                      checked={s.active !== false}
                      onChange={(e) => updateService(i, "active", e.target.checked)}
                      disabled={saving}
                      title={lang === "he" ? "שירות פעיל (זמין להזמנה)" : "Active (bookable)"}
                      className="w-4 h-4 accent-indigo-600 shrink-0"
                    />
                    <input
                      type="text"
                      value={s.name}
                      onChange={(e) => updateService(i, "name", e.target.value)}
                      disabled={saving}
                      placeholder={lang === "he" ? "שם השירות" : "Service name"}
                      className="flex-1 min-w-0 px-2 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg text-xs bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                    />
                    <input
                      type="number"
                      min={5}
                      max={480}
                      value={s.duration}
                      onChange={(e) => updateService(i, "duration", e.target.value)}
                      disabled={saving}
                      title={lang === "he" ? "דקות" : "minutes"}
                      className="w-16 px-2 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg text-xs bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                    />
                    <input
                      type="number"
                      min={0}
                      value={s.price}
                      onChange={(e) => updateService(i, "price", e.target.value)}
                      disabled={saving}
                      title={lang === "he" ? "מחיר" : "price"}
                      className="w-16 px-2 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg text-xs bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                    />
                    <button onClick={() => removeService(i)} disabled={saving} className="p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-lg shrink-0 disabled:opacity-50">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                {services.length === 0 && (
                  <p className="text-xs text-gray-400 text-center py-3">
                    {lang === "he" ? "הוסף לפחות שירות אחד כדי לקבל הזמנות." : "Add at least one service to accept bookings."}
                  </p>
                )}
              </div>
            </div>

              </>
            )}

            {tab === "payment" && (
              <>
            {/* Payment */}
            <div>
              <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-1 flex items-center gap-1.5">
                <CreditCard className="w-4 h-4" />
                {lang === "he" ? "תשלום" : "Payment"}
              </h3>
              <p className="text-xs text-gray-400 mb-2">
                {lang === "he"
                  ? "הכסף עובר ישר אליך, דרך קישור תשלום שכבר יש לך (Bit, PayBox, Grow או אחר). CalendAI לא נוגעת בכסף."
                  : "Money goes straight to you, through a payment link you already have (Bit, PayBox, Grow...). CalendAI never touches it."}
              </p>
              <div className="grid grid-cols-3 gap-2 mb-3">
                {[
                  ["onsite", lang === "he" ? "משלמים במקום" : "Pay on site"],
                  ["deposit", lang === "he" ? "מקדמה" : "Deposit"],
                  ["full", lang === "he" ? "תשלום מלא" : "Full price"]
                ].map(([mode, label]) => (
                  <button key={mode} type="button" onClick={() => setPaymentMode(mode)} disabled={saving}
                    className={`px-2 py-2 rounded-xl text-xs font-medium border transition ${paymentMode === mode ? "bg-indigo-600 border-indigo-600 text-white" : "border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200"}`}>
                    {label}
                  </button>
                ))}
              </div>
              {paymentMode !== "onsite" && (
                <div className="space-y-3">
                  <input
                    type="url"
                    value={paymentLink}
                    onChange={(e) => setPaymentLink(e.target.value.slice(0, 500))}
                    placeholder={lang === "he" ? "קישור התשלום שלך (https://...)" : "Your payment link (https://...)"}
                    dir="ltr"
                    disabled={saving}
                    className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  {paymentMode === "deposit" && (
                    <label className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                      <span>{lang === "he" ? "סכום המקדמה ₪" : "Deposit ₪"}</span>
                      <input
                        type="number"
                        min="1"
                        inputMode="decimal"
                        value={depositAmount}
                        onChange={(e) => setDepositAmount(e.target.value)}
                        disabled={saving}
                        className="w-24 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                      />
                    </label>
                  )}
                  {paymentMode === "full" && (
                    <p className="text-xs text-gray-400">
                      {lang === "he" ? "הלקוח משלם את המחיר של השירות שבחר. שירות בלי מחיר נשאר לתשלום במקום." : "Customers pay the price of the service they picked. Services without a price stay pay-on-site."}
                    </p>
                  )}
                  <textarea
                    value={paymentPolicy}
                    onChange={(e) => setPaymentPolicy(e.target.value.slice(0, 500))}
                    placeholder={lang === "he" ? "מדיניות ביטול (למשל: החזר מלא עד 24 שעות לפני התור)" : "Cancellation policy (e.g. full refund up to 24 hours before)"}
                    rows={2}
                    disabled={saving}
                    className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
                  />
                  <p className="text-xs text-gray-400">
                    {lang === "he"
                      ? "כל תור עם תשלום מראש יופיע ב\"תורים קרובים\" כ\"ממתין לתשלום\". כשהכסף מגיע אליך, לוחצים עליו ומסמנים ששולם."
                      : "Each appointment with an up-front payment shows as \"Awaiting payment\" in Upcoming appointments. When the money reaches you, tap it to mark it paid."}
                  </p>
                </div>
              )}
            </div>

              </>
            )}

            {error && (
              <div className="text-sm text-red-600 bg-red-50 dark:bg-red-900/30 rounded-lg p-3">{error}</div>
            )}

            {tab !== "bookings" && <button
              onClick={handleSave}
              disabled={saving}
              className="w-full flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-6 py-3 rounded-xl font-semibold text-sm transition disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              {saved ? (lang === "he" ? "נשמר!" : "Saved!") : (lang === "he" ? "שמור" : "Save")}
            </button>}
          </div>
        )}
      </div>
    </div>
  );
}

// ── "HH:MM AM/PM" <-> "HH:MM" (24h, for <input type="time">) ──
function to24h(time12) {
  if (!time12) return "09:00";
  const match = time12.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!match) return "09:00";
  let h = parseInt(match[1], 10);
  const m = match[2];
  if (match[3].toUpperCase() === "PM" && h !== 12) h += 12;
  if (match[3].toUpperCase() === "AM" && h === 12) h = 0;
  return `${String(h).padStart(2, "0")}:${m}`;
}

function to12h(time24) {
  if (!time24) return "09:00 AM";
  const [hStr, m] = time24.split(":");
  let h = parseInt(hStr, 10);
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 || 12;
  return `${String(h12).padStart(2, "0")}:${m} ${ampm}`;
}

// "050-123 4567" → "972501234567" for wa.me links (Israeli local numbers get the country code).
function waNumber(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.startsWith("0")) return `972${digits.slice(1)}`;
  return digits;
}
