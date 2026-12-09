const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const JWT_SECRET = require('../config/jwtSecret');
const User = require('../models/User');
const Event = require('../models/Event');
const Reminder = require('../models/Reminder');
const DailyLog = require('../models/DailyLog');
const ExpectedExpense = require('../models/ExpectedExpense');
const ActionHistory = require('../models/ActionHistory');
const PushSubscription = require('../models/PushSubscription');
const OAuthHandoff = require('../models/OAuthHandoff');
const Routine = require('../models/Routine');
const RoutineCheckin = require('../models/RoutineCheckin');
const Goal = require('../models/Goal');
const Booking = require('../models/Booking');
const MutualBooking = require('../models/MutualBooking');
const ProviderBooking = require('../models/ProviderBooking');
const { TERMS_VERSION } = require('../config/legal');

// Same auth as the other route files: JWT bearer first, then the passport session.
function getAuthenticatedUserId(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
      if (decoded && (decoded.id || decoded._id)) return decoded.id || decoded._id;
    } catch (err) {
      // fall through to the session
    }
  }
  if (req.isAuthenticated && req.isAuthenticated()) {
    const sessionUser = req.session?.passport?.user;
    const id = sessionUser?._id || sessionUser?.id;
    if (id) return id;
  }
  return null;
}

/**
 * POST /api/account/accept-terms
 * Body: { version }
 *
 * Records that the signed-in user ticked "I have read and agree to the Terms".
 * The version must be the current one, so nobody "agrees" to text they never saw.
 */
router.post('/accept-terms', async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(401).json({ error: 'Sign in required.' });
  }
  if (req.body?.version !== TERMS_VERSION) {
    return res.status(409).json({ error: 'The Terms were updated. Please read them again.', code: 'terms_version_mismatch', currentTermsVersion: TERMS_VERSION });
  }
  try {
    const acceptedAt = new Date();
    const updated = await User.findByIdAndUpdate(userId,
      { $set: { termsAcceptedAt: acceptedAt, termsVersion: TERMS_VERSION } },
      { new: true }).select('_id').lean();
    if (!updated) return res.status(404).json({ error: 'Account not found.' });
    res.json({ ok: true, termsVersion: TERMS_VERSION, termsAcceptedAt: acceptedAt });
  } catch (err) {
    console.error('Accept terms error:', err);
    res.status(500).json({ error: 'Could not save. Please try again.' });
  }
});

/**
 * DELETE /api/account
 * Body: { confirm: 'DELETE' }
 *
 * Deletes the signed-in user's account and personal data, from inside the app.
 * Required by App Store guideline 5.1.1(v) and Google Play's account deletion
 * policy: an app that lets people create an account must let them delete it
 * in the app, not only by email.
 *
 * Kept: ProcessedPaymentEvent (payment records, needed for accounting and
 * refunds; they hold an id and an order number, no profile data).
 */
router.delete('/', async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(401).json({ error: 'Sign in required.' });
  }
  if (req.body?.confirm !== 'DELETE') {
    return res.status(400).json({ error: 'Missing confirmation.' });
  }

  const id = new mongoose.Types.ObjectId(String(userId));
  try {
    const user = await User.findById(id).select('_id googleRefreshToken googleAccessToken').lean();
    if (!user) return res.status(404).json({ error: 'Account not found.' });

    // Best effort: revoke CalendAI's access to their Google Calendar. Never blocks the deletion.
    const googleToken = user.googleRefreshToken || user.googleAccessToken;
    if (googleToken) {
      try {
        await fetch('https://oauth2.googleapis.com/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: googleToken }).toString(),
          signal: AbortSignal.timeout(5000)
        });
      } catch (e) {
        console.warn('Google token revoke failed (account still deleted):', e.message);
      }
    }

    await Promise.all([
      Event.deleteMany({ userId: id }),
      Reminder.deleteMany({ userId: id }),
      DailyLog.deleteMany({ userId: id }),
      ExpectedExpense.deleteMany({ userId: id }),
      ActionHistory.deleteMany({ userId: id }),
      PushSubscription.deleteMany({ userId: id }),
      OAuthHandoff.deleteMany({ userId: id }),
      RoutineCheckin.deleteMany({ userId: id }),
      // Routines and goals this user created go away; in others', remove them as a participant.
      Routine.deleteMany({ ownerId: id }),
      Goal.deleteMany({ creatorId: id }),
      // Their booking pages and the bookings made on them.
      Booking.deleteMany({ hostId: id }),
      ProviderBooking.deleteMany({ providerId: id }),
      MutualBooking.deleteMany({ $or: [{ hostId: id }, { inviteeId: id }] })
    ]);

    // Second pass, after the owned documents are gone, so counts stay right.
    const left = await Routine.updateMany(
      { 'participants.userId': id },
      { $pull: { participants: { userId: id } }, $inc: { participantCount: -1 } }
    );
    if (left.modifiedCount) {
      await Routine.updateMany({ participantCount: { $lt: 0 } }, { $set: { participantCount: 0 } });
    }
    await Goal.updateMany(
      { $or: [{ 'participants.userId': id }, { 'messages.userId': id }] },
      { $pull: { participants: { userId: id }, messages: { userId: id } } }
    );
    // Bookings they made with other providers stay with the provider, without the link to this account.
    await ProviderBooking.updateMany({ bookedByUserId: id }, { $unset: { bookedByUserId: 1 } });

    await User.deleteOne({ _id: id });

    if (req.logout) {
      try { req.logout(() => {}); } catch (e) {}
    }
    if (req.session && req.session.destroy) {
      try { req.session.destroy(() => {}); } catch (e) {}
    }

    console.log(`🗑️ Account deleted: ${id}`);
    return res.json({ success: true });
  } catch (err) {
    console.error('Account deletion failed:', err.message);
    return res.status(500).json({ error: 'Could not delete the account. Please try again.' });
  }
});

module.exports = router;
