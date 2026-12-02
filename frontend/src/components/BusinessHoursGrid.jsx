import React, { useMemo, useRef, useState } from "react";
import { Plus, X, CalendarOff } from "lucide-react";

// Sunday to Friday: the business page never offers Shabbat.
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
const DAY_SHORT_HE = { Sunday: "א׳", Monday: "ב׳", Tuesday: "ג׳", Wednesday: "ד׳", Thursday: "ה׳", Friday: "ו׳" };
const DAY_SHORT_EN = { Sunday: "Sun", Monday: "Mon", Tuesday: "Tue", Wednesday: "Wed", Thursday: "Thu", Friday: "Fri" };
const STEP = 30; // minutes per cell
const DEFAULT_FROM = 7 * 60;
const DEFAULT_TO = 22 * 60;
const LAST_END = 23 * 60 + 30; // rows end by 23:30 (the server stores 12-hour times within one day)

// "09:30 AM" -> 570, or null.
function toMinutes(time12) {
  const m = typeof time12 === "string" && time12.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!m) return null;
  let h = parseInt(m[1], 10) % 12;
  if (m[3].toUpperCase() === "PM") h += 12;
  return h * 60 + parseInt(m[2], 10);
}

// 570 -> "09:30 AM" (the format the server stores).
function toTime12(min) {
  const h = Math.floor(min / 60);
  const mm = String(min % 60).padStart(2, "0");
  const h12 = h % 12 || 12;
  return `${String(h12).padStart(2, "0")}:${mm} ${h >= 12 && h < 24 ? "PM" : "AM"}`;
}

function clock(min) {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/** Weekly rows -> set of "Day|startMinute" cells (a cell counts when fully inside a row). */
export function cellsFromAvailability(availability) {
  const cells = new Set();
  for (const row of availability || []) {
    const start = toMinutes(row.startTime);
    const end = toMinutes(row.endTime);
    if (start === null || end === null || end <= start) continue;
    for (let t = Math.ceil(start / STEP) * STEP; t + STEP <= Math.min(end, LAST_END); t += STEP) cells.add(`${row.day}|${t}`);
  }
  return cells;
}

/** Set of cells -> weekly rows, joining neighbouring cells into one range. */
export function availabilityFromCells(cells) {
  const rows = [];
  for (const day of DAYS) {
    const starts = [...cells].filter(c => c.startsWith(`${day}|`)).map(c => Number(c.split("|")[1])).sort((a, b) => a - b);
    let from = null;
    let prev = null;
    for (const t of starts) {
      if (from === null) { from = t; prev = t; continue; }
      if (t === prev + STEP) { prev = t; continue; }
      rows.push({ day, startTime: toTime12(from), endTime: toTime12(prev + STEP) });
      from = t; prev = t;
    }
    if (from !== null) rows.push({ day, startTime: toTime12(from), endTime: toTime12(prev + STEP) });
  }
  return rows;
}

/**
 * Tap or drag over the week to choose the hours customers can book.
 * Times already taken in the owner's calendar are skipped automatically by the
 * server, so the owner only marks when the business is open.
 */
export default function BusinessHoursGrid({ lang, availability, onChange, disabled }) {
  const he = lang === "he";
  const cells = useMemo(() => cellsFromAvailability(availability), [availability]);
  const [paint, setPaint] = useState(null); // { on: boolean, cells: Set } while dragging
  const gridRef = useRef(null);
  const shown = paint ? paint.cells : cells;

  // Grid range: 07:00-22:00, stretched to fit hours already saved outside it.
  const { from, to } = useMemo(() => {
    let lo = DEFAULT_FROM;
    let hi = DEFAULT_TO;
    for (const c of cells) {
      const t = Number(c.split("|")[1]);
      lo = Math.min(lo, Math.floor(t / 60) * 60);
      hi = Math.max(hi, t + STEP);
    }
    return { from: lo, to: Math.min(hi, LAST_END) };
  }, [cells]);
  const times = [];
  for (let t = from; t < to; t += STEP) times.push(t);

  const cellAt = (x, y) => {
    try {
      const el = document.elementFromPoint(x, y);
      const key = el && el.getAttribute && el.getAttribute("data-cell");
      return key || null;
    } catch (e) { return null; }
  };
  const apply = (state, key) => {
    if (!key) return state;
    const has = state.cells.has(key);
    if (has === state.on) return state;
    const next = new Set(state.cells);
    if (state.on) next.add(key); else next.delete(key);
    return { ...state, cells: next };
  };
  const onDown = (e) => {
    if (disabled) return;
    const key = e.target.getAttribute && e.target.getAttribute("data-cell");
    if (!key) return;
    e.preventDefault();
    try { gridRef.current?.setPointerCapture?.(e.pointerId); } catch (err) { /* not supported */ }
    setPaint(apply({ on: !cells.has(key), cells: new Set(cells) }, key));
  };
  const onMove = (e) => {
    if (!paint) return;
    const key = cellAt(e.clientX, e.clientY);
    setPaint(p => (p ? apply(p, key) : p));
  };
  const onUp = () => {
    if (!paint) return;
    onChange(availabilityFromCells(paint.cells));
    setPaint(null);
  };

  // Quick fills.
  const setAll = (fromMin, toMin, days) => {
    if (disabled) return;
    const next = new Set();
    for (const d of days) for (let t = fromMin; t + STEP <= toMin; t += STEP) next.add(`${d}|${t}`);
    onChange(availabilityFromCells(next));
  };
  const copySundayToWeek = () => {
    if (disabled) return;
    const next = new Set([...cells].filter(c => c.startsWith("Friday|")));
    for (const c of cells) {
      if (!c.startsWith("Sunday|")) continue;
      const t = c.split("|")[1];
      for (const d of ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"]) next.add(`${d}|${t}`);
    }
    onChange(availabilityFromCells(next));
  };

  const openCount = shown.size;
  const hoursPerWeek = Math.round((openCount * STEP) / 60 * 10) / 10;
  const dayLabel = he ? DAY_SHORT_HE : DAY_SHORT_EN;
  const chip = "shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold border border-indigo-200 text-indigo-700 bg-indigo-50 dark:bg-indigo-900/30 dark:text-indigo-200 dark:border-indigo-800 disabled:opacity-50";

  return (
    <div className="space-y-2">
      <div>
        <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-100">{he ? "מסמנים אילו שעות פתוחות לתורים" : "Mark the hours open for booking"}</h3>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
          {he
            ? "לוחצים או גוררים על המשבצות. שעות שכבר תפוסות ביומן שלך ייחסמו ללקוחות אוטומטית."
            : "Tap or drag over the cells. Times already busy in your calendar are blocked for customers automatically."}
        </p>
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        <button type="button" className={chip} disabled={disabled} onClick={() => setAll(9 * 60, 17 * 60, DAYS.slice(0, 5))}>{he ? "א׳–ה׳ 09–17" : "Sun–Thu 9–5"}</button>
        <button type="button" className={chip} disabled={disabled} onClick={() => setAll(16 * 60, 20 * 60, DAYS.slice(0, 5))}>{he ? "רק ערבים 16–20" : "Evenings 4–8"}</button>
        <button type="button" className={chip} disabled={disabled} onClick={copySundayToWeek}>{he ? "להעתיק את ראשון לכל השבוע" : "Copy Sunday to the week"}</button>
        <button type="button" className={chip} disabled={disabled} onClick={() => onChange([])}>{he ? "לנקות" : "Clear"}</button>
      </div>
      <div
        ref={gridRef}
        className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-2 select-none"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <div className="grid gap-[3px]" style={{ gridTemplateColumns: `38px repeat(${DAYS.length}, minmax(0, 1fr))` }}>
          <span />
          {DAYS.map(d => <span key={d} className="text-center text-[11px] font-semibold text-gray-500">{dayLabel[d]}</span>)}
          {times.map(t => (
            <React.Fragment key={t}>
              <span className={`text-[10px] leading-4 text-gray-400 ${t % 60 ? "opacity-0" : ""}`} dir="ltr">{clock(t)}</span>
              {DAYS.map(d => {
                const key = `${d}|${t}`;
                const on = shown.has(key);
                const shabbatSoon = d === "Friday" && t >= 15 * 60;
                return (
                  <span
                    key={key}
                    data-cell={key}
                    role="checkbox"
                    aria-checked={on}
                    aria-label={`${dayLabel[d]} ${clock(t)}`}
                    style={{ touchAction: "none" }}
                    className={`h-4 rounded-[4px] cursor-pointer transition-colors ${on ? "bg-emerald-400/80 dark:bg-emerald-500/70" : shabbatSoon ? "bg-gray-100 dark:bg-gray-700/60 opacity-50" : "bg-gray-100 dark:bg-gray-700/60"}`}
                  />
                );
              })}
            </React.Fragment>
          ))}
        </div>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        {openCount
          ? (he ? `${hoursPerWeek} שעות פתוחות בשבוע. ביום שישי התורים נעצרים לפני כניסת שבת.` : `${hoursPerWeek} open hours a week. Friday bookings stop before Shabbat.`)
          : (he ? "עדיין לא סימנת שעות, ולכן אין תורים פנויים בעמוד העסק." : "No hours marked yet, so your business page has no free times.")}
      </p>
    </div>
  );
}

/** Single days the business is closed: holiday, vacation, sick day. */
export function ClosedDatesEditor({ lang, dates, onChange, disabled }) {
  const he = lang === "he";
  const [draft, setDraft] = useState("");
  const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
  const add = () => {
    if (!draft || draft < today || dates.includes(draft)) { setDraft(""); return; }
    onChange([...dates, draft].sort());
    setDraft("");
  };
  const label = (iso) => {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    try {
      return dt.toLocaleDateString(he ? "he-IL" : "en-US", { weekday: "short", day: "numeric", month: "numeric" });
    } catch (e) { return iso; }
  };
  const upcoming = dates.filter(d => d >= today);
  return (
    <div className="rounded-xl border border-gray-200 dark:border-gray-700 p-3 space-y-2">
      <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-100 flex items-center gap-1.5">
        <CalendarOff className="w-4 h-4 text-rose-500" />{he ? "ימים שהעסק סגור" : "Days the business is closed"}
      </h3>
      <p className="text-xs text-gray-500 dark:text-gray-400">{he ? "חג, חופשה או יום מחלה: לקוחות לא יוכלו לקבוע ביום הזה." : "Holiday, vacation or a sick day: customers can't book that day."}</p>
      <div className="flex gap-2">
        <input type="date" min={today} value={draft} onChange={(e) => setDraft(e.target.value)} disabled={disabled}
          className="flex-1 min-w-0 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white" />
        <button type="button" onClick={add} disabled={disabled || !draft}
          className="shrink-0 px-3 py-2 rounded-xl bg-rose-50 text-rose-700 text-sm font-semibold inline-flex items-center gap-1 disabled:opacity-50">
          <Plus className="w-4 h-4" />{he ? "סגור" : "Close"}
        </button>
      </div>
      {upcoming.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {upcoming.map(d => (
            <span key={d} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-50 dark:bg-rose-900/30 text-rose-700 dark:text-rose-200 text-xs font-medium">
              {label(d)}
              <button type="button" onClick={() => onChange(dates.filter(x => x !== d))} disabled={disabled} aria-label={he ? "להסיר" : "Remove"}>
                <X className="w-3.5 h-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// One-off hours on a date, on top of the weekly hours (also what the AI chat
// adds for "פתח לי את מחר 16-19"). Rows are { date, startTime, endTime } with
// the server's "04:00 PM" times.
export function ExtraHoursEditor({ lang, rows, onChange, disabled }) {
  const he = lang === "he";
  const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
  const [date, setDate] = useState("");
  const [from, setFrom] = useState("16:00");
  const [to, setTo] = useState("19:00");
  const toMin24 = (s) => { const m = String(s || "").match(/^(\d{1,2}):(\d{2})$/); return m ? +m[1] * 60 + +m[2] : null; };
  const isShabbat = (iso) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 6; };
  const add = () => {
    const s = toMin24(from);
    const e = toMin24(to);
    if (!date || date < today || isShabbat(date) || s === null || e === null || e <= s) return;
    const next = [...rows, { date, startTime: toTime12(s), endTime: toTime12(e) }]
      .sort((a, b) => (a.date === b.date ? (toMinutes(a.startTime) ?? 0) - (toMinutes(b.startTime) ?? 0) : a.date < b.date ? -1 : 1));
    onChange(next);
    setDate("");
  };
  const label = (iso) => {
    const [y, m, d] = iso.split("-").map(Number);
    try {
      return new Date(y, m - 1, d).toLocaleDateString(he ? "he-IL" : "en-US", { weekday: "short", day: "numeric", month: "numeric" });
    } catch (e) { return iso; }
  };
  const upcoming = rows.filter(r => r.date >= today);
  const inputClass = "min-w-0 px-2 py-2 border border-gray-300 dark:border-gray-600 rounded-xl text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white";
  return (
    <div className="rounded-xl border border-gray-200 dark:border-gray-700 p-3 space-y-2">
      <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-100 flex items-center gap-1.5">
        <Plus className="w-4 h-4 text-emerald-600" />{he ? "שעות מיוחדות בתאריך" : "Extra hours on a date"}
      </h3>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        {he ? "פתיחה חד-פעמית, בנוסף לשעות הקבועות. אפשר גם לכתוב לעוזר: \"פתח לי את מחר 16-19\"." : "One-off opening on top of the weekly hours. You can also tell the assistant: \"open tomorrow 4-7pm\"."}
      </p>
      <input type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} disabled={disabled} className={`${inputClass} w-full`} aria-label={he ? "תאריך" : "Date"} />
      <div className="flex gap-2">
        <input type="time" step="1800" value={from} onChange={(e) => setFrom(e.target.value)} disabled={disabled} className={`${inputClass} flex-1`} aria-label={he ? "משעה" : "From"} />
        <input type="time" step="1800" value={to} onChange={(e) => setTo(e.target.value)} disabled={disabled} className={`${inputClass} flex-1`} aria-label={he ? "עד שעה" : "To"} />
        <button type="button" onClick={add} disabled={disabled || !date}
          className="shrink-0 px-3 py-2 rounded-xl bg-emerald-50 text-emerald-700 text-sm font-semibold inline-flex items-center gap-1 disabled:opacity-50">
          <Plus className="w-4 h-4" />{he ? "פתח" : "Open"}
        </button>
      </div>
      {upcoming.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {upcoming.map((r, i) => (
            <span key={`${r.date}-${r.startTime}-${i}`} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-200 text-xs font-medium">
              <span>{label(r.date)}</span>
              <span dir="ltr">{clock(toMinutes(r.startTime))}–{clock(toMinutes(r.endTime))}</span>
              <button type="button" onClick={() => onChange(rows.filter(x => x !== r))} disabled={disabled} aria-label={he ? "להסיר" : "Remove"}>
                <X className="w-3.5 h-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
