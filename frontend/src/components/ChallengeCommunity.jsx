import React, { useCallback, useEffect, useState } from 'react';
import { X, Heart, MessageCircle, MoreHorizontal, Loader2, Send, Check, ShieldCheck, Flag, EyeOff, Trash2, RotateCcw, ChevronLeft, ChevronRight } from 'lucide-react';
import api from '../api/axios';
import { saveTaskStatus, toDateKey } from '../utils/taskStatus';
import { notifyTasksChanged } from '../utils/dailyTasks';
import { toBody } from './TasksToday';

// ──────────────────────────────────────────────
// A challenge's community page: everyone's completion % on top, my day and
// a "done today" button, then the feed of official CalendAI posts and
// participants' posts. Authors show as "First L." only.
// The owner also gets the review queue for official posts and hidden posts.
// ──────────────────────────────────────────────

const MAX_LEN = 500;

const STR = {
  he: {
    participants: n => `${n} משתתפים`,
    days: n => `אתגר של ${n} ימים`,
    weekPct: p => `${p}% עמדו ביעד השבוע`,
    weekSub: 'ממוצע של כל המשתתפים, 7 ימים אחרונים',
    today: (d, e) => `היום: ${d} מתוך ${e} כבר סימנו ✓`,
    noOne: 'עוד אין משתתפים. הצטרפו ראשונים!',
    myDay: (n, d) => d ? `אני: יום ${Math.min(n, d)} מתוך ${d}` : `אני: יום ${n}`,
    streak: n => `🔥 רצף ${n}`,
    doneToday: '✓ ביצעתי היום',
    didToday: '✓ בוצע היום',
    join: 'הצטרפו לאתגר',
    signIn: 'התחברו כדי להצטרף ולשתף',
    all: 'הכל', official: 'מ-CalendAI', experiences: 'חוויות',
    officialBadge: 'רשמי',
    placeholder: 'איך הולך לך היום?',
    send: 'שתף',
    joinToPost: 'הצטרפו לאתגר כדי לשתף',
    comments: 'תגובות',
    commentPh: 'כתבו תגובה...',
    empty: 'עוד אין פוסטים. ספרו איך הולך לכם!',
    more: 'עוד פוסטים',
    report: 'דווח על הפוסט',
    reported: 'דיווחת. תודה, נבדוק.',
    muteAuthor: 'הסתר את הפוסטים של המשתמש הזה',
    del: 'מחק',
    cancel: 'ביטול',
    reasons: ['פוגעני', 'ספאם או פרסום', 'מידע אישי', 'אחר'],
    whyReport: 'למה לדווח?',
    hiddenBadge: 'מוסתר עד בדיקה',
    restore: 'החזר',
    rulesTitle: 'כללי הקהילה',
    rules: [
      'כותבים בכבוד. בלי קללות, עלבונות או הסתה.',
      'בלי פרסומות, קישורים או מכירות.',
      'לא משתפים מספרי טלפון, מיילים או כתובות, לא שלכם ולא של אחרים.',
      'כל מה שכותבים כאן גלוי לכל משתתפי האתגר, עם השם הפרטי והאות הראשונה של שם המשפחה.',
      'פוסט שמקבל כמה דיווחים מוסתר עד שנבדוק אותו. מי שמפר את הכללים שוב ושוב יחסם.'
    ],
    agree: 'אני מסכים/ה לכללים',
    disclaimer: 'הפוסטים הרשמיים הם מידע כללי ולא ייעוץ רפואי.',
    queue: n => `${n} ממתינים לבדיקה שלך`,
    queueTitle: 'תור אישור',
    pendingOfficial: 'פוסטים רשמיים לאישור',
    scheduled: 'מתוזמנים',
    hiddenPosts: 'פוסטים מוסתרים אחרי דיווחים',
    approve: 'אשר',
    reject: 'דלג',
    approveAll: n => `אשר את כל ה-${n}`,
    slotNote: 'כל פוסט שמאושר מקבל את המקום הפנוי הבא: יום ב׳ או ה׳ ב-10:00.',
    nothing: 'אין כלום לבדוק כרגע.',
    back: 'חזרה',
    now: 'עכשיו',
    failed: 'משהו השתבש. נסו שוב.',
    close: 'סגור'
  },
  en: {
    participants: n => `${n} participants`,
    days: n => `${n}-day challenge`,
    weekPct: p => `${p}% hit the goal this week`,
    weekSub: 'Average of all participants, last 7 days',
    today: (d, e) => `Today: ${d} of ${e} already marked ✓`,
    noOne: 'No participants yet. Be the first!',
    myDay: (n, d) => d ? `Me: day ${Math.min(n, d)} of ${d}` : `Me: day ${n}`,
    streak: n => `🔥 ${n} streak`,
    doneToday: '✓ Done today',
    didToday: '✓ Done for today',
    join: 'Join the challenge',
    signIn: 'Sign in to join and share',
    all: 'All', official: 'From CalendAI', experiences: 'Experiences',
    officialBadge: 'Official',
    placeholder: 'How is it going today?',
    send: 'Share',
    joinToPost: 'Join the challenge to share',
    comments: 'comments',
    commentPh: 'Write a comment...',
    empty: 'No posts yet. Tell everyone how it is going!',
    more: 'More posts',
    report: 'Report post',
    reported: 'Reported. Thanks, we will check.',
    muteAuthor: 'Hide posts from this person',
    del: 'Delete',
    cancel: 'Cancel',
    reasons: ['Offensive', 'Spam or ads', 'Personal details', 'Other'],
    whyReport: 'Why report?',
    hiddenBadge: 'Hidden until reviewed',
    restore: 'Restore',
    rulesTitle: 'Community rules',
    rules: [
      'Be respectful. No swearing, insults or hate.',
      'No ads, links or selling.',
      'Do not share phone numbers, emails or addresses, yours or anyone else\'s.',
      'Everything here is visible to all participants, with your first name and last initial.',
      'A post with several reports is hidden until we check it. Repeat offenders are blocked.'
    ],
    agree: 'I agree to the rules',
    disclaimer: 'Official posts are general information, not medical advice.',
    queue: n => `${n} waiting for your review`,
    queueTitle: 'Review queue',
    pendingOfficial: 'Official posts to approve',
    scheduled: 'Scheduled',
    hiddenPosts: 'Posts hidden after reports',
    approve: 'Approve',
    reject: 'Skip',
    approveAll: n => `Approve all ${n}`,
    slotNote: 'Each approved post takes the next free slot: Monday or Thursday at 10:00.',
    nothing: 'Nothing to review right now.',
    back: 'Back',
    now: 'now',
    failed: 'Something went wrong. Try again.',
    close: 'Close'
  }
};

function timeAgo(iso, lang) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const min = Math.floor((Date.now() - t) / 60000);
  if (min < 1) return STR[lang].now;
  if (min < 60) return lang === 'he' ? `לפני ${min} דק׳` : `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return lang === 'he' ? `לפני ${h} שע׳` : `${h}h ago`;
  return new Date(t).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-US', { weekday: 'short', day: 'numeric', month: 'numeric' });
}

function dayLetter(dateKey, lang) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const wd = new Date(y, m - 1, d).getDay();
  return (lang === 'he' ? ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'] : ['S', 'M', 'T', 'W', 'T', 'F', 'S'])[wd];
}

function Ring({ pct }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  return (
    <svg width="76" height="76" viewBox="0 0 76 76" className="shrink-0" aria-hidden="true">
      <circle cx="38" cy="38" r={r} fill="none" stroke="rgba(255,255,255,.3)" strokeWidth="8" />
      <circle cx="38" cy="38" r={r} fill="none" stroke="#fff" strokeWidth="8" strokeLinecap="round"
        strokeDasharray={`${(c * pct) / 100} ${c}`} transform="rotate(-90 38 38)" />
      <text x="38" y="44" textAnchor="middle" fill="#fff" fontSize="18" fontWeight="800">{pct}%</text>
    </svg>
  );
}

function errText(e, s) {
  return e?.response?.data?.error || s.failed;
}

export default function ChallengeCommunity({ goalId, lang = 'he', user, onClose, onJoinChallenge }) {
  const L = lang === 'he' ? 'he' : 'en';
  const s = STR[L];
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('all');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [rulesFor, setRulesFor] = useState(null); // pending { text, parentId } waiting for rules agreement
  const [agree, setAgree] = useState(false);
  const [menu, setMenu] = useState(null); // post for the ⋯ sheet
  const [reportFor, setReportFor] = useState(null);
  const [openComments, setOpenComments] = useState({});
  const [commentText, setCommentText] = useState({});
  const [toast, setToast] = useState('');
  const [showQueue, setShowQueue] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get(`/api/community/${goalId}`);
      setData(res.data);
      setError('');
    } catch (e) {
      setError(errText(e, s));
    }
  }, [goalId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!toast) return undefined;
    const id = setTimeout(() => setToast(''), 2500);
    return () => clearTimeout(id);
  }, [toast]);

  const updatePost = (id, fn) => setData(d => d && ({
    ...d,
    posts: d.posts.map(p => p.id === id ? fn(p) : { ...p, comments: p.comments.map(c => c.id === id ? fn(c) : c) })
  }));
  const dropPost = id => setData(d => d && ({
    ...d,
    posts: d.posts.filter(p => p.id !== id).map(p => ({ ...p, comments: p.comments.filter(c => c.id !== id) }))
  }));

  const submit = async ({ text: body, parentId = null }, acceptRules = false) => {
    if (!body.trim() || busy) return;
    if (!data?.rulesAccepted && !acceptRules) { setRulesFor({ text: body, parentId }); setAgree(false); return; }
    setBusy(true);
    try {
      const res = await api.post(`/api/community/${goalId}/posts`, { text: body, parentId, acceptRules: acceptRules || undefined });
      const post = { ...res.data.post, comments: [] };
      setData(d => {
        if (!d) return d;
        const next = { ...d, rulesAccepted: true };
        next.posts = parentId
          ? d.posts.map(p => p.id === parentId ? { ...p, comments: [...p.comments, post] } : p)
          : [post, ...d.posts];
        return next;
      });
      if (parentId) setCommentText(c => ({ ...c, [parentId]: '' }));
      else setText('');
      setRulesFor(null);
    } catch (e) {
      if (e?.response?.data?.code === 'rules') { setRulesFor({ text: body, parentId }); setAgree(false); }
      else setToast(errText(e, s));
    } finally {
      setBusy(false);
    }
  };

  const like = async post => {
    if (!data?.signedIn) { setToast(s.signIn); return; }
    updatePost(post.id, p => ({ ...p, liked: !p.liked, likes: p.likes + (p.liked ? -1 : 1) }));
    try { await api.post(`/api/community/posts/${post.id}/like`); } catch (e) { setToast(errText(e, s)); load(); }
  };

  const report = async (post, reason) => {
    setReportFor(null);
    try {
      const res = await api.post(`/api/community/posts/${post.id}/report`, { reason });
      updatePost(post.id, p => ({ ...p, reported: true }));
      if (res.data?.hidden && !data?.isOwner) dropPost(post.id);
      setToast(s.reported);
    } catch (e) { setToast(errText(e, s)); }
  };

  const mute = async post => {
    setMenu(null);
    try { await api.post(`/api/community/posts/${post.id}/mute-author`); load(); } catch (e) { setToast(errText(e, s)); }
  };

  const remove = async post => {
    setMenu(null);
    try { await api.delete(`/api/community/posts/${post.id}`); dropPost(post.id); } catch (e) { setToast(errText(e, s)); }
  };

  const restore = async post => {
    try { await api.post(`/api/community/admin/posts/${post.id}/restore`); updatePost(post.id, p => ({ ...p, hidden: false })); } catch (e) { setToast(errText(e, s)); }
  };

  const markDone = async () => {
    if (!data?.me || busy) return;
    const next = data.me.doneToday ? null : 'done';
    setBusy(true);
    try {
      await saveTaskStatus(user || true, {
        date: toDateKey(new Date()), key: `goal:${goalId}`, title: data.challenge.title, startTime: '', status: next
      });
      try { notifyTasksChanged({ background: true }); } catch (e) { /* the home circles refresh on their own too */ }
      await load();
    } catch (e) { setToast(errText(e, s)); } finally { setBusy(false); }
  };

  const join = async () => {
    setBusy(true);
    try {
      const res = await api.post(`/api/goals/${goalId}/join`);
      if (onJoinChallenge) onJoinChallenge(res.data?.goal);
      await load();
    } catch (e) { setToast(errText(e, s)); } finally { setBusy(false); }
  };

  const loadMore = async () => {
    const last = data?.posts?.[data.posts.length - 1];
    if (!last) return;
    setLoadingMore(true);
    try {
      const res = await api.get(`/api/community/${goalId}`, { params: { before: last.at } });
      setData(d => d && ({ ...d, posts: [...d.posts, ...res.data.posts.filter(p => !d.posts.some(q => q.id === p.id))], hasMore: res.data.hasMore }));
    } catch (e) { setToast(errText(e, s)); } finally { setLoadingMore(false); }
  };

  const c = data?.challenge;
  const title = c ? (L === 'en' && c.titleEn ? c.titleEn : c.title) : '';
  const posts = (data?.posts || []).filter(p => tab === 'all' || (tab === 'official' ? p.official : !p.official));
  const canPost = !!data?.me || !!data?.isOwner;
  const Chevron = L === 'he' ? ChevronLeft : ChevronRight;

  const page = (
    <div style={{ zIndex: 10050 }} className="fixed inset-0 flex items-end sm:items-center justify-center" dir={L === 'he' ? 'rtl' : 'ltr'}>
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <div className="relative w-full sm:max-w-md h-[calc(100%-16px)] sm:h-[90vh] bg-[#F6F5FB] rounded-t-[28px] sm:rounded-[28px] shadow-2xl overflow-y-auto">
        {!data && !error && <div className="h-full flex items-center justify-center"><Loader2 className="w-8 h-8 animate-spin text-violet-500" /></div>}
        {error && !data && (
          <div className="p-6 text-center">
            <p className="text-rose-600 text-sm mb-4">{error}</p>
            <button onClick={onClose} className="px-4 py-2 rounded-xl bg-white text-sm">{s.close}</button>
          </div>
        )}

        {data && showQueue && data.isOwner && (
          <OwnerQueue s={s} lang={L} onBack={() => { setShowQueue(false); load(); }} />
        )}

        {data && !showQueue && (
          <>
            {/* Header: everyone's completion */}
            <div className="bg-gradient-to-br from-[#9B5CFF] to-[#4F7BFF] text-white px-5 pt-5 pb-4 rounded-b-[28px]">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-xl font-extrabold leading-tight">{c.emoji} {title}</h2>
                  <div className="text-xs text-white/85 mt-1">
                    {c.durationDays ? `${s.days(c.durationDays)} · ` : ''}{s.participants(c.participantCount)}
                  </div>
                </div>
                <button onClick={onClose} aria-label={s.close} className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center shrink-0"><X className="w-5 h-5" /></button>
              </div>
              {c.participantCount > 0 ? (
                <>
                  <div className="mt-4 flex items-center gap-3 bg-white/15 rounded-2xl p-3">
                    <Ring pct={data.stats.pct} />
                    <div className="text-[13px] leading-relaxed">
                      <div className="font-extrabold">{s.weekPct(data.stats.pct)}</div>
                      <div className="text-white/85">{s.weekSub}</div>
                      <div className="text-white/85">{s.today(data.stats.today.done, data.stats.today.eligible)}</div>
                    </div>
                  </div>
                  <div className="mt-3 flex gap-1.5 items-end h-12" dir="ltr">
                    {data.stats.days.map(d => (
                      <div key={d.date} className="flex-1 flex flex-col items-center gap-1">
                        <div className="w-full rounded-md bg-white/25 h-8 flex items-end overflow-hidden">
                          <div className="w-full bg-white rounded-md" style={{ height: `${Math.max(d.pct, 4)}%` }} title={`${d.pct}%`} />
                        </div>
                        <span className="text-[10px] text-white/80">{dayLetter(d.date, L)}</span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="mt-4 bg-white/15 rounded-2xl p-3 text-sm">{s.noOne}</div>
              )}
            </div>

            <div className="px-4 py-3 space-y-3" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 24px)' }}>
              {data.isOwner && data.pendingReview > 0 && (
                <button onClick={() => setShowQueue(true)} className="w-full flex items-center justify-between bg-amber-50 border border-amber-200 text-amber-800 rounded-2xl px-4 py-3 text-sm font-bold">
                  <span className="flex items-center gap-2"><ShieldCheck className="w-4 h-4" />{s.queue(data.pendingReview)}</span>
                  <Chevron className="w-4 h-4" />
                </button>
              )}

              {/* Me */}
              {data.me ? (
                <div className="flex items-center justify-between gap-2 bg-violet-50 rounded-2xl px-4 py-3">
                  <span className="text-sm font-semibold text-slate-700">{s.myDay(data.me.day, c.durationDays)}{data.me.streak ? ` · ${s.streak(data.me.streak)}` : ''}</span>
                  <button onClick={markDone} disabled={busy}
                    className={`h-9 px-4 rounded-full text-sm font-bold shrink-0 ${data.me.doneToday ? 'bg-emerald-100 text-emerald-700' : 'bg-violet-600 text-white'}`}>
                    {data.me.doneToday ? s.didToday : s.doneToday}
                  </button>
                </div>
              ) : data.signedIn ? (
                <button onClick={join} disabled={busy} className="w-full h-11 rounded-2xl bg-gradient-to-l from-violet-600 to-pink-500 text-white font-bold">{s.join}</button>
              ) : (
                <div className="text-center text-sm text-slate-500 bg-white rounded-2xl py-3">{s.signIn}</div>
              )}

              {/* Composer */}
              {canPost ? (
                <div className="bg-white rounded-2xl p-3">
                  <textarea value={text} onChange={e => setText(e.target.value.slice(0, MAX_LEN))} rows={2} placeholder={s.placeholder} dir="auto"
                    className="w-full resize-none text-[15px] focus:outline-none bg-transparent" />
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-slate-400">{text.length}/{MAX_LEN}</span>
                    <button onClick={() => submit({ text })} disabled={busy || !text.trim()} className="h-8 px-4 rounded-full bg-violet-600 text-white text-sm font-bold disabled:opacity-40 flex items-center gap-1">
                      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}{s.send}
                    </button>
                  </div>
                </div>
              ) : data.signedIn ? (
                <div className="text-center text-xs text-slate-400">{s.joinToPost}</div>
              ) : null}

              {/* Tabs */}
              <div className="flex gap-2">
                {[['all', s.all], ['official', s.official], ['experiences', s.experiences]].map(([k, label]) => (
                  <button key={k} onClick={() => setTab(k)} className={`h-8 px-3.5 rounded-full text-[13px] font-semibold ${tab === k ? 'bg-[#1f2340] text-white' : 'bg-white text-slate-600'}`}>{label}</button>
                ))}
              </div>

              {posts.length === 0 && <p className="text-center text-sm text-slate-500 py-6">{s.empty}</p>}

              {posts.map(p => (
                <PostCard key={p.id} p={p} s={s} lang={L}
                  onLike={() => like(p)}
                  onMenu={() => setMenu(p)}
                  onRestore={data.isOwner && p.hidden ? () => restore(p) : null}
                  commentsOpen={!!openComments[p.id]}
                  onToggleComments={() => setOpenComments(o => ({ ...o, [p.id]: !o[p.id] }))}
                >
                  {openComments[p.id] && (
                    <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                      {p.comments.map(cm => (
                        <div key={cm.id} className="flex gap-2 items-start">
                          <div className="flex-1 bg-slate-50 rounded-xl px-3 py-2 text-[13px]">
                            <span className="font-bold text-slate-800">{cm.author || '…'}</span>
                            {cm.hidden && <span className="ms-2 text-[10px] text-amber-700">{s.hiddenBadge}</span>}
                            <p dir="auto" className="text-slate-700 whitespace-pre-wrap break-words">{cm.text}</p>
                          </div>
                          {data.signedIn && <button onClick={() => setMenu(cm)} aria-label="⋯" className="p-1 text-slate-400"><MoreHorizontal className="w-4 h-4" /></button>}
                        </div>
                      ))}
                      {canPost && (
                        <div className="flex gap-2">
                          <input value={commentText[p.id] || ''} onChange={e => setCommentText(ct => ({ ...ct, [p.id]: e.target.value.slice(0, MAX_LEN) }))}
                            placeholder={s.commentPh} dir="auto"
                            onKeyDown={e => { if (e.key === 'Enter') submit({ text: commentText[p.id] || '', parentId: p.id }); }}
                            className="flex-1 h-9 rounded-full bg-slate-50 border border-slate-200 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-violet-300" />
                          <button onClick={() => submit({ text: commentText[p.id] || '', parentId: p.id })} disabled={busy || !(commentText[p.id] || '').trim()} aria-label={s.send}
                            className="w-9 h-9 rounded-full bg-violet-600 text-white flex items-center justify-center disabled:opacity-40"><Send className="w-4 h-4" /></button>
                        </div>
                      )}
                    </div>
                  )}
                </PostCard>
              ))}

              {data.hasMore && tab === 'all' && (
                <button onClick={loadMore} disabled={loadingMore} className="w-full h-10 rounded-2xl bg-white text-sm font-semibold text-slate-600">
                  {loadingMore ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : s.more}
                </button>
              )}
              {(data.posts || []).some(p => p.official) && <p className="text-center text-[11px] text-slate-400">{s.disclaimer}</p>}
            </div>
          </>
        )}

        {/* ⋯ sheet */}
        {menu && (
          <Sheet onClose={() => setMenu(null)}>
            {!menu.official && !menu.mine && !menu.reported && (
              <SheetButton icon={<Flag className="w-4 h-4" />} onClick={() => { setReportFor(menu); setMenu(null); }}>{s.report}</SheetButton>
            )}
            {!menu.official && !menu.mine && (
              <SheetButton icon={<EyeOff className="w-4 h-4" />} onClick={() => mute(menu)}>{s.muteAuthor}</SheetButton>
            )}
            {(menu.mine || data?.isOwner) && (
              <SheetButton icon={<Trash2 className="w-4 h-4" />} danger onClick={() => remove(menu)}>{s.del}</SheetButton>
            )}
            <SheetButton onClick={() => setMenu(null)}>{s.cancel}</SheetButton>
          </Sheet>
        )}
        {reportFor && (
          <Sheet onClose={() => setReportFor(null)}>
            <div className="px-4 pt-1 pb-2 text-sm font-bold text-slate-800">{s.whyReport}</div>
            {s.reasons.map(r => <SheetButton key={r} onClick={() => report(reportFor, r)}>{r}</SheetButton>)}
            <SheetButton onClick={() => setReportFor(null)}>{s.cancel}</SheetButton>
          </Sheet>
        )}

        {/* Community rules, once before the first post */}
        {rulesFor && (
          <Sheet onClose={() => setRulesFor(null)}>
            <div className="px-4 pb-3">
              <div className="flex items-center gap-2 text-base font-extrabold text-slate-900 mb-2"><ShieldCheck className="w-5 h-5 text-violet-600" />{s.rulesTitle}</div>
              <ul className="space-y-1.5 text-sm text-slate-700 list-disc ps-5">
                {s.rules.map(r => <li key={r}>{r}</li>)}
              </ul>
              <label className="mt-3 flex items-center gap-2 text-sm font-semibold text-slate-800">
                <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} className="w-4 h-4 accent-violet-600" />{s.agree}
              </label>
              <button onClick={() => submit(rulesFor, true)} disabled={!agree || busy}
                className="mt-3 w-full h-11 rounded-2xl bg-violet-600 text-white font-bold disabled:opacity-40">{s.send}</button>
            </div>
          </Sheet>
        )}

        {toast && (
          <div className="sticky bottom-4 mx-auto w-fit max-w-[90%] bg-slate-900 text-white text-sm rounded-full px-4 py-2 shadow-lg text-center">{toast}</div>
        )}
      </div>
    </div>
  );
  return toBody(page);
}

function PostCard({ p, s, lang, onLike, onMenu, onRestore, commentsOpen, onToggleComments, children }) {
  const title = lang === 'en' && p.titleEn ? p.titleEn : p.title;
  const text = lang === 'en' && p.textEn ? p.textEn : p.text;
  return (
    <div className={`rounded-2xl p-3.5 border ${p.official ? 'bg-[#F4F8FF] border-[#CFE0FF]' : p.hidden ? 'bg-amber-50/60 border-amber-200' : 'bg-white border-transparent'}`}>
      <div className="flex items-center gap-2 mb-1.5">
        <span className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold ${p.official ? 'bg-gradient-to-br from-[#9B5CFF] to-[#4F7BFF] text-white' : 'bg-slate-100 text-slate-600'}`}>
          {p.official ? '✨' : (Array.from(p.author || '?')[0] || '?')}
        </span>
        <span className="font-bold text-sm text-slate-900">{p.author || '…'}</span>
        {p.official && <span className="text-[10px] font-bold bg-[#4F7BFF] text-white rounded-md px-1.5 py-0.5">{s.officialBadge}</span>}
        {p.hidden && <span className="text-[10px] font-bold bg-amber-100 text-amber-800 rounded-md px-1.5 py-0.5">{s.hiddenBadge}{p.reports ? ` · ${p.reports}` : ''}</span>}
        <span className="ms-auto text-[11px] text-slate-400">{timeAgo(p.at, lang)}</span>
      </div>
      {title && <div dir="auto" className="font-extrabold text-[15px] text-slate-900 mb-0.5">{title}</div>}
      <p dir="auto" className="text-[14px] leading-relaxed text-slate-700 whitespace-pre-wrap break-words">{text}</p>
      <div className="flex items-center gap-4 mt-2.5 text-slate-500 text-xs">
        <button onClick={onLike} className={`flex items-center gap-1 ${p.liked ? 'text-rose-500' : ''}`}>
          <Heart className="w-4 h-4" fill={p.liked ? 'currentColor' : 'none'} />{p.likes || ''}
        </button>
        <button onClick={onToggleComments} className={`flex items-center gap-1 ${commentsOpen ? 'text-violet-600' : ''}`}>
          <MessageCircle className="w-4 h-4" />{p.comments.length || ''}
        </button>
        {onRestore && <button onClick={onRestore} className="flex items-center gap-1 text-emerald-700 font-semibold"><RotateCcw className="w-3.5 h-3.5" />{s.restore}</button>}
        <button onClick={onMenu} aria-label="⋯" className="ms-auto p-1"><MoreHorizontal className="w-4 h-4" /></button>
      </div>
      {children}
    </div>
  );
}

function Sheet({ onClose, children }) {
  return (
    <div className="fixed inset-0 flex items-end justify-center" style={{ zIndex: 10060 }}>
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <div className="relative w-full sm:max-w-md bg-white rounded-t-[24px] pt-4 pb-[max(env(safe-area-inset-bottom),16px)]">{children}</div>
    </div>
  );
}

function SheetButton({ icon, danger, onClick, children }) {
  return (
    <button onClick={onClick} className={`w-full flex items-center gap-3 px-5 py-3.5 text-[15px] text-start border-b border-slate-50 ${danger ? 'text-rose-600' : 'text-slate-800'}`}>
      {icon}{children}
    </button>
  );
}

/** Owner only: approve official posts, see what is scheduled, review hidden posts. */
function OwnerQueue({ s, lang, onBack }) {
  const [q, setQ] = useState(null);
  const [edits, setEdits] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try { const res = await api.get('/api/community/admin/queue'); setQ(res.data); } catch (e) { setErr(errText(e, s)); }
  }, [s]);
  useEffect(() => { load(); }, [load]);

  const act = async fn => {
    setBusy(true); setErr('');
    try { await fn(); await load(); } catch (e) { setErr(errText(e, s)); } finally { setBusy(false); }
  };
  const fmt = iso => new Date(iso).toLocaleString(lang === 'he' ? 'he-IL' : 'en-US', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
  const Back = lang === 'he' ? ChevronRight : ChevronLeft;

  return (
    <div className="p-4 space-y-4" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 24px)' }}>
      <div className="flex items-center gap-2">
        <button onClick={onBack} aria-label={s.back} className="w-9 h-9 rounded-full bg-white flex items-center justify-center"><Back className="w-5 h-5" /></button>
        <h2 className="text-lg font-extrabold text-slate-900">{s.queueTitle}</h2>
      </div>
      {err && <p className="text-xs text-rose-600">{err}</p>}
      {!q ? <Loader2 className="w-6 h-6 animate-spin mx-auto text-violet-500" /> : (
        <>
          {q.pending.length + q.hidden.length === 0 && <p className="text-sm text-slate-500">{s.nothing}</p>}
          {q.pending.length > 0 && (
            <section>
              <div className="flex items-center justify-between mb-1">
                <h3 className="text-sm font-bold text-slate-800">{s.pendingOfficial} ({q.pending.length})</h3>
                <button disabled={busy} onClick={() => act(() => api.post('/api/community/admin/official/approve-all', {}))}
                  className="h-8 px-3 rounded-full bg-emerald-600 text-white text-xs font-bold">{s.approveAll(q.pending.length)}</button>
              </div>
              <p className="text-[11px] text-slate-500 mb-2">{s.slotNote}</p>
              <div className="space-y-2">
                {q.pending.map(p => (
                  <div key={p.id} className="bg-white rounded-2xl p-3">
                    <div className="text-[11px] text-slate-400 mb-1">{p.emoji} {p.challenge} · #{p.order}</div>
                    <input value={edits[p.id]?.title ?? p.title} onChange={e => setEdits(x => ({ ...x, [p.id]: { ...x[p.id], title: e.target.value } }))}
                      className="w-full font-bold text-sm mb-1 focus:outline-none" dir="auto" />
                    <textarea value={edits[p.id]?.text ?? p.text} onChange={e => setEdits(x => ({ ...x, [p.id]: { ...x[p.id], text: e.target.value } }))}
                      rows={4} className="w-full text-[13px] text-slate-700 resize-y bg-slate-50 rounded-xl p-2 focus:outline-none" dir="auto" />
                    <div className="flex gap-2 mt-2">
                      <button disabled={busy} onClick={() => act(() => api.post(`/api/community/admin/official/${p.id}/approve`, edits[p.id] || {}))}
                        className="h-8 px-4 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center gap-1"><Check className="w-3.5 h-3.5" />{s.approve}</button>
                      <button disabled={busy} onClick={() => act(() => api.post(`/api/community/admin/official/${p.id}/reject`))}
                        className="h-8 px-4 rounded-full bg-slate-100 text-slate-600 text-xs font-bold">{s.reject}</button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
          {q.scheduled.length > 0 && (
            <section>
              <h3 className="text-sm font-bold text-slate-800 mb-2">{s.scheduled} ({q.scheduled.length})</h3>
              <div className="bg-white rounded-2xl divide-y divide-slate-100">
                {q.scheduled.map(p => (
                  <div key={p.id} className="px-3 py-2 text-[13px] flex items-center gap-2">
                    <span>{p.emoji}</span><span className="flex-1 truncate">{p.title}</span>
                    <span className="text-[11px] text-slate-400 shrink-0">{fmt(p.publishAt)}</span>
                  </div>
                ))}
              </div>
            </section>
          )}
          {q.hidden.length > 0 && (
            <section>
              <h3 className="text-sm font-bold text-slate-800 mb-2">{s.hiddenPosts} ({q.hidden.length})</h3>
              <div className="space-y-2">
                {q.hidden.map(p => (
                  <div key={p.id} className="bg-white rounded-2xl p-3 text-[13px]">
                    <div className="text-[11px] text-slate-400 mb-1">{p.emoji} {p.challenge} · {p.author}{p.reports.length ? ` · ${p.reports.join(', ')}` : ''}</div>
                    <p dir="auto" className="text-slate-700 whitespace-pre-wrap">{p.text}</p>
                    <div className="flex gap-2 mt-2">
                      <button disabled={busy} onClick={() => act(() => api.post(`/api/community/admin/posts/${p.id}/restore`))}
                        className="h-8 px-4 rounded-full bg-emerald-600 text-white text-xs font-bold">{s.restore}</button>
                      <button disabled={busy} onClick={() => act(() => api.delete(`/api/community/posts/${p.id}`))}
                        className="h-8 px-4 rounded-full bg-rose-50 text-rose-600 text-xs font-bold">{s.del}</button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
