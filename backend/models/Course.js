// ──────────────────────────────────────────────
// A lecturer's course group. Private: it never shows in the public challenge
// search. Students join with the course link (/c/<code>) or by typing the
// code. Homework lives in Assignment (one copy per course, never copied into
// each student's calendar), so edits and deletions reach everyone at once.
// ──────────────────────────────────────────────
const mongoose = require('mongoose');

const memberSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  joinedAt: { type: Date, default: Date.now }
}, { _id: false });

const courseSchema = new mongoose.Schema({
  title: { type: String, required: true, maxlength: 80 },
  emoji: { type: String, default: '📚' },
  lecturerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  code: { type: String, required: true },
  members: [memberSchema],
  archived: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
});

courseSchema.index({ code: 1 }, { unique: true });
courseSchema.index({ 'members.userId': 1 });

module.exports = mongoose.models.Course || mongoose.model('Course', courseSchema);
