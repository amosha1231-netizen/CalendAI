// ──────────────────────────────────────────────
// PushSubscription Model — a browser's Web Push endpoint, or an iPhone's APNs token, for a user
// ──────────────────────────────────────────────
const mongoose = require('mongoose');

const pushSubscriptionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  // 'web' = a browser's Web Push endpoint; 'ios' = an iPhone app's APNs device token
  // (stored as endpoint "apns:<token>" so the unique index still holds).
  platform: { type: String, enum: ['web', 'ios'], default: 'web' },
  deviceToken: { type: String },
  endpoint: { type: String, required: true, unique: true },
  keys: {
    p256dh: { type: String, required: function () { return this.platform !== 'ios'; } },
    auth: { type: String, required: function () { return this.platform !== 'ios'; } }
  },
  userAgent: { type: String, maxlength: 300 },
  lastSuccessAt: { type: Date }
}, { timestamps: true });

module.exports = mongoose.models.PushSubscription || mongoose.model('PushSubscription', pushSubscriptionSchema);
