import React, { useState, useEffect, useCallback, useRef } from "react";
import { X, Loader2, Check, Calendar, Clock, Mail, Phone, MessageSquare, MapPin, CalendarPlus, CreditCard, ExternalLink } from "lucide-react";
import safeStorage from "../utils/safeStorage";
import { to24h, formatDateShort, googleCalendarUrl, icsDataUrl } from "../utils/businessTime";

var API_BASE = import.meta.env.VITE_API_URL || "";

// Server/UTC "today" — only a fallback until the provider's own location
// timezone is known (see todayIsoInTimeZone below). Using this as the final
// answer would drift from the backend's location-timezone past-date gate
// (providerRoutes.js) for hours around UTC midnight.
function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

// Mirrors backend providerRoutes.js' todayIsoInTimeZone(): "today" as observed
// in the given IANA timezone, not the browser's local/UTC day. Needed so the
// date picker's default and minimum match the provider's own past-date check.
function todayIsoInTimeZone(timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch {
    return todayIso();
  }
}

// `providerId` opens a business from the in-app directory; `slug` opens its
// public page (calendai.org/b/<slug>). `asPage` renders full screen instead of
// as a dialog over the app.
export default function ProviderBookingView({ providerId: providerIdProp, slug, asPage = false, lang, user, onClose, onBookingConfirmed }) {
  const isRtl = lang === "he";
  const [providerId, setProviderId] = useState(providerIdProp || null);

  const [provider, setProvider] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [selectedServiceId, setSelectedServiceId] = useState("");
  const [minDate, setMinDate] = useState(todayIso());
  const [selectedDate, setSelectedDate] = useState(todayIso());
  const dateTouchedRef = useRef(false);
  const [slots, setSlots] = useState([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState("");
  const [selectedSlot, setSelectedSlot] = useState(null);

  const [guestName, setGuestName] = useState(user?.displayName || user?.name || "");
  const [guestEmail, setGuestEmail] = useState(user?.email || "");
  const [guestPhone, setGuestPhone] = useState("");
  const [guestNotes, setGuestNotes] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState("");
  const [confirmedBooking, setConfirmedBooking] = useState(null);
  // The business's own payment link + amount, when this booking has something to pay up front.
  const [bookingPayment, setBookingPayment] = useState(null);

  const getToken = () => {
    try {
      return safeStorage.getItem("token") || safeStorage.getItem("calendai-jwt") || "";
    } catch (e) {
      return "";
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const providerUrl = slug
          ? `${API_BASE}/api/providers/by-slug/${encodeURIComponent(slug)}`
          : `${API_BASE}/api/providers/${providerIdProp}`;
        const [providerRes, locationsRes] = await Promise.all([
          fetch(providerUrl),
          fetch(`${API_BASE}/api/locations`).catch(() => null)
        ]);
        const data = await providerRes.json();
        if (!providerRes.ok) throw new Error(data.error || "Failed to load provider");
        if (cancelled) return;

        setProvider(data.provider);
        setProviderId(data.provider._id);
        dateTouchedRef.current = false;
        if (data.provider.services?.length) setSelectedServiceId(data.provider.services[0]._id);

        // "Today" must match the provider's own location timezone, not the
        // browser's — otherwise the date picker's default/min can disagree
        // with providerRoutes.js' location-timezone past-date check for
        // hours around UTC midnight.
        let timeZone = data.provider.timeZone || null;
        if (!timeZone) try {
          if (locationsRes?.ok) {
            const locData = await locationsRes.json();
            timeZone = (locData.locations || []).find(l => l.id === data.provider.locationId)?.timezone || null;
          }
        } catch {
          timeZone = null;
        }
        const resolvedToday = timeZone ? todayIsoInTimeZone(timeZone) : todayIso();
        setMinDate(resolvedToday);
        if (!dateTouchedRef.current) setSelectedDate(resolvedToday);
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [providerIdProp, slug]);

  // Open on the first day that actually has a free time for the chosen
  // service, instead of today (which may be a day off or already full).
  useEffect(() => {
    if (!providerId || !selectedServiceId || dateTouchedRef.current) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams({ serviceId: selectedServiceId });
        const res = await fetch(`${API_BASE}/api/providers/${providerId}/first-available?${params.toString()}`);
        const data = await res.json();
        if (!cancelled && res.ok && data.date && !dateTouchedRef.current) setSelectedDate(data.date);
      } catch (e) { /* keep today */ }
    })();
    return () => { cancelled = true; };
  }, [providerId, selectedServiceId]);

  // Bumped on every call so a late-arriving response from a superseded
  // request can tell it's stale and skip applying its (now-wrong-date) slots.
  const slotsRequestRef = useRef(0);

  const fetchSlots = useCallback(async (serviceId, date) => {
    if (!serviceId || !date || !providerId) return;
    const requestId = ++slotsRequestRef.current;
    setSlotsLoading(true);
    setSlotsError("");
    setSelectedSlot(null);
    try {
      const params = new URLSearchParams({ date, serviceId });
      const res = await fetch(`${API_BASE}/api/providers/${providerId}/availability?${params.toString()}`);
      const data = await res.json();
      if (requestId !== slotsRequestRef.current) return;
      if (!res.ok) throw new Error(data.error || "Failed to load availability");
      setSlots(data.slots || []);
    } catch (err) {
      if (requestId !== slotsRequestRef.current) return;
      setSlotsError(err.message);
      setSlots([]);
    } finally {
      if (requestId === slotsRequestRef.current) setSlotsLoading(false);
    }
  }, [providerId]);

  // Bumped (instead of calling fetchSlots directly with closure-captured
  // arguments) whenever handleConfirm needs to force a re-fetch of the
  // current slot list — a 409 from a slot someone else just took, or a
  // post-success refresh. handleConfirm is an async closure: if the user
  // changes the service/date picker while its request is in flight (nothing
  // disables them, unlike the guest-detail fields below), its own
  // selectedServiceId/selectedDate locals are the OLD, pre-change values.
  // Calling fetchSlots(oldServiceId, oldDate) directly from there would bump
  // slotsRequestRef to a value *newer* than the legitimate fetch the effect
  // below already kicked off for the service/date the user actually changed
  // to — so that stale, wrong-date fetch would win the "latest request"
  // race and silently overwrite the slot grid with availability for a date
  // that no longer matches what the date picker shows. Routing every forced
  // refresh through this effect instead means it always reads whichever
  // selectedServiceId/selectedDate are current at the moment it actually
  // runs, never a value captured earlier in some other closure.
  const [slotsRefreshNonce, setSlotsRefreshNonce] = useState(0);

  useEffect(() => {
    if (selectedServiceId && selectedDate) fetchSlots(selectedServiceId, selectedDate);
  }, [selectedServiceId, selectedDate, fetchSlots, slotsRefreshNonce]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !confirming) onClose(); };
    try { document.addEventListener("keydown", onKey); } catch (e) {}
    return () => { try { document.removeEventListener("keydown", onKey); } catch (e) {} };
  }, [onClose, confirming]);

  const phoneDigits = guestPhone.replace(/\D/g, "");
  const phoneOk = phoneDigits.length >= 9 && phoneDigits.length <= 15;
  const handleConfirm = async () => {
    if (!selectedSlot || !guestName.trim() || !phoneOk) return;
    setConfirming(true);
    setConfirmError("");
    try {
      const token = getToken();
      const res = await fetch(`${API_BASE}/api/providers/${providerId}/book`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          serviceId: selectedServiceId,
          date: selectedDate,
          startTime: selectedSlot.startTime,
          guestName: guestName.trim(),
          guestEmail: guestEmail.trim(),
          guestPhone: guestPhone.trim(),
          guestNotes: guestNotes.trim()
        })
      });
      const data = await res.json();
      if (!res.ok) {
        // The slot may have just been taken by someone else — refresh and
        // go back to picking, same as MutualScheduler's handleConfirm.
        setConfirmError(data.error || "Booking failed");
        if (res.status === 409) setSlotsRefreshNonce(n => n + 1);
        return;
      }
      setConfirmedBooking(data.booking);
      setBookingPayment(data.payment || null);
      // Refresh slots so the just-taken one disappears if the user books again.
      setSlotsRefreshNonce(n => n + 1);
      // If the signed-in booker is the provider themselves (e.g. testing their
      // own public page), this booking just landed in their own `schedule`
      // document server-side — let the caller refetch it. A no-op prop for
      // every other (normal) booker.
      if (onBookingConfirmed) onBookingConfirmed();
    } catch (err) {
      setConfirmError(err.message);
    } finally {
      setConfirming(false);
    }
  };

  const selectedService = provider?.services?.find(s => s._id === selectedServiceId);
  // Mirrors backend providerBusiness.amountDueFor(): what this service asks up front.
  const upfrontAmount = !provider?.payment ? 0
    : provider.payment.mode === "deposit" ? Number(provider.payment.depositAmount) || 0
    : provider.payment.mode === "full" ? Number(selectedService?.price) || 0
    : 0;
  const close = () => { if (onClose) onClose(); };
  const t = (he, en) => (lang === "he" ? he : en);

  // Full-page public business page: the same booking flow without the dialog.
  const outerClass = asPage
    ? "min-h-screen w-full flex justify-center bg-gradient-to-b from-violet-100 via-white to-pink-50 dark:from-gray-900 dark:via-gray-900 dark:to-gray-900 sm:py-8"
    : "fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 p-4";
  const panelClass = asPage
    ? "bg-white dark:bg-gray-800 w-full max-w-lg sm:rounded-3xl shadow-xl flex flex-col min-h-screen sm:min-h-0 overflow-hidden"
    : "bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-hidden flex flex-col";

  if (loading) {
    if (asPage) {
      return <div className={outerClass}><div className="flex items-center justify-center py-24"><Loader2 className="w-8 h-8 animate-spin text-violet-600" /></div></div>;
    }
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 p-4" onClick={onClose}>
        <div
          className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-lg p-8 flex items-center justify-center"
          role="dialog" aria-modal="true" aria-label={lang === "he" ? "טוען" : "Loading"}
          onClick={(e) => e.stopPropagation()}
        >
          <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
        </div>
      </div>
    );
  }

  if (error || !provider) {
    if (asPage) {
      return (
        <div className={outerClass} dir={isRtl ? "rtl" : "ltr"}>
          <div className="max-w-md w-full text-center py-24 px-6">
            <h1 className="text-xl font-bold text-gray-900 dark:text-white mb-2">{t("העסק לא נמצא", "Business not found")}</h1>
            <p className="text-sm text-gray-500 mb-6">{t("ייתכן שהקישור השתנה או שהעסק לא מקבל כרגע תורים.", "The link may have changed, or the business isn't taking bookings right now.")}</p>
            <a href="/" className="inline-block px-5 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-pink-500 text-white text-sm font-semibold">CalendAI</a>
          </div>
        </div>
      );
    }
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 p-4" onClick={onClose}>
        <div
          className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-md p-6"
          role="dialog" aria-modal="true" aria-label={lang === "he" ? "שגיאה" : "Error"}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-bold text-red-600">{lang === "he" ? "שגיאה" : "Error"}</h3>
            <button onClick={onClose} className="p-1 rounded-full hover:bg-gray-100"><X className="w-5 h-5" /></button>
          </div>
          <p className="text-sm text-gray-600">{error || (lang === "he" ? "נותן השירות לא נמצא." : "Provider not found.")}</p>
          <button onClick={onClose} className="mt-4 px-4 py-2 bg-gray-200 rounded-lg text-sm">{lang === "he" ? "סגור" : "Close"}</button>
        </div>
      </div>
    );
  }

  return (
    <div className={outerClass} dir={isRtl ? "rtl" : "ltr"} onClick={asPage || confirming ? undefined : onClose}>
      <div
        className={panelClass}
        role={asPage ? "main" : "dialog"} aria-modal={asPage ? undefined : "true"} aria-label={provider.businessName || (lang === "he" ? "הזמנת פגישה" : "Book an appointment")}
        onClick={(e) => e.stopPropagation()}
      >
        {asPage ? (
          <div className="shrink-0">
            <div className="h-28 bg-gradient-to-br from-violet-400 via-fuchsia-400 to-pink-300" />
            <div className="px-5 -mt-10">
              <div className="w-20 h-20 rounded-3xl bg-white dark:bg-gray-700 shadow-lg flex items-center justify-center text-3xl font-bold text-violet-600 overflow-hidden">
                {provider.photo ? <img src={provider.photo} alt="" className="w-full h-full object-cover" /> : (provider.businessName || "B")[0].toUpperCase()}
              </div>
              <h1 className="mt-3 text-2xl font-bold text-gray-900 dark:text-white">{provider.businessName}</h1>
              {provider.bio && <p className="mt-1 text-sm text-gray-600 dark:text-gray-300 whitespace-pre-line">{provider.bio}</p>}
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
                {provider.address && (
                  <a href={`https://maps.google.com/?q=${encodeURIComponent(provider.address)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-violet-600">
                    <MapPin className="w-3.5 h-3.5" />{provider.address}
                  </a>
                )}
                {provider.phone && (
                  <a href={`tel:${provider.phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1 hover:text-violet-600" dir="ltr">
                    <Phone className="w-3.5 h-3.5" />{provider.phone}
                  </a>
                )}
              </div>
            </div>
            <div className="mx-5 mt-4 border-b border-gray-100 dark:border-gray-700" />
          </div>
        ) : (
        <div className="p-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-9 h-9 rounded-full bg-gray-200 dark:bg-gray-600 flex items-center justify-center text-sm font-medium text-gray-600 dark:text-gray-300 overflow-hidden shrink-0">
              {provider.photo ? <img src={provider.photo} alt="" className="w-full h-full object-cover" /> : (provider.businessName || "P")[0].toUpperCase()}
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-gray-900 dark:text-white truncate">{provider.businessName}</h2>
              {provider.bio && <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{provider.bio}</p>}
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-full transition shrink-0">
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>
        )}

        <div className={`flex-1 overflow-y-auto space-y-4 ${asPage ? "p-5" : "p-4"}`}>
          {confirmedBooking ? (
            /* ── Success state ── */
            <div className="text-center py-6">
              <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <Check className="w-8 h-8 text-green-600" />
              </div>
              <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-2">
                {lang === "he" ? "ההזמנה אושרה!" : "Booking confirmed!"}
              </h3>
              <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4 text-sm text-gray-700 dark:text-gray-300 text-center space-y-1 mb-4">
                <div className="font-medium">{confirmedBooking.serviceName}</div>
                <div>
                  {formatDateShort(confirmedBooking.date, lang)} ·{" "}
                  <span dir="ltr">{to24h(confirmedBooking.startTime)}–{to24h(confirmedBooking.endTime)}</span>
                </div>
                <div>{lang === "he" ? "עם" : "with"} {provider.businessName}</div>
              </div>
              {bookingPayment && bookingPayment.link && (
                <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl p-4 mb-4 text-sm text-gray-800 dark:text-gray-100 space-y-2">
                  <div className="font-semibold">
                    {bookingPayment.mode === "deposit"
                      ? t(`נשאר לשלם מקדמה של ₪${bookingPayment.amountDue}`, `One more step: a ₪${bookingPayment.amountDue} deposit`)
                      : t(`נשאר לשלם ₪${bookingPayment.amountDue}`, `One more step: pay ₪${bookingPayment.amountDue}`)}
                  </div>
                  <a href={bookingPayment.link} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 w-full px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold">
                    <CreditCard className="w-4 h-4" />{t("לתשלום", "Pay now")}<ExternalLink className="w-3.5 h-3.5 opacity-80" />
                  </a>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {t(`התשלום עובר ישירות אל ${provider.businessName}. העסק יאשר כשהתשלום יגיע.`, `Payment goes straight to ${provider.businessName}, who confirms when it arrives.`)}
                  </p>
                  {bookingPayment.policy && <p className="text-xs text-gray-500 dark:text-gray-400 whitespace-pre-line">{bookingPayment.policy}</p>}
                </div>
              )}
              {(() => {
                const ev = {
                  uid: confirmedBooking._id,
                  title: `${confirmedBooking.serviceName} · ${provider.businessName}`,
                  date: confirmedBooking.date,
                  startTime: confirmedBooking.startTime,
                  endTime: confirmedBooking.endTime,
                  timeZone: provider.timeZone,
                  location: provider.address || "",
                  details: provider.phone ? `${t("טלפון העסק", "Business phone")}: ${provider.phone}` : ""
                };
                return (
                  <div className="flex flex-col sm:flex-row gap-2 justify-center mb-4">
                    <a href={googleCalendarUrl(ev)} target="_blank" rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-gray-200 dark:border-gray-600 text-sm font-medium text-gray-700 dark:text-gray-200 hover:border-violet-400">
                      <CalendarPlus className="w-4 h-4" />{t("הוסף ליומן Google", "Add to Google Calendar")}
                    </a>
                    <a href={icsDataUrl(ev)} download="appointment.ics"
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-gray-200 dark:border-gray-600 text-sm font-medium text-gray-700 dark:text-gray-200 hover:border-violet-400">
                      <Calendar className="w-4 h-4" />{t("הוסף ליומן באייפון", "Add to iPhone / Outlook")}
                    </a>
                  </div>
                );
              })()}
              {asPage ? (
                <div className="space-y-3">
                  <button onClick={() => { setConfirmedBooking(null); setBookingPayment(null); setSelectedSlot(null); }} className="px-6 py-2.5 bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 rounded-xl font-medium text-sm">
                    {t("קבע תור נוסף", "Book another")}
                  </button>
                  <p className="text-xs text-gray-400">
                    {t("לביטול או שינוי, צרו קשר עם העסק.", "To cancel or change, contact the business.")}
                  </p>
                </div>
              ) : (
              <button onClick={onClose} className="px-6 py-2.5 bg-indigo-600 text-white rounded-xl font-medium text-sm hover:bg-indigo-700 transition">
                {lang === "he" ? "סגור" : "Close"}
              </button>
              )}
            </div>
          ) : !(provider.services || []).length ? (
            /* ── No bookable services — nothing to pick a date/slot for ── */
            <div className="text-center py-6">
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {lang === "he" ? "נותן השירות אינו מציע כרגע שירותים להזמנה." : "This provider currently has no bookable services."}
              </p>
              {!asPage && (
              <button onClick={onClose} className="mt-4 px-4 py-2 bg-gray-200 dark:bg-gray-600 rounded-lg text-sm">
                {lang === "he" ? "סגור" : "Close"}
              </button>
              )}
            </div>
          ) : (
            <>
              {/* Service picker */}
              <div>
                <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2">
                  {lang === "he" ? "בחר שירות" : "Choose a service"}
                </label>
                <select
                  value={selectedServiceId}
                  onChange={(e) => { setConfirmError(""); setSelectedServiceId(e.target.value); }}
                  className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  {(provider.services || []).map(s => (
                    <option key={s._id} value={s._id}>
                      {s.name} · {s.duration} {lang === "he" ? "דק׳" : "min"}{s.price ? ` · ₪${s.price}` : ""}
                    </option>
                  ))}
                </select>
              </div>

              {/* Date picker */}
              <div>
                <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4" />
                  {lang === "he" ? "בחר תאריך" : "Choose a date"}
                  {selectedDate && <span className="font-normal text-gray-500">· {formatDateShort(selectedDate, lang)}</span>}
                </label>
                <input
                  type="date"
                  min={minDate}
                  value={selectedDate}
                  onChange={(e) => { dateTouchedRef.current = true; setConfirmError(""); setSelectedDate(e.target.value); }}
                  className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* Slot grid */}
              <div>
                <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-1.5">
                  <Clock className="w-4 h-4" />
                  {lang === "he" ? "בחר שעה" : "Choose a time"}
                </label>
                {slotsLoading ? (
                  <div className="flex justify-center py-6"><Loader2 className="w-6 h-6 animate-spin text-indigo-600" /></div>
                ) : slotsError ? (
                  <div className="text-sm text-red-600 bg-red-50 dark:bg-red-900/30 rounded-lg p-3">{slotsError}</div>
                ) : slots.length === 0 ? (
                  <div className="text-center py-6 text-sm text-gray-400">
                    {lang === "he" ? "אין שעות פנויות בתאריך זה." : "No available times on this date."}
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    {slots.map((slot, i) => {
                      const isSelected = selectedSlot?.startTime === slot.startTime;
                      return (
                        <button
                          key={i}
                          onClick={() => { setConfirmError(""); setSelectedSlot(isSelected ? null : slot); }}
                          className={`px-2 py-2.5 rounded-xl text-xs font-medium border-2 transition ${
                            isSelected
                              ? "bg-indigo-600 text-white border-indigo-600"
                              : "bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-600 hover:border-indigo-400"
                          }`}
                        >
                          <span dir="ltr">{to24h(slot.startTime)}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Shown here (not inside the guest-details block below) so a slot-taken
                  error from handleConfirm's 409 branch stays visible even though that
                  same branch's slot refresh resets selectedSlot to null, which would
                  otherwise unmount the guest-details block before the user ever sees it. */}
              {confirmError && (
                <div className="text-sm text-red-600 bg-red-50 dark:bg-red-900/30 rounded-lg p-3">{confirmError}</div>
              )}

              {/* Guest details */}
              {selectedSlot && (
                <div className="space-y-3 border-t border-gray-200 dark:border-gray-700 pt-4">
                  {selectedService && (
                    <div className="bg-indigo-50 dark:bg-indigo-900/20 rounded-lg p-3 text-xs text-gray-700 dark:text-gray-300">
                      <div className="font-medium text-gray-900 dark:text-white">
                        {selectedService.name} · {selectedService.duration} {lang === "he" ? "דק׳" : "min"}{selectedService.price ? ` · ₪${selectedService.price}` : ""}
                      </div>
                      <div>{formatDateShort(selectedDate, lang)} · <span dir="ltr">{to24h(selectedSlot.startTime)}</span></div>
                      {upfrontAmount > 0 && (
                        <div className="mt-1 text-amber-700 dark:text-amber-300">
                          {provider.payment.mode === "deposit"
                            ? t(`בסוף ההזמנה תתבקש לשלם מקדמה של ₪${upfrontAmount}.`, `You'll be asked for a ₪${upfrontAmount} deposit after booking.`)
                            : t(`בסוף ההזמנה תתבקש לשלם ₪${upfrontAmount}.`, `You'll be asked to pay ₪${upfrontAmount} after booking.`)}
                          {provider.payment.policy ? ` ${provider.payment.policy}` : ""}
                        </div>
                      )}
                    </div>
                  )}
                  <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                    {lang === "he" ? "הפרטים שלך" : "Your details"}
                  </h3>
                  <input
                    type="text"
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    placeholder={lang === "he" ? "שם מלא" : "Full name"}
                    maxLength={200}
                    className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    <input
                      type="email"
                      value={guestEmail}
                      onChange={(e) => setGuestEmail(e.target.value)}
                      placeholder={lang === "he" ? "אימייל (לא חובה)" : "Email (optional)"}
                      dir="ltr"
                      maxLength={200}
                      className="w-full pl-10 pr-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div className="relative">
                    <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    <input
                      type="tel"
                      value={guestPhone}
                      onChange={(e) => setGuestPhone(e.target.value)}
                      placeholder={lang === "he" ? "טלפון נייד (חובה)" : "Mobile phone (required)"}
                      dir="ltr"
                      maxLength={50}
                      className="w-full pl-10 pr-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div className="relative">
                    <MessageSquare className="absolute left-3 top-3 w-4 h-4 text-gray-400" />
                    <textarea
                      value={guestNotes}
                      onChange={(e) => setGuestNotes(e.target.value)}
                      placeholder={lang === "he" ? "הערות (אופציונלי)" : "Notes (optional)"}
                      rows={2}
                      maxLength={2000}
                      className="w-full pl-10 pr-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
                    />
                  </div>

                  <button
                    onClick={handleConfirm}
                    disabled={confirming || !guestName.trim() || !phoneOk}
                    className="w-full flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-6 py-3 rounded-xl font-semibold text-sm transition disabled:opacity-50"
                  >
                    {confirming ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                    {lang === "he" ? "אשר הזמנה" : "Confirm Booking"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
