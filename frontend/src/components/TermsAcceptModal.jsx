import { useState } from "react";
import { FileText, Loader2 } from "lucide-react";
import safeStorage from "../utils/safeStorage";

const API_BASE = import.meta.env.VITE_API_URL || "";

// The "I have read and agree" line used at sign-up, here and in "My business".
export function TermsCheckbox({ lang, checked, onChange, business = false, className = "" }) {
  const he = lang === "he";
  const link = "text-indigo-600 underline font-semibold";
  return (
    <label className={`flex items-start gap-2.5 text-sm text-slate-700 dark:text-gray-200 cursor-pointer select-none ${className}`}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 w-5 h-5 shrink-0 accent-indigo-600"
      />
      <span>
        {he ? "קראתי ואני מאשר/ת את " : "I have read and agree to the "}
        <a href="/terms" target="_blank" rel="noopener noreferrer" className={link} onClick={(e) => e.stopPropagation()}>
          {he ? "תנאי השימוש" : "Terms of Service"}
        </a>
        {he ? " ואת " : " and the "}
        <a href="/privacy" target="_blank" rel="noopener noreferrer" className={link} onClick={(e) => e.stopPropagation()}>
          {he ? "מדיניות הפרטיות" : "Privacy Policy"}
        </a>
        {business
          ? (he ? ", כולל הכללים לעסקים." : ", including the rules for businesses.")
          : "."}
      </span>
    </label>
  );
}

function getToken() {
  try {
    return safeStorage.getItem("token") || safeStorage.getItem("calendai-jwt") || "";
  } catch (e) {
    return "";
  }
}

// Shown once to a signed-in user who has not accepted the current Terms
// (new Google / Microsoft / Apple sign-ups, and existing users after a change).
export default function TermsAcceptModal({ lang, version, onAccepted, onSignOut }) {
  const he = lang === "he";
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const accept = async () => {
    if (!checked || busy) return;
    setBusy(true);
    setError("");
    try {
      const token = getToken();
      const res = await fetch(`${API_BASE}/api/account/accept-terms`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ version })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "failed");
      onAccepted(data);
    } catch (e) {
      setError(he ? "השמירה נכשלה. נסו שוב." : "Could not save. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[10000] bg-black/50 flex items-center justify-center p-4" dir={he ? "rtl" : "ltr"}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6" role="dialog" aria-modal="true" aria-labelledby="terms-accept-title">
        <div className="flex items-center gap-2 mb-3">
          <span className="w-9 h-9 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <FileText className="w-5 h-5" />
          </span>
          <h3 id="terms-accept-title" className="text-lg font-bold text-slate-800">
            {he ? "לפני שמתחילים" : "Before you start"}
          </h3>
        </div>
        <p className="text-sm text-slate-600 mb-3">
          {he
            ? "כדי להשתמש ב-CalendAI יש לאשר את תנאי השימוש. כמה דברים חשובים מתוכם:"
            : "To use CalendAI, please accept the Terms of Service. A few important points:"}
        </p>
        <ul className="text-sm text-slate-600 space-y-1.5 mb-4 list-disc ps-5">
          <li>{he ? "השירות אינו פעיל בשבת." : "The service is not active on Shabbat."}</li>
          <li>{he
            ? "תוכן ועסקים צריכים להתאים לרוח השירות (צניעות וערכי תורה). אנחנו רשאים לא לאשר או להסיר תוכן או עסק שאינו ראוי."
            : "Content and businesses must fit the spirit of the service (modesty and Torah values). We may refuse or remove content or a business that is not appropriate."}</li>
          <li>{he ? "בינה מלאכותית יכולה לטעות: כדאי לבדוק אירועים שנוצרו." : "AI can make mistakes: check the events it creates."}</li>
        </ul>
        <TermsCheckbox lang={lang} checked={checked} onChange={setChecked} className="mb-4" />
        {error && <div className="text-sm text-red-600 bg-red-50 p-2 rounded-lg mb-3">{error}</div>}
        <button
          type="button"
          onClick={accept}
          disabled={!checked || busy}
          className="w-full px-4 py-3 bg-indigo-600 text-white rounded-xl font-semibold hover:bg-indigo-700 transition shadow-lg disabled:bg-indigo-300 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          {he ? "מאשר/ת וממשיך/ה" : "Agree and continue"}
        </button>
        {onSignOut && (
          <button type="button" onClick={onSignOut} className="w-full mt-2 text-sm text-slate-500 hover:text-slate-700 py-2">
            {he ? "לא עכשיו, התנתקות" : "Not now, sign out"}
          </button>
        )}
      </div>
    </div>
  );
}
