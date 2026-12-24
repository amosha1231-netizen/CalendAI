import React, { useState, useEffect, useCallback, useRef } from 'react';
import { formatClock, formatTimeString } from "../utils/timeFormat";
import { 
  Clock, Moon, Bell, BellRing, MapPin, Edit3, Trash2, 
  Sun
} from 'lucide-react';
import { getTodayHebrewInfo } from '../utils/hebrewCalendar';
import { ReminderChip } from './Reminders';
import { HomeworkChip } from './Homework';
import TaskStatusCircle, { TaskProgressSummary } from './TaskStatusCircle';
import { toDateKey, addDaysKey, taskKey, fetchTaskStatuses, saveTaskStatus, summarizeStatuses } from '../utils/taskStatus';
import { eventsOnDate } from '../utils/eventOccurrence';
import useLongPress from '../hooks/useLongPress';
import useDragToMove from '../hooks/useDragToMove';
import EventKindMenu from './EventKindMenu';
import { layoutBlocks, formatDuration } from '../utils/timelineLayout';
import { wazeNavigateUrl } from '../utils/waze';

const HOURS = Array.from({ length: 24 }, (_, i) => i);
// Height of one hour on the timeline; an event is as tall as its real length.
const HOUR_HEIGHT = 60;

export default function DayView({ 
  date, schedule, dayKey, lang, t, 
  onEditEvent, onRemoveEvent, onSlotClick, onToggleTask, onMoveEvent,
  locationFilter, LOCATION_LABELS,
  reminders = [], onOpenReminders, user,
  homework = [], onOpenHomework
}) {
  const [hebrewInfo, setHebrewInfo] = useState({ hebDate: '', holidays: [], holidayName: null });
  const isRTL = lang === 'he';
  const today = new Date();
  const isToday = date && 
    date.getDate() === today.getDate() && 
    date.getMonth() === today.getMonth() && 
    date.getFullYear() === today.getFullYear();

  useEffect(() => {
    let cancelled = false;
    getTodayHebrewInfo(date).then(info => { if (!cancelled) setHebrewInfo(info); }).catch(() => {});
    return () => { cancelled = true; };
  }, [date ? date.getTime() : 0]);

  // Task marks (done / postponed / not done) for this day and the 6 days before it.
  const dateKey = toDateKey(date || new Date());
  const weekFrom = addDaysKey(dateKey, -6);
  const isSignedIn = Boolean(user);
  const [statusItems, setStatusItems] = useState([]);
  const [statusError, setStatusError] = useState('');
  useEffect(() => {
    let cancelled = false;
    fetchTaskStatuses(isSignedIn ? user : null, weekFrom, dateKey)
      .then(items => { if (!cancelled) setStatusItems(items); })
      .catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateKey, isSignedIn]);

  const statusFor = (event) => {
    const key = taskKey(event);
    return statusItems.find(i => i.date === dateKey && i.key === key)?.status || null;
  };

  // Long press on an event: let go without moving → menu (event or task);
  // move the finger up or down → drag the event to a new time.
  const pressedRef = useRef(null);
  const pointRef = useRef(null);
  const timelineRef = useRef(null);
  const [kindMenu, setKindMenu] = useState(null);
  const { drag, arm } = useDragToMove({
    containerRef: timelineRef,
    onHoldRelease: payload => { if (onToggleTask) setKindMenu(payload); },
    onDrop: (payload, times) => { if (onMoveEvent) onMoveEvent(payload.day, payload.index, times); },
  });
  const { handlers: pressHandlers, wasLongPress } = useLongPress(() => {
    const pressed = pressedRef.current;
    if (!pressed) return;
    if (onMoveEvent) arm(pressed, pointRef.current);
    else if (onToggleTask) setKindMenu(pressed);
  });

  const handleStatusChange = async (event, status) => {
    const key = taskKey(event);
    if (!key) return;
    const previous = statusItems;
    const rest = statusItems.filter(i => !(i.date === dateKey && i.key === key));
    setStatusItems(status ? [...rest, { date: dateKey, key, title: event.title, startTime: event.startTime, status }] : rest);
    setStatusError('');
    try {
      await saveTaskStatus(isSignedIn ? user : null, { date: dateKey, key, title: event.title, startTime: event.startTime, status });
    } catch (e) {
      setStatusItems(previous);
      setStatusError(t.taskStatusSaveFailed);
    }
  };

  const getEventsForDay = useCallback(() => {
    // schedule['Today'] is a copy of today's weekday list (the server rebuilds
    // it from schedule[<weekday>] on every save and load), so show one list
    // or the other, never both: adding both put every event of today on the
    // screen twice, and put today's events on every other day too.
    const sourceKey = dayKey || 'Today';
    const allEvents = [];
    // Each weekday list holds every event on that weekday, including one-off
    // meetings for a single date: keep only what really happens on `date`.
    for (const ev of eventsOnDate(schedule[sourceKey] || [], date)) {
      if (!ev._dayKey) ev._dayKey = sourceKey;
      allEvents.push(ev);
    }
    // Filter by location
    if (locationFilter && locationFilter !== 'all') {
      return allEvents.filter(e => e.location === locationFilter);
    }
    return allEvents;
  }, [schedule, dayKey, locationFilter, date]);

  const timeToMinutes = (timeStr) => {
    if (!timeStr) return -1;
    // Try 12-hour AM/PM format first (e.g., "03:00 PM", "05:00 AM")
    const ampmMatch = timeStr.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
    if (ampmMatch) {
      let h = parseInt(ampmMatch[1], 10);
      const m = parseInt(ampmMatch[2], 10);
      if (ampmMatch[3].toUpperCase() === 'PM' && h !== 12) h += 12;
      if (ampmMatch[3].toUpperCase() === 'AM' && h === 12) h = 0;
      return h * 60 + m;
    }
    // Fallback to 24-hour format (e.g., "15:00", "09:30")
    const h24Match = timeStr.match(/(\d{1,2}):(\d{2})/);
    if (h24Match) {
      const h = parseInt(h24Match[1], 10);
      const m = parseInt(h24Match[2], 10);
      return h * 60 + m;
    }
    return -1;
  };

  const events = getEventsForDay();
  const sortedEvents = [...events].sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
  // Only tasks get a done circle; a regular event is just a block in the schedule.
  const dayTasks = sortedEvents.filter(e => e.isTask);
  const dayKeys = new Set(dayTasks.map(taskKey));
  const dayStatusItems = statusItems.filter(i => i.date === dateKey && dayKeys.has(i.key));
  const weekSummary = summarizeStatuses(statusItems);

  const formatHour = (hour) => formatClock(hour, 0, lang);

  const blocks = layoutBlocks({
    events: sortedEvents,
    reminders,
    timeToMinutes,
    reminderMinutes: r => {
      const m = timeToMinutes(String(r.time || ''));
      if (m >= 0) return m;
      const h = parseInt(String(r.time), 10);
      return Number.isNaN(h) ? null : h * 60;
    },
    hourHeight: HOUR_HEIGHT,
  });
  // Side by side: the first column is full width and each later one starts
  // further along and is drawn on top, so a long event keeps its title readable.
  const blockPlacement = (item) => ({
    insetInlineStart: `calc(${(item.col / item.cols) * 100}% + 2px)`,
    width: `calc(${((item.cols - item.col) / item.cols) * 100}% - 4px)`,
    zIndex: 10 + item.col,
  });
  const nowMinutes = today.getHours() * 60 + today.getMinutes();

  const renderEventCard = (item, idx) => {
    const { event } = item;
    const isLong = Boolean(item.isLong);
    // A short block (under ~50 minutes) shows title and time on one line.
    const compact = item.height < 48;
    const roomy = item.height >= 96;
    const actualIndex = schedule[event._dayKey || dayKey]?.findIndex(e => e === event);
    const dragKey = `${event._dayKey || dayKey}|${actualIndex}`;
    const isDragged = Boolean(drag) && actualIndex >= 0 && drag.key === dragKey;
    const accent = isLong
      ? (event.isSleep ? 'bg-indigo-50 border-indigo-100 border-r-indigo-500' : 'bg-blue-50 border-blue-100 border-r-blue-500')
      : 'bg-white border-slate-200 border-r-blue-400 hover:border-blue-400 shadow-sm';
    const style = {
      position: 'absolute',
      top: item.top + 1,
      height: item.height - 2,
      ...blockPlacement(item),
    };
    return (
      <div
        key={idx}
        className={`group ${compact ? 'ps-2 pe-5 md:pe-2 py-1 flex-row items-center gap-2' : 'px-2.5 py-1.5 flex-col gap-0.5'} rounded-xl border border-r-[3px] flex hover:shadow-md cursor-pointer ${accent} ${item.col > 0 ? 'ring-2 ring-white' : ''} ${isDragged ? 'ring-2 ring-blue-400 shadow-xl' : 'transition'}`}
        onClick={e => { e.stopPropagation(); if (wasLongPress()) return; if (actualIndex >= 0 && onEditEvent) onEditEvent(event._dayKey || dayKey, actualIndex); }}
        {...pressHandlers}
        onPointerDown={e => { e.stopPropagation(); pointRef.current = { x: e.clientX, y: e.clientY }; pressedRef.current = actualIndex >= 0 ? { event, day: event._dayKey || dayKey, index: actualIndex, key: dragKey } : null; pressHandlers.onPointerDown(e); }}
        onPointerMove={e => { pointRef.current = { x: e.clientX, y: e.clientY }; pressHandlers.onPointerMove(e); }}
        data-dragging={isDragged ? 'true' : undefined}
        style={{
          ...style,
          WebkitTouchCallout: 'none', WebkitUserSelect: 'none', userSelect: 'none',
          ...(isDragged ? { transform: `translateY(${drag.dy}px) scale(1.02)`, touchAction: 'none', zIndex: 40 } : {})
        }}
      >
        {isDragged && (
          <div className="absolute -top-3 start-3 z-20 rounded-full bg-blue-600 text-white text-[11px] font-semibold px-2.5 py-0.5 shadow" dir="ltr" aria-live="polite">
            {drag.times
              ? `${formatTimeString(drag.times.startTime, lang)} - ${formatTimeString(drag.times.endTime, lang)}`
              : (isRTL ? 'גררו למעלה או למטה' : 'Drag up or down')}
          </div>
        )}
        <button
          onClick={e => { e.stopPropagation(); if (actualIndex >= 0) onRemoveEvent && onRemoveEvent(event._dayKey || dayKey, actualIndex); }}
          aria-label={t.deleteEvent || (isRTL ? 'מחק אירוע' : 'Delete event')}
          className="absolute -top-2 -end-2 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 bg-white text-red-500 border border-red-200 md:bg-red-500 md:text-white md:border-0 rounded-full w-6 h-6 md:w-5 md:h-5 flex items-center justify-center transition shadow-sm z-10"
        >
          <Trash2 className="w-3 h-3" />
        </button>
        <div className={`font-semibold text-sm text-slate-800 flex items-center gap-1.5 min-w-0 ${compact ? 'flex-1' : ''}`}>
          {event.isTask && <TaskStatusCircle status={statusFor(event)} onChange={s => handleStatusChange(event, s)} t={t} />}
          {event.isSleep && <Moon className="w-3.5 h-3.5 text-indigo-500 shrink-0" />}
          {event.reminderMinutesBefore > 0 && <Bell className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
          <span className={`truncate ${event.isTask && statusFor(event) === 'done' ? 'line-through text-slate-400' : ''}`}>{event.title}</span>
          {isLong && !compact ? (
            <span className={`ms-auto shrink-0 text-[11px] font-medium rounded-full px-2 py-0.5 ${event.isSleep ? 'bg-indigo-100 text-indigo-600' : 'bg-blue-100 text-blue-600'}`}>
              {formatDuration(item.span.duration, lang)}
            </span>
          ) : !compact && (
            <Edit3 className="w-3 h-3 text-slate-300 md:opacity-0 md:group-hover:opacity-100 transition-opacity ms-auto shrink-0" />
          )}
        </div>
        <div className="flex items-center gap-1 text-xs text-slate-500 shrink-0">
          {!compact && <Clock className="w-3 h-3 text-slate-400 shrink-0" />}
          <span dir="ltr">{formatTimeString(event.startTime, lang)}{compact && item.cols > 1 ? "" : ` - ${formatTimeString(event.endTime, lang)}`}</span>
          {event.isSleep && !compact && <span className="text-[10px] text-indigo-500 mr-1">{t.sleepLabel}</span>}
          {!compact && !roomy && event.place && (
            <a
              href={wazeNavigateUrl(event.place)} target="_blank" rel="noopener noreferrer"
              onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}
              aria-label={`${t.navigateWaze || 'Navigate in Waze'}: ${event.place}`} title={`${t.navigateWaze || 'Navigate in Waze'}: ${event.place}`}
              className="ms-auto inline-flex items-center justify-center w-6 h-6 -my-1 rounded-md text-sky-700 bg-sky-50 border border-sky-200 hover:bg-sky-100"
            >
              <MapPin className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
        {roomy && event.reminderMinutesBefore > 0 && (
          <div className="flex items-center gap-1 text-[10px] text-amber-600">
            <BellRing className="w-2.5 h-2.5" />
            <span>{t.reminderColon} {event.reminderMinutesBefore} {t.reminderMinutes}</span>
          </div>
        )}
        {roomy && event.isTask && (
          <div className="flex items-center gap-1 text-[10px] text-emerald-700">
            <BellRing className="w-2.5 h-2.5" />
            <span>{(t.taskWithPing || 'Task · ping at {time}').replace('{time}', formatTimeString(event.startTime, lang))}</span>
          </div>
        )}
        {roomy && event.place && (
          <a
            href={wazeNavigateUrl(event.place)} target="_blank" rel="noopener noreferrer"
            onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}
            className="inline-flex items-center gap-1 self-start max-w-full text-[11px] font-medium text-sky-700 bg-sky-50 border border-sky-200 rounded-md px-1.5 py-0.5 hover:bg-sky-100"
          >
            <MapPin className="w-3 h-3 shrink-0" />
            <span className="truncate">{t.navigateWaze || 'Navigate in Waze'}: {event.place}</span>
          </a>
        )}
        {!compact && item.height >= 72 && event.location && !event.isTask && (
          <div className="flex items-center gap-1 text-[10px] text-slate-400">
            <MapPin className="w-2.5 h-2.5" />
            <span>{LOCATION_LABELS?.[event.location] || event.location}</span>
          </div>
        )}
      </div>
    );
  };

  const monthNames = t.monthNames || ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const dayNames = [t.daySunday, t.dayMonday, t.dayTuesday, t.dayWednesday, t.dayThursday, t.dayFriday, t.daySaturday];
  const dayOfWeek = date ? dayNames[date.getDay()] : '';
  const monthName = date ? monthNames[date.getMonth()] : '';
  const dayNum = date ? date.getDate() : '';
  const year = date ? date.getFullYear() : '';

  return (
    <div className="bg-white rounded-3xl shadow-sm border border-slate-100 p-5">
      {/* Day Header with Hebrew Date + Holiday Badge */}
      <div className="flex flex-col items-center mb-6 pb-4 border-b border-slate-100">
        <div className="text-sm font-medium text-slate-500">{dayOfWeek}</div>
        <div className="text-3xl font-bold text-slate-800 mt-1">
          {dayNum} {monthName} {year}
        </div>
        {isToday && (
          <div className="mt-1 px-3 py-0.5 bg-blue-100 text-blue-700 text-xs font-medium rounded-full">
            {t.viewToday}
          </div>
        )}
        {/* Hebrew Date */}
        {hebrewInfo.hebDate && (
          <div className="mt-2 text-sm text-indigo-600 font-medium">
            {t.hebrewDatePrefix}: {hebrewInfo.hebDate}
          </div>
        )}
        {/* Holiday Badges */}
        {hebrewInfo.holidays.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {hebrewInfo.holidays.map((h, i) => (
              <span
                key={i}
                className={`px-2.5 py-0.5 text-xs font-medium rounded-full ${
                  h.isMajor 
                    ? 'bg-amber-100 text-amber-800 border border-amber-300' 
                    : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                }`}
              >
                {h.isMajor ? '🕯️ ' : ''}{h.name}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Events Summary Bar */}
      {sortedEvents.length > 0 && (
        <div className="flex items-center gap-2 mb-4 text-xs text-slate-500">
          <Sun className="w-3.5 h-3.5 text-blue-500" />
          <span>{sortedEvents.length} {t.dayDetailEvents}</span>
          <span className="text-slate-300">·</span>
          <span>
            {sortedEvents[0]?.startTime} - {sortedEvents[sortedEvents.length - 1]?.endTime}
          </span>
        </div>
      )}

      {dayTasks.length > 0 && (
        <TaskProgressSummary dayItems={dayStatusItems} dayTotal={dayTasks.length} weekSummary={weekSummary} t={t} />
      )}
      {statusError && (
        <div className="mb-3 text-xs text-rose-600 bg-rose-50 border border-rose-100 rounded-xl px-3 py-2">{statusError}</div>
      )}

      {/* Homework due on this day (lecturer courses, components/Homework.jsx) */}
      {homework.length > 0 && (
        <div className="mb-3 space-y-1.5">
          {homework.map(h => <HomeworkChip key={h.id} item={h} lang={lang} onClick={onOpenHomework} />)}
        </div>
      )}

      {/* Hourly Timeline: equal hour rows (they carry data-hour for dragging)
          with every event drawn once on top, as tall as its real length. */}
      <div className="flex gap-3">
        <div className="w-14 shrink-0" dir="ltr">
          {HOURS.map(hour => (
            <div key={hour} style={{ height: HOUR_HEIGHT, position: 'relative', top: hour ? -7 : 0 }} className="text-right text-xs text-slate-900 font-bold font-mono">
              {formatHour(hour)}
            </div>
          ))}
        </div>
        <div className="relative flex-1 min-w-0" ref={timelineRef} style={{ height: HOURS.length * HOUR_HEIGHT }}>
          {HOURS.map(hour => (
            <div
              key={hour}
              data-hour={hour}
              style={{ height: HOUR_HEIGHT }}
              className="border-t border-slate-200 hover:bg-blue-50/40 transition cursor-pointer flex items-center justify-center group/slot"
              onClick={() => onSlotClick && onSlotClick(dayKey, `${String(hour).padStart(2,'0')}:00`)}
            >
              <span className="text-xs text-slate-300 opacity-0 group-hover/slot:opacity-100">+</span>
            </div>
          ))}
          {isToday && (
            <div className="absolute inset-x-0 z-20 pointer-events-none flex items-center" style={{ top: nowMinutes * HOUR_HEIGHT / 60 }}>
              <span className="w-2 h-2 -ms-1 rounded-full bg-rose-500" />
              <span className="flex-1 h-px bg-rose-500" />
            </div>
          )}
          {blocks.map((item, idx) => item.kind === 'reminder' ? (
            <div
              key={`r-${item.reminder.id || idx}`}
              className="absolute"
              style={{ top: item.top + 1, height: item.height - 2, ...blockPlacement(item) }}
              onClick={e => e.stopPropagation()}
            >
              <ReminderChip reminder={item.reminder} lang={lang} onClick={onOpenReminders} />
            </div>
          ) : renderEventCard(item, idx))}
        </div>
      </div>

      {kindMenu && (
        <EventKindMenu
          event={kindMenu.event}
          t={t}
          onClose={() => setKindMenu(null)}
          onPick={isTask => { const m = kindMenu; setKindMenu(null); onToggleTask(m.day, m.index, isTask); }}
        />
      )}

      {/* Empty State */}
      {sortedEvents.length === 0 && reminders.length === 0 && homework.length === 0 && !hebrewInfo.holidayName && (
        <div className="text-center py-12">
          <Sun className="w-12 h-12 text-slate-200 mx-auto mb-3" />
          <p className="text-sm text-slate-400">{t.noEvents}</p>
        </div>
      )}
    </div>
  );
}