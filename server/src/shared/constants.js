// Shared contract constants. Owned jointly by A and B.
// Change only after both agree, in a commit of its own.

export const ANIMALS = Object.freeze(['cattle', 'buffalo', 'goat', 'sheep', 'pig', 'poultry']);

export const LANGS = Object.freeze(['hi', 'kn']);

export const MESSAGE_TYPES = Object.freeze(['text', 'image', 'audio', 'button', 'list', 'unsupported']);

export const VERDICTS = Object.freeze({
  SAFE: 'SAFE',
  BANNED: 'BANNED',
  EXPIRED: 'EXPIRED',
  WRONG_ANIMAL: 'WRONG_ANIMAL',
  NOT_IN_LIST: 'NOT_IN_LIST',
});

// Strictest first. For combination products the first match in this list wins.
export const VERDICT_PRIORITY = Object.freeze(['BANNED', 'EXPIRED', 'WRONG_ANIMAL', 'NOT_IN_LIST', 'SAFE']);

export const LABEL_REFUSALS = Object.freeze(['UNREADABLE', 'LOW_CONFIDENCE', 'NOT_MEDICINE', 'API_ERROR']);

export const MATCH_FAILURES = Object.freeze(['NO_MATCH', 'LOW_SCORE']);

// Problem categories. Never disease names.
export const SIGN_CATEGORIES = Object.freeze([
  'NOT_EATING', 'FEVER', 'LOOSE_DUNG', 'SWELLING', 'BREATHING',
  'SKIN', 'UDDER', 'LAMENESS', 'BLEEDING', 'OTHER',
  // Emergencies (always escalate): bloated belly, difficult calving, poisoning, fits, can't stand / collapsed.
  'BLOAT', 'CALVING', 'POISONING', 'FITS', 'COLLAPSE',
]);

// The problem list the farmer sees (WhatsApp allows 10 rows): "Emergency" opens EMERGENCY_SIGNS.
export const MAIN_PROBLEMS = Object.freeze(['NOT_EATING', 'FEVER', 'LOOSE_DUNG', 'SKIN', 'UDDER', 'LAMENESS', 'SWELLING', 'EMERGENCY', 'OTHER']);
export const EMERGENCY_SIGNS = Object.freeze(['BLEEDING', 'BREATHING', 'BLOAT', 'COLLAPSE', 'CALVING', 'POISONING', 'FITS']);

// Age group, asked once per animal (first symptom question).
export const AGE_GROUPS = Object.freeze(['YOUNG', 'ADULT', 'PREGNANT']);

export const CONV_STATES = Object.freeze([
  'IDLE', 'AWAITING_ANIMAL', 'AWAITING_PROBLEM', 'AWAITING_PHOTO_RETRY', 'AWAITING_CHECKIN', 'AWAITING_TRIAGE',
]);

// Triage result after the symptom questions. RED escalates (1962 + para-vet); AMBER: see a vet within a day.
export const TRIAGE_LEVELS = Object.freeze(['GREEN', 'AMBER', 'RED']);

export const CHECKIN_ANSWERS = Object.freeze({ BETTER: 'BETTER', SAME: 'SAME', WORSE: 'WORSE' });

export const CASE_STATUS = Object.freeze(['OPEN', 'CLOSED']);
export const CASE_OUTCOMES = Object.freeze(['RECOVERED', 'REFERRED', 'ESCALATED', 'DIED', 'NO_RESPONSE']);

export const ROLES = Object.freeze(['farmer', 'paravet', 'vet']);

export const ID_PATTERNS = Object.freeze({
  salt: /^SALT-\d{4}$/,
  product: /^PRD-\d{5}$/,
});

// Expiry is always passed between A and B as 'YYYY-MM' or null.
export const EXPIRY_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export const LIMITS = Object.freeze({
  buttonsMax: 3,
  buttonTitleMax: 20,
  listRowsMax: 10,
  listRowTitleMax: 24,
  bodyTextMax: 1024,
  labelConfidenceMin: 0.75,
  matchScoreMin: 0.6,
  alertCaseThreshold: 3,
  alertWindowDays: 7,
  alertRadiusKm: 5, // a cluster: every village within this distance of the reporting village
});
