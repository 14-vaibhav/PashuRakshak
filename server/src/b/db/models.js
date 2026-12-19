// Owned by B. All database models (PRD section 8). Person A's Watchtower reads Case/Farmer and writes Alert.
// Registered with mongoose.models.X || mongoose.model(...) so a second import never throws.
import mongoose from 'mongoose';
import {
  ANIMALS, LANGS, ROLES, CONV_STATES, SIGN_CATEGORIES, CASE_STATUS, CASE_OUTCOMES, VERDICTS, TRIAGE_LEVELS, AGE_GROUPS,
} from '../../shared/constants.js';

const { Schema } = mongoose;
const ref = (model) => ({ type: Schema.Types.ObjectId, ref: model });
const opts = { timestamps: true, minimize: false };

export const CHANNELS = Object.freeze(['whatsapp', 'sms', 'ivr', 'web']);
// A farmer's language. 'en' only for the website chat (B's own addition): the shared LANGS list (A's voice
// code) stays Hindi and Kannada, and website farmers never get WhatsApp voice notes.
export const FARMER_LANGS = Object.freeze([...LANGS, 'en']);
export const CHECKIN_KINDS =Object.freeze(['DOSE', 'DAY1', 'DAY3', 'DAY7', 'WAITING_END']);
// What a check-in answer can be: BETTER/SAME/WORSE (day 1, 3), YES/NO (day 7), GIVEN (dose).
export const CHECKIN_ANSWER_VALUES = Object.freeze(['BETTER', 'SAME', 'WORSE', 'YES', 'NO', 'GIVEN']);

// A map point. Optional: set only when the farmer shares their location on WhatsApp (or for sample data).
// source: 'whatsapp' (shared by the farmer) or 'sample' (made-up seed data near the village).
const pointSchema = new Schema({
  lat: { type: Number, required: true, min: -90, max: 90 },
  lng: { type: Number, required: true, min: -180, max: 180 },
  source: { type: String, enum: ['whatsapp', 'sample'], default: 'whatsapp' },
  at: Date,
}, { _id: false });
const location = { type: pointSchema, default: undefined };

const farmerSchema = new Schema({
  phone: { type: String, required: true, unique: true },
  name: String,
  language: { type: String, enum: FARMER_LANGS, default: 'hi' },
  village: String,
  role: { type: String, enum: ROLES, default: 'farmer' },
  linkedParavet: ref('Farmer'),
  consentToShare: Boolean,
  consentAt: Date,
  convState: { type: String, enum: CONV_STATES, default: 'IDLE' },
  convContext: { type: Schema.Types.Mixed, default: {} },
  lastInboundAt: Date,
  location,
  // How we reach this person. whatsapp = smartphone; sms = basic phone (text); ivr = voice call + keypad;
  // web = the website chat (replies are read from the message log; the browser speaks them).
  channel: { type: String, enum: CHANNELS, default: 'whatsapp' },
  // Set when a para-vet registered this farmer for them (assisted mode): no self-onboarding needed.
  onboardedBy: ref('Farmer'),
  // The option ids of the last question sent, so a reply "2" works on any phone (no buttons needed).
  lastOptions: { type: [String], default: undefined },
  // Website chat only: the secret the browser keeps to reach this chat (stored hashed, never shown).
  webTokenHash: { type: String, index: { unique: true, sparse: true }, select: false },
}, opts);

const animalSchema = new Schema({
  farmer: { ...ref('Farmer'), required: true },
  type: { type: String, enum: ANIMALS, required: true },
  name: String,
  tag: String,
  producesMilk: Boolean,
  producesEggs: Boolean,
  // Age group from the symptom questions (young / adult / pregnant) and when it was given:
  // reused for 30 days, then asked again (young animals grow, pregnancies end).
  ageGroup: { type: String, enum: [...AGE_GROUPS, null] },
  ageGroupAt: Date,
}, opts);

const caseSchema = new Schema({
  farmer: { ...ref('Farmer'), required: true },
  animal: { ...ref('Animal'), required: true },
  village: String,
  location, // copied from the farmer when the case opens: where the query came from
  problemText: String,
  signCategory: { type: String, enum: [...SIGN_CATEGORIES, null] },
  // Symptom questions asked after the problem (flows/triage.js): what was asked and what the farmer said.
  triage: { type: [{ _id: false, question: String, answer: String, answeredAt: Date }], default: undefined },
  triageLevel: { type: String, enum: [...TRIAGE_LEVELS, null] },
  ageGroup: { type: String, enum: [...AGE_GROUPS, null] }, // the animal's age group for this case
  // First aid sent: which library entry (data/firstaid.json) and how it was chosen (TREE / SEARCH / GENERAL).
  firstAid: { type: { _id: false, entryId: String, how: String, score: Number }, default: undefined },
  firstAidAt: Date, // when it was sent (the dashboard's timeline)
  // An emergency (escalate.js): when the farmer's message came in, when they were told to call 1962,
  // and when a para-vet was told (none if no para-vet could be reached). Real times only, for the dashboard.
  escalation: { type: { _id: false, reportedAt: Date, farmerToldAt: Date, paravetToldAt: Date }, default: undefined },
  // Things a vet should look at, e.g. NO_FIRST_AID_MATCH (nothing in the library fitted).
  flags: { type: [String], default: undefined },
  // Vet call-back (flows/callback.js): WAITING for a tap, ACCEPTED by a vet, or GAVE_UP after 2 vets.
  callback: {
    type: {
      _id: false,
      status: { type: String, enum: ['WAITING', 'ACCEPTED', 'GAVE_UP'] },
      urgent: Boolean,
      asked: [{ type: Schema.Types.ObjectId, ref: 'Farmer' }],
      askedAt: Date,
      by: { type: Schema.Types.ObjectId, ref: 'Farmer' },
      at: Date,
    },
    default: undefined,
  },
  openedAt: { type: Date, default: () => new Date() },
  status: { type: String, enum: CASE_STATUS, default: 'OPEN' },
  outcome: { type: String, enum: [...CASE_OUTCOMES, null] },
  closedAt: Date,
  consentRecordedAt: Date,
  reportedBy: ref('Farmer'), // the para-vet who reported it for a farmer without a smartphone
  isSample: { type: Boolean, default: false },
}, opts);
caseSchema.index({ village: 1, signCategory: 1, openedAt: -1 });

const treatmentSchema = new Schema({
  case: { ...ref('Case'), required: true },
  productId: String,
  saltIds: [String],
  label: Schema.Types.Mixed,
  photoPath: String,
  verdict: { type: String, enum: Object.values(VERDICTS) },
  reasons: [String],
  waitingDays: {
    milk: { type: Number, default: null },
    meat: { type: Number, default: null },
    egg: { type: Number, default: null },
  },
  givenBy: String,
  dosesTotal: Number,
  dosesGiven: { type: Number, default: 0 },
  givenAt: { type: Date, default: () => new Date() },
  // The last confirmed dose. The milk waiting period counts from here (safety/milkRelease.js).
  lastDoseAt: Date,
  withdrawalEndsAt: Date, // lastDoseAt + milk days; moves with every confirmed dose
  // Short code on the clean-milk proof (e.g. PR-7K3M-Q9TX). A dairy checks it from any phone.
  proofCode: { type: String, index: { unique: true, sparse: true } },
  cleanMilkIssuedAt: Date,
}, opts);

const checkInSchema = new Schema({
  case: { ...ref('Case'), required: true },
  treatment: ref('Treatment'), // set for DOSE and WAITING_END
  kind: { type: String, enum: CHECKIN_KINDS, required: true },
  dueAt: Date,
  sentAt: Date,
  answer: { type: String, enum: [...CHECKIN_ANSWER_VALUES, null] },
  answerText: String,
  answeredAt: Date,
  actionTaken: String,
  retries: { type: Number, default: 0 },
}, opts);
checkInSchema.index({ case: 1, kind: 1 });

const productSchema = new Schema({
  productId: { type: String, required: true, unique: true },
  brand: String,
  manufacturer: String,
  form: String,
  strength: String,
  saltIds: [String],
  source: String,
  sourceType: String,
}, opts);

const saltSchema = new Schema({
  saltId: { type: String, required: true, unique: true },
  name: String,
  aliases: [String],
  class: String,
  allowed: Schema.Types.Mixed,
  banned: { type: Boolean, default: null },
  bannedSource: String,
  withdrawal: {
    milkDays: { type: Number, default: null },
    meatDays: { type: Number, default: null },
    eggDays: { type: Number, default: null },
  },
  source: String,
  vetChecked: { type: Boolean, default: false },
}, opts);

const alertSchema = new Schema({
  village: String,
  signCategory: { type: String, enum: SIGN_CATEGORIES },
  villages: [String], // every village within LIMITS.alertRadiusKm that was told (the cluster)
  caseCount: Number,
  caseIds: [ref('Case')],
  windowStart: Date,
  windowEnd: Date,
  sentAt: Date,
  notifiedPhones: [String],
  isSample: { type: Boolean, default: false },
}, opts);
alertSchema.index({ village: 1, signCategory: 1, windowEnd: -1 });

// Every WhatsApp message in and out, for the dashboard's live chat view. Text only, no media bytes.
const messageSchema = new Schema({
  phone: { type: String, required: true }, // the farmer (or para-vet) the message was to / from
  farmer: ref('Farmer'),
  direction: { type: String, enum: ['in', 'out'], required: true },
  kind: String, // text, image, audio, button, list, unsupported (in); text, buttons, list, audio (out)
  text: String,
  options: [{ _id: false, id: String, title: String }], // buttons / list rows we sent, or the id tapped
  waMessageId: String,
  at: { type: Date, default: () => new Date() },
}, opts);
messageSchema.index({ phone: 1, at: -1 });

// People who sign in to the dashboard (not farmers: farmers only ever use WhatsApp / SMS).
//   admin       everything, demo controls, user management
//   vet         a vet / para-vet: cases, passbooks, map and alerts for THEIR village only
//   department  overview numbers, map and alerts; no farmer details, no chats
//   dairy       the Verify page and clean-milk proofs only
//   judge       view-only: everything an admin can read except accounts; no changes at all
export const DASHBOARD_ROLES = Object.freeze(['admin', 'vet', 'department', 'dairy', 'judge']);
const dashboardUserSchema = new Schema({
  username: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: String,
  role: { type: String, enum: DASHBOARD_ROLES, required: true },
  village: String, // required for role vet
  passwordHash: { type: String, required: true }, // scrypt, never the password itself
  passwordSalt: { type: String, required: true },
  active: { type: Boolean, default: true },
  lastLoginAt: Date,
  resetRequestedAt: Date, // pressed "Forgot password?": an admin gives them a new one
}, opts);

// Small key/value store (e.g. the secret that signs dashboard sessions, created on first use).
const settingSchema = new Schema({
  key: { type: String, required: true, unique: true },
  value: Schema.Types.Mixed,
}, opts);

const model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);

export const Farmer = model('Farmer', farmerSchema);
export const Animal = model('Animal', animalSchema);
export const Case = model('Case', caseSchema);
export const Treatment = model('Treatment', treatmentSchema);
export const CheckIn = model('CheckIn', checkInSchema);
export const Product = model('Product', productSchema);
export const Salt = model('Salt', saltSchema);
export const Alert = model('Alert', alertSchema);
export const Message = model('Message', messageSchema);
export const DashboardUser = model('DashboardUser', dashboardUserSchema);
export const Setting = model('Setting', settingSchema);
