// A student's "submitted ✓" mark on one assignment. No row = not yet.
const mongoose = require('mongoose');

const assignmentStatusSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  assignmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Assignment', required: true },
  courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
  doneAt: { type: Date, default: Date.now }
});

assignmentStatusSchema.index({ userId: 1, assignmentId: 1 }, { unique: true });
assignmentStatusSchema.index({ assignmentId: 1 });

module.exports = mongoose.models.AssignmentStatus || mongoose.model('AssignmentStatus', assignmentStatusSchema);
