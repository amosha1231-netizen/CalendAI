import { useRef, useState, useEffect, useCallback } from 'react';
import { movedTimes, minutesAtY } from '../utils/dragTime';

/**
 * Long press an event, then move the finger up or down to change its time.
 * `arm(payload, point)` is called when the long press fires; from then on the
 * page doesn't scroll under the finger and the card follows it. Letting go:
 *  - after a move → onDrop(payload, times) with the new start/end (15-minute steps),
 *  - without a move → onHoldRelease(payload) (the long-press menu, as before).
 * The hour rows of the timeline carry data-hour, which is how a height on
 * screen becomes a time.
 */
export default function useDragToMove({ containerRef, onDrop, onHoldRelease, moveThreshold = 6 }) {
  const stateRef = useRef(null);
  const [drag, setDrag] = useState(null); // { key, dy, times, moving }
  const frame = useRef(null);
  const handlers = useRef({ onDrop, onHoldRelease });
  handlers.current = { onDrop, onHoldRelease };

  const readRows = useCallback(() => {
    const el = containerRef.current;
    if (!el || typeof window === 'undefined') return [];
    const scrollY = window.scrollY || 0;
    return Array.from(el.querySelectorAll('[data-hour]')).map(row => {
      const r = row.getBoundingClientRect();
      return { hour: Number(row.getAttribute('data-hour')), top: r.top + scrollY, height: r.height };
    });
  }, [containerRef]);

  const update = useCallback(() => {
    const s = stateRef.current;
    if (!s || typeof window === 'undefined') return;
    const scrollY = window.scrollY || 0;
    const dy = (s.lastY - s.startY) + (scrollY - s.startScroll);
    if (!s.moving && Math.abs(dy) < moveThreshold) return;
    s.moving = true;
    const startMin = minutesAtY(s.rows, s.startY + s.startScroll);
    const nowMin = minutesAtY(s.rows, s.lastY + scrollY);
    const times = startMin === null || nowMin === null ? null : movedTimes(s.payload.event, nowMin - startMin);
    s.times = times;
    setDrag({ key: s.payload.key, dy, times, moving: true });
  }, [moveThreshold]);

  // Near the top or bottom of the screen, scroll so the event can go further.
  const autoScroll = useCallback(() => {
    frame.current = null;
    const s = stateRef.current;
    if (!s || !s.moving || typeof window === 'undefined') return;
    const edge = 70;
    const h = window.innerHeight || 0;
    let speed = 0;
    if (s.lastY < edge) speed = -Math.ceil((edge - s.lastY) / 6);
    else if (s.lastY > h - edge) speed = Math.ceil((s.lastY - (h - edge)) / 6);
    if (speed) {
      window.scrollBy(0, speed);
      update();
      frame.current = requestAnimationFrame(autoScroll);
    }
  }, [update]);

  const finish = useCallback((commit) => {
    const s = stateRef.current;
    stateRef.current = null;
    if (frame.current && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(frame.current);
    frame.current = null;
    if (typeof document !== 'undefined') {
      document.removeEventListener('pointermove', s?.onMove);
      document.removeEventListener('pointerup', s?.onUp);
      document.removeEventListener('pointercancel', s?.onCancel);
    }
    setDrag(null);
    if (!s || !commit) return;
    // The browser follows the release with a click on whatever is under the
    // finger now (the menu's backdrop, another card): swallow that one click.
    if (typeof document !== 'undefined') {
      const swallow = (e) => { e.stopPropagation(); e.preventDefault(); document.removeEventListener('click', swallow, true); };
      document.addEventListener('click', swallow, true);
      setTimeout(() => document.removeEventListener('click', swallow, true), 400);
    }
    if (s.moving) {
      if (s.times && s.times.changed) handlers.current.onDrop?.(s.payload, s.times);
    } else {
      handlers.current.onHoldRelease?.(s.payload);
    }
  }, []);

  const arm = useCallback((payload, point) => {
    if (!payload || !point || typeof document === 'undefined' || typeof window === 'undefined') return;
    if (stateRef.current) finish(false);
    const s = {
      payload,
      startY: point.y,
      lastY: point.y,
      startScroll: window.scrollY || 0,
      rows: readRows(),
      moving: false,
      times: null,
    };
    s.onMove = (e) => {
      s.lastY = e.clientY;
      update();
      if (s.moving && !frame.current) frame.current = requestAnimationFrame(autoScroll);
    };
    s.onUp = () => finish(true);
    s.onCancel = () => finish(false);
    stateRef.current = s;
    document.addEventListener('pointermove', s.onMove);
    document.addEventListener('pointerup', s.onUp);
    document.addEventListener('pointercancel', s.onCancel);
    setDrag({ key: payload.key, dy: 0, times: null, moving: false });
  }, [readRows, update, autoScroll, finish]);

  // While an event is held, the finger moves the event, not the page. The
  // listener has to exist before the touch starts for iOS and Android to let
  // it stop the scroll, so it stays on and only acts during a hold.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const block = (e) => { if (stateRef.current && e.cancelable) e.preventDefault(); };
    document.addEventListener('touchmove', block, { passive: false });
    return () => {
      document.removeEventListener('touchmove', block);
      if (stateRef.current) finish(false);
    };
  }, [finish]);

  return { drag, arm, cancel: () => finish(false) };
}
