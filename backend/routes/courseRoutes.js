// ──────────────────────────────────────────────
// Course Routes — a lecturer's private course group and its homework.
// Mounted at /api/courses.
//
// Lecturer: create a course, share its link (/c/<code>) or code, add, edit
// and remove homework, see how many members marked each one "submitted"
// (counts only, never names). Student: join with the link or code, see the
// homework of every course they are in (live, so changes reach them at once,
// and late joiners get the open ones), mark "submitted", report, leave.
// Pushes: new homework, a moved due date, and 18:00 the evening before
// (services/courseHomework.js dispatcher).
// ──────────────────────────────────────────────
const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Course = require('../models/Course');
const Assignment = require('../models/Assignment');
const AssignmentStatus = require('../models/AssignmentStatus');
const User = require('../models/User');
const { notifyUser } = require('../services/userNotify');
const { isOwnerAccount } = require('../services/ownerCredits');
const { publicName } = require('../services/challengeCommunity');
const hw = require('../services/courseHomework');

const JWT_SECRET = require('../config/jwtSecret');
const { ObjectId } = mongoose.Types;
const validId = id => typeof id === 'string' && ObjectId.isValid(id);
const RECENT_MS = 7 * 24 * 3600 * 1000; // past homework stays visible for a week

function getUserId(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
      if (decoded && decoded.id && ObjectId.isValid(decoded.id)) return String(decoded.id);
    } catch (err) {
      return null;
    }
  }
  if (req.isAuthenticated && req.isAuthenticated()) {
    const fullUser = req.session?.passport?.user;
    const id = fullUser?._id || fullUser?.id;
    if (id && ObjectId.isValid(id)) return String(id);
  }
  return null;
}

function requireUser(req, res) {
  const id = getUserId(req);
  if (!id) res.status(401).json({ error: 'עליך להתחבר.', code: 'login' });
  return id;
}

const isMember = (course, userId) => (course.members || []).some(m => String(m.userId) === String(userId));
const isLecturer = (course, userId) => String(course.lecturerId) === String(userId);

function courseSummary(c, extra = {}) {
  return {
    id: String(c._id), title: c.title, emoji: c.emoji || '📚',
    memberCount: (c.members || []).length, ...extra
  };
}

function lecturerAssignment(a, doneCount) {
  return {
    id: String(a._id), title: a.title, notes: a.notes || '', link: a.link || '',
    dueDate: a.dueDate, dueTime: a.dueTime || '23:59', dueAt: a.dueAt,
    hidden: !!a.hidden, doneCount: doneCount || 0
  };
}

/** Fire-and-forget pushes to every member (a failed push never fails the request). */
function notifyMembers(course, text, tag, skip = new Set()) {
  setImmediate(async () => {
    for (const m of course.members || []) {
      if (skip.has(String(m.userId))) continue;
      try { await notifyUser(m.userId, { ...text, url: '/?homework=1', tag }); } catch (e) { /* best effort */ }
    }
  });
}

async function newUniqueCode() {
  for (let i = 0; i < 6; i += 1) {
    const code = hw.makeJoinCode();
    if (!(await Course.exists({ code }))) return code;
  }
  throw new Error('no free code');
}

// GET /api/courses/homework → { items } (every course I am a member of)
router.get('/homework', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const [courses, teachingCount] = await Promise.all([
      Course.find({ 'members.userId': new ObjectId(userId), archived: false }).select('title emoji').lean(),
      Course.countDocuments({ lecturerId: new ObjectId(userId), archived: false })
    ]);
    if (!courses.length) return res.json({ items: [], courseCount: 0, teachingCount });
    const byId = new Map(courses.map(c => [String(c._id), c]));
    const now = new Date();
    const list = await Assignment.find({
      courseId: { $in: courses.map(c => c._id) }, removed: false, hidden: false,
      dueAt: { $gte: new Date(now.getTime() - RECENT_MS) }
    }).sort({ dueAt: 1 }).limit(200).lean();
    const marks = await AssignmentStatus.find({ userId: new ObjectId(userId), assignmentId: { $in: list.map(a => a._id) } })
      .select('assignmentId').lean();
    const doneIds = new Set(marks.map(m => String(m.assignmentId)));
    res.json({
      courseCount: courses.length,
      teachingCount,
      items: list.map(a => hw.toStudentItem(a, byId.get(String(a.courseId)), doneIds, now))
    });
  } catch (err) {
    console.error('Homework list error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת שיעורי הבית.' });
  }
});

// GET /api/courses/mine → { teaching, enrolled }
router.get('/mine', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const uid = new ObjectId(userId);
    const [teaching, enrolled] = await Promise.all([
      Course.find({ lecturerId: uid, archived: false }).sort({ createdAt: -1 }).lean(),
      Course.find({ 'members.userId': uid, archived: false }).populate('lecturerId', 'displayName').sort({ createdAt: -1 }).lean()
    ]);
    res.json({
      teaching: teaching.map(c => courseSummary(c, { code: c.code, role: 'lecturer' })),
      enrolled: enrolled.map(c => courseSummary(c, { lecturer: publicName(c.lecturerId?.displayName), role: 'member' }))
    });
  } catch (err) {
    console.error('My courses error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת הקורסים.' });
  }
});

// POST /api/courses { title, emoji } → a new course, I am its lecturer
router.post('/', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const input = hw.checkCourseInput(req.body);
    if (input.error) return res.status(400).json(input);
    const count = await Course.countDocuments({ lecturerId: new ObjectId(userId), archived: false });
    if (count >= hw.MAX_COURSES_PER_LECTURER) return res.status(429).json({ error: `אפשר עד ${hw.MAX_COURSES_PER_LECTURER} קורסים פעילים.`, code: 'limit' });
    const course = await Course.create({ ...input, lecturerId: new ObjectId(userId), code: await newUniqueCode(), members: [] });
    res.status(201).json({ ok: true, course: courseSummary(course.toObject(), { code: course.code, role: 'lecturer' }) });
  } catch (err) {
    console.error('Create course error:', err);
    res.status(500).json({ error: 'שגיאה ביצירת הקורס.' });
  }
});

// GET /api/courses/join/:code → what the join screen shows (works signed out too)
router.get('/join/:code', async (req, res) => {
  try {
    const code = hw.normalizeCode(req.params.code);
    if (!code) return res.status(404).json({ error: 'הקוד לא נמצא.', code: 'not_found' });
    const course = await Course.findOne({ code, archived: false }).populate('lecturerId', 'displayName').lean();
    if (!course) return res.status(404).json({ error: 'הקוד לא נמצא. בדקו אותו מול המרצה.', code: 'not_found' });
    const userId = getUserId(req);
    res.json({
      course: courseSummary(course, { lecturer: publicName(course.lecturerId?.displayName) }),
      joined: !!userId && isMember(course, userId),
      mine: !!userId && String(course.lecturerId?._id || course.lecturerId) === userId
    });
  } catch (err) {
    console.error('Course preview error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת הקורס.' });
  }
});

// POST /api/courses/join/:code → join (idempotent)
router.post('/join/:code', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const code = hw.normalizeCode(req.params.code);
    const course = code && await Course.findOne({ code, archived: false }).lean();
    if (!course) return res.status(404).json({ error: 'הקוד לא נמצא. בדקו אותו מול המרצה.', code: 'not_found' });
    if (isLecturer(course, userId)) return res.status(409).json({ error: 'זה הקורס שלך. שלחו את הקישור לסטודנטים.', code: 'own' });
    if (isMember(course, userId)) return res.json({ ok: true, already: true, course: courseSummary(course) });
    if ((course.members || []).length >= hw.MAX_MEMBERS) return res.status(409).json({ error: 'הקורס מלא.', code: 'full' });
    await Course.updateOne(
      { _id: course._id, 'members.userId': { $ne: new ObjectId(userId) } },
      { $push: { members: { userId: new ObjectId(userId), joinedAt: new Date() } } }
    );
    res.json({ ok: true, course: courseSummary({ ...course, members: [...(course.members || []), {}] }) });
  } catch (err) {
    console.error('Join course error:', err);
    res.status(500).json({ error: 'שגיאה בהצטרפות לקורס.' });
  }
});

// PUT /api/courses/assignments/:aid/done { done } → my "submitted" mark
router.put('/assignments/:aid/done', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    if (!validId(req.params.aid)) return res.status(404).json({ error: 'המטלה לא נמצאה.' });
    const a = await Assignment.findOne({ _id: req.params.aid, removed: false }).select('courseId').lean();
    const course = a && await Course.findById(a.courseId).select('members').lean();
    if (!a || !course || !isMember(course, userId)) return res.status(404).json({ error: 'המטלה לא נמצאה.' });
    const key = { userId: new ObjectId(userId), assignmentId: a._id };
    if (req.body?.done === false) await AssignmentStatus.deleteOne(key);
    else await AssignmentStatus.updateOne(key, { $setOnInsert: { ...key, courseId: a.courseId, doneAt: new Date() } }, { upsert: true });
    res.json({ ok: true, done: req.body?.done !== false });
  } catch (err) {
    console.error('Homework mark error:', err);
    res.status(500).json({ error: 'לא נשמר. נסו שוב.' });
  }
});

// POST /api/courses/assignments/:aid/report { reason }
router.post('/assignments/:aid/report', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    if (!validId(req.params.aid)) return res.status(404).json({ error: 'המטלה לא נמצאה.' });
    const a = await Assignment.findOne({ _id: req.params.aid, removed: false }).lean();
    const course = a && await Course.findById(a.courseId).select('members').lean();
    if (!a || !course || !isMember(course, userId)) return res.status(404).json({ error: 'המטלה לא נמצאה.' });
    if ((a.reports || []).some(r => String(r.userId) === userId)) return res.json({ ok: true, already: true });
    const reason = String(req.body?.reason || '').slice(0, 200);
    const hidden = (a.reports || []).length + 1 >= hw.REPORTS_TO_HIDE;
    await Assignment.updateOne({ _id: a._id }, { $push: { reports: { userId: new ObjectId(userId), reason } }, ...(hidden ? { $set: { hidden: true } } : {}) });
    res.json({ ok: true, hidden });
  } catch (err) {
    console.error('Homework report error:', err);
    res.status(500).json({ error: 'הדיווח לא נשלח. נסו שוב.' });
  }
});

/** Loads an assignment and its course, only for the course's lecturer (or the site owner). */
async function loadForLecturer(req, res) {
  const userId = requireUser(req, res);
  if (!userId) return null;
  if (!validId(req.params.aid)) { res.status(404).json({ error: 'המטלה לא נמצאה.' }); return null; }
  const a = await Assignment.findOne({ _id: req.params.aid, removed: false }).lean();
  const course = a && await Course.findById(a.courseId).lean();
  if (!a || !course) { res.status(404).json({ error: 'המטלה לא נמצאה.' }); return null; }
  if (!isLecturer(course, userId)) {
    const user = await User.findById(userId).select('email').lean();
    if (!isOwnerAccount(user)) { res.status(403).json({ error: 'רק המרצה של הקורס יכול לשנות מטלה.' }); return null; }
  }
  return { userId, a, course };
}

// PUT /api/courses/assignments/:aid → edit (a moved due date pings members again)
router.put('/assignments/:aid', async (req, res) => {
  try {
    const ctx = await loadForLecturer(req, res);
    if (!ctx) return;
    const input = hw.checkAssignmentInput({ ...ctx.a, ...req.body });
    if (input.error) return res.status(400).json(input);
    const moved = input.dueDate !== ctx.a.dueDate || input.dueTime !== ctx.a.dueTime;
    const set = { ...input, updatedAt: new Date() };
    if (moved) Object.assign(set, { remindAt: hw.reminderInstant(input.dueDate), reminderSentAt: null });
    await Assignment.updateOne({ _id: ctx.a._id }, { $set: set });
    if (moved && input.dueAt > new Date()) {
      const done = await AssignmentStatus.find({ assignmentId: ctx.a._id }).select('userId').lean();
      notifyMembers(ctx.course, hw.pushText('moved', { course: ctx.course, assignment: input }), `hw-${ctx.a._id}`, new Set(done.map(d => String(d.userId))));
    }
    res.json({ ok: true, assignment: lecturerAssignment({ ...ctx.a, ...set }) });
  } catch (err) {
    console.error('Edit homework error:', err);
    res.status(500).json({ error: 'שגיאה בשמירת המטלה.' });
  }
});

// DELETE /api/courses/assignments/:aid → gone for everyone
router.delete('/assignments/:aid', async (req, res) => {
  try {
    const ctx = await loadForLecturer(req, res);
    if (!ctx) return;
    await Assignment.updateOne({ _id: ctx.a._id }, { $set: { removed: true, updatedAt: new Date() } });
    res.json({ ok: true });
  } catch (err) {
    console.error('Remove homework error:', err);
    res.status(500).json({ error: 'שגיאה במחיקת המטלה.' });
  }
});

/** Loads a course for its lecturer. */
async function loadCourseForLecturer(req, res) {
  const userId = requireUser(req, res);
  if (!userId) return null;
  if (!validId(req.params.id)) { res.status(404).json({ error: 'הקורס לא נמצא.' }); return null; }
  const course = await Course.findOne({ _id: req.params.id, archived: false }).lean();
  if (!course) { res.status(404).json({ error: 'הקורס לא נמצא.' }); return null; }
  if (!isLecturer(course, userId)) { res.status(403).json({ error: 'רק המרצה של הקורס יכול לעשות את זה.' }); return null; }
  return { userId, course };
}

// GET /api/courses/:id → the course page (lecturer: counts; member: my marks)
router.get('/:id', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    if (!validId(req.params.id)) return res.status(404).json({ error: 'הקורס לא נמצא.' });
    const course = await Course.findOne({ _id: req.params.id, archived: false }).populate('lecturerId', 'displayName').lean();
    if (!course) return res.status(404).json({ error: 'הקורס לא נמצא.' });
    const lecturerId = String(course.lecturerId?._id || course.lecturerId);
    const lecturer = lecturerId === userId;
    if (!lecturer && !isMember(course, userId)) return res.status(404).json({ error: 'הקורס לא נמצא.' });
    const now = new Date();
    const list = await Assignment.find({ courseId: course._id, removed: false, ...(lecturer ? {} : { hidden: false }) })
      .sort({ dueAt: -1 }).limit(200).lean();
    const summary = courseSummary(course, { lecturer: publicName(course.lecturerId?.displayName), role: lecturer ? 'lecturer' : 'member' });
    if (lecturer) {
      const memberIds = new Set((course.members || []).map(m => String(m.userId)));
      const marks = await AssignmentStatus.find({ assignmentId: { $in: list.map(a => a._id) } }).select('assignmentId userId').lean();
      const counts = new Map();
      for (const m of marks) {
        if (!memberIds.has(String(m.userId))) continue; // left the course
        counts.set(String(m.assignmentId), (counts.get(String(m.assignmentId)) || 0) + 1);
      }
      return res.json({ course: { ...summary, code: course.code }, assignments: list.map(a => lecturerAssignment(a, counts.get(String(a._id)))) });
    }
    const marks = await AssignmentStatus.find({ userId: new ObjectId(userId), courseId: course._id }).select('assignmentId').lean();
    const doneIds = new Set(marks.map(m => String(m.assignmentId)));
    res.json({ course: summary, assignments: list.map(a => hw.toStudentItem(a, course, doneIds, now)) });
  } catch (err) {
    console.error('Course page error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת הקורס.' });
  }
});

// PUT /api/courses/:id { title, emoji }
router.put('/:id', async (req, res) => {
  try {
    const ctx = await loadCourseForLecturer(req, res);
    if (!ctx) return;
    const input = hw.checkCourseInput({ ...ctx.course, ...req.body });
    if (input.error) return res.status(400).json(input);
    await Course.updateOne({ _id: ctx.course._id }, { $set: input });
    res.json({ ok: true, course: courseSummary({ ...ctx.course, ...input }, { code: ctx.course.code, role: 'lecturer' }) });
  } catch (err) {
    console.error('Edit course error:', err);
    res.status(500).json({ error: 'שגיאה בשמירת הקורס.' });
  }
});

// DELETE /api/courses/:id → close the course (its homework disappears for everyone)
router.delete('/:id', async (req, res) => {
  try {
    const ctx = await loadCourseForLecturer(req, res);
    if (!ctx) return;
    await Course.updateOne({ _id: ctx.course._id }, { $set: { archived: true } });
    res.json({ ok: true });
  } catch (err) {
    console.error('Close course error:', err);
    res.status(500).json({ error: 'שגיאה בסגירת הקורס.' });
  }
});

// POST /api/courses/:id/new-code → the old link stops working (members stay)
router.post('/:id/new-code', async (req, res) => {
  try {
    const ctx = await loadCourseForLecturer(req, res);
    if (!ctx) return;
    const code = await newUniqueCode();
    await Course.updateOne({ _id: ctx.course._id }, { $set: { code } });
    res.json({ ok: true, code });
  } catch (err) {
    console.error('New course code error:', err);
    res.status(500).json({ error: 'שגיאה ביצירת קוד חדש.' });
  }
});

// POST /api/courses/:id/leave → I stop seeing its homework
router.post('/:id/leave', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    if (!validId(req.params.id)) return res.status(404).json({ error: 'הקורס לא נמצא.' });
    await Course.updateOne({ _id: req.params.id }, { $pull: { members: { userId: new ObjectId(userId) } } });
    res.json({ ok: true });
  } catch (err) {
    console.error('Leave course error:', err);
    res.status(500).json({ error: 'שגיאה ביציאה מהקורס.' });
  }
});

// POST /api/courses/:id/assignments { title, notes, link, dueDate, dueTime }
router.post('/:id/assignments', async (req, res) => {
  try {
    const ctx = await loadCourseForLecturer(req, res);
    if (!ctx) return;
    const input = hw.checkAssignmentInput(req.body);
    if (input.error) return res.status(400).json(input);
    const recent = await Assignment.countDocuments({ courseId: ctx.course._id, createdAt: { $gte: new Date(Date.now() - 24 * 3600 * 1000) } });
    if (recent >= 30) return res.status(429).json({ error: 'יותר מדי מטלות היום. נסו שוב מחר.', code: 'limit' });
    const a = await Assignment.create({
      ...input, courseId: ctx.course._id, createdBy: new ObjectId(ctx.userId),
      remindAt: hw.reminderInstant(input.dueDate)
    });
    notifyMembers(ctx.course, hw.pushText('new', { course: ctx.course, assignment: input }), `hw-${a._id}`);
    res.status(201).json({ ok: true, assignment: lecturerAssignment(a.toObject(), 0), notified: (ctx.course.members || []).length });
  } catch (err) {
    console.error('Add homework error:', err);
    res.status(500).json({ error: 'שגיאה בהוספת המטלה.' });
  }
});

module.exports = router;
