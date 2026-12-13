// Owned by B. Maps free text / voice transcripts to sign categories and check-in answers.
// DRAFT keyword lists: review with the vet and a native speaker. Unknown text maps to OTHER / null (never guessed).

const SIGN_KEYWORDS = {
  // Emergencies first: "pet phool gaya" is a bloated belly, not just swelling.
  BLOAT: ['bloat', 'afara', 'aphara', 'pet phool', 'पेट फूल', 'अफारा', 'ಹೊಟ್ಟೆ ಉಬ್ಬ'],
  CALVING: ['calving', 'bachha atka', 'ब्याने', 'बच्चा अटका', 'ಕರು ಹಾಕ'],
  POISONING: ['poison', 'zeher', 'jahar', 'जहर', 'ज़हर', 'ವಿಷ', 'snake', 'saanp', 'सांप', 'साँप', 'ಹಾವು'],
  FITS: ['fits', 'seizure', 'daure', 'mirgi', 'दौरे', 'मिर्गी', 'ಸೆಳೆತ'],
  COLLAPSE: ['collapse', 'cannot stand', "can't stand", 'gir gay', 'गिर गय', 'बेहोश', 'ಕುಸಿದ'],
  NOT_EATING: ['not eating', 'no appetite', 'kha nahi', 'khana nahi', 'खा नहीं', 'खाना नहीं', 'चारा नहीं', 'ತಿನ್ನುತ್ತಿಲ್ಲ', 'ಮೇವು'],
  FEVER: ['fever', 'hot body', 'bukhar', 'बुखार', 'ताप', 'ಜ್ವರ'],
  LOOSE_DUNG: ['loose dung', 'loose motion', 'diarrhoea', 'diarrhea', 'dast', 'patla gobar', 'दस्त', 'पतला गोबर', 'ಭೇದಿ'],
  SWELLING: ['swelling', 'swollen', 'sujan', 'सूजन', 'ಬಾವು', 'ಊತ'],
  BREATHING: ['breathing', 'cough', 'saans', 'खांसी', 'सांस', 'ಉಸಿರು', 'ಕೆಮ್ಮು'],
  SKIN: ['skin', 'wound', 'itch', 'lumps', 'twacha', 'घाव', 'खुजली', 'चमड़ी', 'ಚರ್ಮ', 'ಗಾಯ'],
  UDDER: ['udder', 'teat', 'milk', 'थन', 'दूध', 'ಕೆಚ್ಚಲು', 'ಹಾಲು'],
  LAMENESS: ['limp', 'lame', 'leg', 'langda', 'लंगड़ा', 'पैर', 'ಕುಂಟು', 'ಕಾಲು'],
  BLEEDING: ['bleeding', 'blood', 'khoon', 'खून', 'ರಕ್ತ'],
};

/** Free text -> one SIGN_CATEGORIES value. No match -> OTHER. */
export function signFromText(text) {
  const s = String(text ?? '').toLowerCase();
  for (const [sign, words] of Object.entries(SIGN_KEYWORDS)) {
    if (words.some((w) => s.includes(w.toLowerCase()))) return sign;
  }
  return 'OTHER';
}

// "not", "nahi", "नहीं", "ಇಲ್ಲ": a negation flips "better" into "not better", so it must never read as BETTER.
const NEGATION = /\bnot\b|\bno\b|n't|nahi|nahin|नहीं|नही|ಇಲ್ಲ/;
const WORSE = /worse|kharab|bigad|खराब|बिगड़|ಹದಗೆಟ್ಟಿದೆ|ಕೆಟ್ಟ/;
const BETTER = /better|theek|thik|accha|achha|अच्छा|ठीक|बेहतर|ಚೆನ್ನಾಗಿ|ಉತ್ತಮ/;
const SAME = /same|waisa|vaisa|वैसा|वही|ಹಾಗೆಯೇ|ಅದೇ/;

/**
 * "1/2/3" or a word -> BETTER / SAME / WORSE, else null (the buttons are sent again).
 * Safety order: a WORSE word always wins; a negated "better" is never BETTER (wrong reassurance is
 * the worst mistake here); a bare digit counts only when it is the whole reply.
 */
export function checkinAnswerFromText(text) {
  const s = String(text ?? '').trim().toLowerCase();
  if (s === '3' || WORSE.test(s)) return 'WORSE';
  if (s === '1') return 'BETTER';
  if (s === '2') return 'SAME';
  if (NEGATION.test(s)) return null; // "not better", "theek nahi": unclear, ask again with buttons
  if (BETTER.test(s)) return 'BETTER';
  if (SAME.test(s)) return 'SAME';
  return null;
}

/** Day 7 "fully recovered?": yes / no from text, else null. Any negation means NO (never closes by mistake). */
export function yesNoFromText(text) {
  const s = String(text ?? '').trim().toLowerCase();
  if (s === '2' || NEGATION.test(s)) return 'NO';
  if (s === '1' || /\byes\b|haan|\bhan\b|हाँ|हां|ಹೌದು/.test(s)) return 'YES';
  return null;
}

// Symptom-question answers (flows/triage.js). DRAFT word lists: review with the vet and a native speaker.
const TODAY = /\btoday\b|\baaj\b|आज|ಇಂದು|ಇವತ್ತು|abhi|अभी/;
const FEW_DAYS = /yesterday|\bkal\b|कल|ನಿನ್ನೆ|\b(2|3|two|three)\s*(day|din)|do din|teen din|दो दिन|तीन दिन|ಎರಡು|ಮೂರು/;
const LONG = /week|hafta|haft|हफ्त|हफ़्त|many days|bahut din|kai din|बहुत दिन|कई दिन|ವಾರ|ತುಂಬಾ ದಿನ|more than|zyada din/;
const LITTLE = /little|thoda|thodi|थोड़ा|थोडा|थोड़ी|\bkam\b|कम|ಸ್ವಲ್ಪ|ಕಡಿಮೆ/;
const DIFFICULT = /difficult|difficulty|hard|mushkil|मुश्किल|dikkat|दिक्कत|ಕಷ್ಟ|limping|langda|लंगड़ा/;
const YES = /\byes\b|haan|\bhan\b|हाँ|हां|ಹೌದು|eating|kha rahi|kha raha|खा रही|खा रहा|ತಿನ್ನುತ್ತಿದೆ|chal rahi|chal raha|चल रही|चल रहा/;

/**
 * Free text -> one answer of a symptom question, or null (ask again / ask A's interpretReply).
 * kind: 'SINCE' | 'LEVEL' (yes / a little / no) | 'ABILITY' (yes / with difficulty / no) | 'YESNO'.
 * Safety order: a negation always wins over "yes" (never reads "not eating" as eating).
 */
// Age group words (DRAFT: review with a native speaker).
const PREGNANT = /pregnant|ga+bh[ia]n|gyabhin|garbh|गाभिन|गर्भ|ಗಬ್ಬ|ಗರ್ಭ/;
const YOUNG = /\byoung\b|calf|\bkid\b|lamb|piglet|baby|bachh|bachch|bachd|bachiya|chhot|बच्च|बछ|बछिया|छोट|ಕರು|ಮರಿ|ಚಿಕ್ಕ/;
const ADULT = /adult|grown|\bbadi\b|\bbada\b|\bbari\b|बड़ी|बड़ा|ವಯಸ್ಕ|ದೊಡ್ಡ/;

export function triageAnswerFromText(kind, text) {
  const s = String(text ?? '').trim().toLowerCase();
  if (!s) return null;
  if (kind === 'SINCE') {
    if (LONG.test(s)) return 'LONG';
    if (FEW_DAYS.test(s)) return 'FEW_DAYS';
    if (TODAY.test(s)) return 'TODAY';
    return null;
  }
  if (kind === 'LEVEL') {
    if (LITTLE.test(s)) return 'LITTLE';
    if (NEGATION.test(s)) return 'NO';
    if (YES.test(s)) return 'YES';
    return null;
  }
  if (kind === 'ABILITY') {
    if (DIFFICULT.test(s)) return 'DIFFICULT';
    if (NEGATION.test(s)) return 'NO';
    if (YES.test(s)) return 'YES';
    return null;
  }
  if (kind === 'AGE') {
    if (PREGNANT.test(s)) return 'PREGNANT';
    if (YOUNG.test(s)) return 'YOUNG';
    if (ADULT.test(s)) return 'ADULT';
    return null;
  }
  if (kind === 'YESNO') {
    if (NEGATION.test(s)) return 'NO';
    if (YES.test(s)) return 'YES';
    return null;
  }
  return null;
}

// "No blood" typed or spoken as the answer to a question about blood. The WHOLE reply must be just that:
// anything more ("no, but blood from the nose") is still treated as danger. DRAFT: review with a native speaker.
const DENIES_BLOOD = [
  /^(no[, ]+)?(no|not any|there is no)\s+(blood|bleeding)(\s+in\s+(the\s+)?(dung|milk))?$/,
  /^(nahin?\s+)?((gobar|doodh|dudh)\s+me(in)?\s+)?(koi\s+)?(khoon|khun|blood)\s+nahin?(\s+hai|\s+aa\s+raha)?$/,
  /^(नहीं\s+)?((गोबर|दूध)\s+में\s+)?(कोई\s+)?(खून|रक्त)\s+(नहीं|नही)(\s+है|\s+आ\s+रहा)?$/,
  /^((ಸಗಣಿಯಲ್ಲಿ|ಹಾಲಿನಲ್ಲಿ)\s+)?ರಕ್ತ\s+ಇಲ್ಲ$/,
];

/** True when the whole reply says there is no blood. */
export function deniesBlood(text) {
  const s = String(text ?? '').trim().toLowerCase().replace(/[.!।]+$/, '');
  return DENIES_BLOOD.some((re) => re.test(s));
}

// Words that say a medicine was given or is in hand. DRAFT list: review with a native speaker.
// Only decides whether to ask for the medicine's photo; it never names or picks a medicine.
const MEDICINE = /medicine|medicin|\bgave\b|\bgiven\b|injection|inject|tablet|bolus|syrup|dawai|dawa\b|davai|दवा|दवाई|इंजेक्शन|गोली|\bgoli\b|\bsui\b|सुई|ಔಷಧ|ಮದ್ದು|ಇಂಜೆಕ್ಷನ್|ಮಾತ್ರೆ/;

/** True when the farmer's words mention a medicine they gave or have. */
export function mentionsMedicine(text) {
  return MEDICINE.test(String(text ?? '').toLowerCase());
}

// "Start over" words: the WHOLE message must be one of these (so "naya problem hai" is still a problem).
const RESTART = /^(naya|nayaa|नया|naya shuru|नया शुरू|restart|start again|start over|reset|ಹೊಸದು|ಮತ್ತೆ ಶುರು)$/;

// Greetings: the WHOLE message must be one of these. DRAFT list: review with a native speaker.
const GREETING = /^(hi+|hello|helo|hey|namaste|namaskar|namaskara|ram ram|jai shri krishna|नमस्ते|नमस्कार|राम राम|ನಮಸ್ಕಾರ|start)$/;

/** True when the message is only a greeting (no problem in it). */
export function isGreeting(text) {
  return GREETING.test(String(text ?? '').trim().toLowerCase().replace(/[.!।,]+$/, ''));
}

/** True when the farmer wants to start the chat over. */
export function isRestart(text) {
  return RESTART.test(String(text ?? '').trim().toLowerCase().replace(/[.!।]+$/, ''));
}
