// Owned by B. Maps free text / voice transcripts to sign categories and check-in answers.
// DRAFT keyword lists: review with the vet and a native speaker. Unknown text maps to OTHER / null (never guessed).

const SIGN_KEYWORDS = {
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
