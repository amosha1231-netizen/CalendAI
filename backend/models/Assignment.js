// ──────────────────────────────────────────────
// One homework assignment of a course. Students see it live (GET
// /api/courses/homework), so a changed due date or a removal shows for every
// member right away, and a student who joins later still gets the open ones.
// dueAt / remindAt are instants in Israel time (dueDate + dueTime there);
// remindAt = 18:00 the evening before, cleared once the reminder push is sent.
// ──────────────────────────────────────────────
const mongoose = require('mongoose');

const reportSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  reason: { type: String, default: '' },
  at: { type: Date, default: Date.now }
}, { _id: false });

const assignmentSchema = new mongoose.Schema({
  courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true, maxlength: 120 },
  notes: { type: String, default: '', maxlength: 1000 },
  link: { type: String, default: '' },
  dueDate: { type: String, required: true }, // 'YYYY-MM-DD' (Israel)
  dueTime: { type: String, default: '23:59' }, // 'HH:mm' (Israel)
  dueAt: { type: Date, required: true },
  remindAt: { type: Date, default: null },
  reminderSentAt: { type: Date, default: null },
  reports: [reportSchema],
  hidden: { type: Boolean, default: false }, // 3 reports hide it until the owner checks
  removed: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

assignmentSchema.index({ courseId: 1, removed: 1, dueAt: 1 });
assignmentSchema.index({ removed: 1, reminderSentAt: 1, remindAt: 1 });

module.exports = mongoose.models.Assignment || mongoose.model('Assignment', assignmentSchema);
