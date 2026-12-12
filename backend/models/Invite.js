const mongoose = require('mongoose');

// A known-time invite sent from CalendAI. The guest answers on our page
// (/?rsvp=<token>): coming, not coming or maybe. The host sees the answers in
// "my meetings" and gets a ping.
const responseSchema = new mongoose.Schema({
  key: { type: String, required: true },   // lower-cased name: answering again updates it
  name: { type: String, required: true, maxlength: 80 },
  response: { type: String, enum: ['yes', 'no', 'maybe'], required: true },
  at: { type: Date, default: Date.now }
}, { _id: false });

const inviteSchema = new mongoose.Schema({
  token: { type: String, required: true, unique: true, index: true },
  hostId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  hostName: { type: String, default: '' },
  title: { type: String, required: true, maxlength: 200 },
  note: { type: String, default: '', maxlength: 2000 },
  date: { type: String, required: true },       // YYYY-MM-DD in timeZone
  startTime: { type: String, required: true },  // HH:MM, 24h
  endTime: { type: String, required: true },
  timeZone: { type: String, default: 'Asia/Jerusalem' },
  meetLink: String,
  googleEventId: { type: String, index: true },
  responses: { type: [responseSchema], default: [] }
}, { timestamps: true });

module.exports = mongoose.models.Invite || mongoose.model('Invite', inviteSchema);
