import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import {
  BUTTON_SIZE, FLOATING_CHAT_EVENT, clampPosition, defaultPosition,
  getFloatingChatPref, getSavedPosition, savePosition, setFloatingChatPref,
} from '../utils/floatingChat';

/**
 * Grammarly-style floating button for desktop: drag it anywhere, click to jump to
 * the AI chat box. The small x (on hover) turns it off; it can be turned back on
 * from the account settings.
 */
export default function FloatingChatButton({ lang = 'he', onOpen }) {
  const he = lang === 'he';
  const [enabled, setEnabled] = useState(() => getFloatingChatPref());
  const [pos, setPos] = useState(null);
  const drag = useRef(null);
  const moved = useRef(false);

  useEffect(() => {
    const onPref = (e) => setEnabled(!!e.detail);
    window.addEventListener(FLOATING_CHAT_EVENT, onPref);
    return () => window.removeEventListener(FLOATING_CHAT_EVENT, onPref);
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    const place = () => {
      try {
        const w = window.innerWidth, h = window.innerHeight;
        setPos(clampPosition(getSavedPosition() || defaultPosition(w, h, he), w, h));
      } catch (e) {}
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [enabled, he]);

  const onPointerDown = useCallback((e) => {
    if (e.button !== undefined && e.button !== 0) return;
    drag.current = { sx: e.clientX, sy: e.clientY, ox: pos.x, oy: pos.y };
    moved.current = false;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
  }, [pos]);

  const onPointerMove = useCallback((e) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!moved.current && Math.abs(dx) + Math.abs(dy) < 5) return;
    moved.current = true;
    setPos(clampPosition({ x: d.ox + dx, y: d.oy + dy }, window.innerWidth, window.innerHeight));
  }, []);

  const onPointerUp = useCallback(() => {
    const wasDrag = moved.current;
    drag.current = null;
    if (wasDrag) {
      setPos((p) => { if (p) savePosition(p); return p; });
    } else if (onOpen) {
      onOpen();
    }
  }, [onOpen]);

  if (!enabled || !pos) return null;
  const label = he ? 'דברו עם ה-AI (אפשר לגרור)' : 'Talk to the AI (drag to move)';
  return (
    <div
      className="group fixed z-30 select-none"
      style={{ left: pos.x, top: pos.y, width: BUTTON_SIZE, height: BUTTON_SIZE, touchAction: 'none' }}
    >
      <button
        type="button"
        aria-label={label}
        title={label}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && onOpen) { e.preventDefault(); onOpen(); } }}
        className="w-full h-full rounded-full bg-aurora text-white shadow-glow flex items-center justify-center cursor-grab active:cursor-grabbing hover:brightness-105 transition"
      >
        <Sparkles className="w-6 h-6" />
      </button>
      <button
        type="button"
        aria-label={he ? 'הסרת הכפתור הצף' : 'Remove floating button'}
        title={he ? 'הסרה (אפשר להחזיר בהגדרות)' : 'Remove (turn back on in settings)'}
        onClick={() => setFloatingChatPref(false)}
        className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#0E1020]/80 text-white items-center justify-center hidden group-hover:flex hover:bg-[#FF5C7A]"
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  );
}
