// ──────────────────────────────────────────────
// A post (or a comment on a post) on a challenge's community page.
// Official posts come from config/challengePosts.js: they have officialKey,
// no author, and stay 'pending' until the owner approves them; approval sets
// publishAt (the next Monday/Thursday 10:00 Israel slot). User posts are
// 'approved' with publishAt = now. Three reports hide a user post until the
// owner restores or removes it.
// ──────────────────────────────────────────────
const mongoose = require('mongoose');

const reportSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  reason: { type: String, default: '' },
  at: { type: Date, default: Date.now }
}, { _id: false });

const challengePostSchema = new mongoose.Schema({
  goalId: { type: mongoose.Schema.Types.ObjectId, ref: 'Goal', required: true },
  parentId: { type: mongoose.Schema.Types.ObjectId, ref: 'ChallengePost', default: null }, // set = a comment
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // null = official CalendAI
  official: { type: Boolean, default: false },
  officialKey: { type: String, default: undefined },
  title: { type: String, default: '' },
  titleEn: { type: String, default: '' },
  text: { type: String, required: true },
  textEn: { type: String, default: '' },
  order: { type: Number, default: 0 },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'approved' },
  publishAt: { type: Date, default: Date.now },
  likes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  reports: [reportSchema],
  hidden: { type: Boolean, default: false }, // auto-hidden after reports, waiting for review
  removed: { type: Boolean, default: false }, // deleted by its author or the owner
  createdAt: { type: Date, default: Date.now }
});

challengePostSchema.index({ goalId: 1, parentId: 1, publishAt: -1 });
challengePostSchema.index({ officialKey: 1 }, { unique: true, sparse: true });
challengePostSchema.index({ authorId: 1, createdAt: -1 });

module.exports = mongoose.models.ChallengePost || mongoose.model('ChallengePost', challengePostSchema);
