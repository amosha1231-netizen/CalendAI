// Course + homework routes with the models stubbed (no database needed).
const assert = require('node:assert/strict');
const { test, beforeEach, after } = require('node:test');
const path = require('node:path');
const express = require('express');
const jwt = require('jsonwebtoken');

const chain = value => {
  const q = { select: () => q, populate: () => q, sort: () => q, limit: () => q, lean: async () => (typeof value === 'function' ? value() : value) };
  return q;
};
const state = {};
const stub = (rel, value) => { require.cache[path.join(__dirname, '..', rel)] = { exports: value, loaded: true, id: rel }; };

const LECTURER = '64b000000000000000000001';
const STUDENT = '64b000000000000000000002';
const COURSE = '64b0000000000000000000c1';
const HW = '64b0000000000000000000a1';

stub('models/User.js', { findById: () => chain({ email: 'x@y.z' }) });
stub('models/Course.js', {
  find: () => chain(() => state.courses),
  findOne: q => chain(() => (q.code && q.code !== state.course.code ? null : state.course)),
  findById: () => chain(() => state.course),
  exists: async () => null,
  countDocuments: async () => 0,
  create: async doc => { state.createdCourse = doc; return { ...doc, _id: COURSE, toObject: () => ({ ...doc, _id: COURSE }) }; },
  updateOne: async (...a) => { state.courseUpdates.push(a); return { modifiedCount: 1 }; }
});
stub('models/Assignment.js', {
  find: () => chain(() => state.assignments),
  findOne: () => chain(() => state.assignments[0] || null),
  countDocuments: async () => 0,
  create: async doc => { state.createdHw.push(doc); return { toObject: () => ({ ...doc, _id: HW }), _id: HW }; },
  updateOne: async (...a) => { state.hwUpdates.push(a); }
});
stub('models/AssignmentStatus.js', {
  find: () => chain(() => state.marks),
  updateOne: async (...a) => { state.markUpdates.push(['set', ...a]); },
  deleteOne: async (...a) => { state.markUpdates.push(['delete', ...a]); }
});
stub('services/userNotify.js', { notifyUser: async (userId, msg) => { state.pushes.push([String(userId), msg.title]); return { sent: 1 }; } });

const router = require('../routes/courseRoutes');
const JWT_SECRET = require('../config/jwtSecret');

let server;
async function call(method, url, body, as = STUDENT) {
  if (!server) {
    const app = express();
    app.use(express.json());
    app.use('/api/courses', router);
    server = app.listen(0);
  }
  const headers = { 'Content-Type': 'application/json' };
  if (as) headers.Authorization = `Bearer ${jwt.sign({ id: as }, JWT_SECRET)}`;
  const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
const tick = () => new Promise(r => setImmediate(() => setImmediate(r)));

after(() => { if (server) server.close(); });

beforeEach(() => {
  Object.assign(state, {
    course: { _id: COURSE, title: 'מבני נתונים', emoji: '🧮', code: 'ABC234', lecturerId: { _id: LECTURER, displayName: 'Moshe Cohen' }, members: [{ userId: STUDENT }], archived: false },
    courses: [], assignments: [], marks: [],
    courseUpdates: [], hwUpdates: [], markUpdates: [], createdHw: [], pushes: [], createdCourse: null
  });
});

test('signed out: the join preview works, joining asks to sign in', async () => {
  let r = await call('GET', '/api/courses/join/abc-234', null, null);
  assert.equal(r.status, 200);
  assert.equal(r.body.course.title, 'מבני נתונים');
  assert.equal(r.body.course.lecturer, 'Moshe C.');
  assert.equal(r.body.course.code, undefined, 'the code is for the lecturer only');
  r = await call('POST', '/api/courses/join/ABC234', null, null);
  assert.equal(r.status, 401);
});

test('a wrong code says so', async () => {
  const r = await call('GET', '/api/courses/join/ZZZZZZ');
  assert.equal(r.status, 404);
  assert.equal(r.body.code, 'not_found');
});

test('a new student joins once; the lecturer cannot join their own course', async () => {
  state.course.members = [];
  state.course.lecturerId = LECTURER; // not populated on this route
  let r = await call('POST', '/api/courses/join/ABC234');
  assert.equal(r.status, 200);
  assert.equal(state.courseUpdates.length, 1);
  assert.equal(String(state.courseUpdates[0][1].$push.members.userId), STUDENT);
  r = await call('POST', '/api/courses/join/ABC234', null, LECTURER);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'own');
});

test('only the lecturer adds homework, and every member gets a push', async () => {
  state.course.lecturerId = LECTURER;
  let r = await call('POST', `/api/courses/${COURSE}/assignments`, { title: 'תרגיל 3', dueDate: '2026-12-31' }, STUDENT);
  assert.equal(r.status, 403);
  const future = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  r = await call('POST', `/api/courses/${COURSE}/assignments`, { title: 'תרגיל 3', dueDate: future, link: 'moodle.example.ac.il/x' }, LECTURER);
  assert.equal(r.status, 201);
  assert.equal(state.createdHw[0].link, 'https://moodle.example.ac.il/x');
  assert.ok(state.createdHw[0].remindAt instanceof Date);
  await tick();
  assert.deepEqual(state.pushes, [[STUDENT, '🧮 מבני נתונים: שיעורי בית חדשים']]);
});

test('a student sees homework live with their own mark, and can mark it submitted', async () => {
  state.courses = [state.course];
  const dueAt = new Date(Date.now() + 86400000);
  state.assignments = [{ _id: HW, courseId: COURSE, title: 'תרגיל 3', dueDate: '2026-12-03', dueTime: '23:59', dueAt }];
  state.marks = [{ assignmentId: HW }];
  let r = await call('GET', '/api/courses/homework');
  assert.equal(r.status, 200);
  assert.equal(r.body.items.length, 1);
  assert.equal(r.body.items[0].done, true);
  assert.equal(r.body.items[0].courseTitle, 'מבני נתונים');
  r = await call('PUT', `/api/courses/assignments/${HW}/done`, { done: false });
  assert.equal(r.status, 200);
  assert.equal(state.markUpdates[0][0], 'delete');
});

test('someone outside the course cannot mark or see it', async () => {
  state.assignments = [{ _id: HW, courseId: COURSE }];
  state.course.members = [];
  const r = await call('PUT', `/api/courses/assignments/${HW}/done`, { done: true });
  assert.equal(r.status, 404);
});

test('the lecturer page shows counts of members who submitted, never names', async () => {
  state.course.members = [{ userId: STUDENT }, { userId: '64b000000000000000000003' }];
  state.assignments = [{ _id: HW, courseId: COURSE, title: 'תרגיל 3', dueDate: '2026-12-03', dueTime: '23:59', dueAt: new Date() }];
  state.marks = [{ assignmentId: HW, userId: STUDENT }, { assignmentId: HW, userId: '64b000000000000000000009' }]; // 9 left the course
  const r = await call('GET', `/api/courses/${COURSE}`, null, LECTURER);
  assert.equal(r.status, 200);
  assert.equal(r.body.course.code, 'ABC234');
  assert.equal(r.body.course.memberCount, 2);
  assert.equal(r.body.assignments[0].doneCount, 1);
  assert.ok(!JSON.stringify(r.body).includes(STUDENT));
});

test('three reports hide an assignment', async () => {
  state.assignments = [{ _id: HW, courseId: COURSE, reports: [{ userId: 'a' }, { userId: 'b' }] }];
  const r = await call('POST', `/api/courses/assignments/${HW}/report`, { reason: 'spam' });
  assert.equal(r.body.hidden, true);
  assert.equal(state.hwUpdates[0][1].$set.hidden, true);
});
