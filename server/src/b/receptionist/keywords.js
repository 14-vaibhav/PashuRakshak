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

/** "1/2/3" or a word -> BETTER / SAME / WORSE, else null (ask again). */
export function checkinAnswerFromText(text) {
  const s = String(text ?? '').trim().toLowerCase();
  if (/^1\b/.test(s) || /better|theek|thik|accha|अच्छा|ठीक|बेहतर|ಚೆನ್ನಾಗಿ|ಉತ್ತಮ/.test(s)) return 'BETTER';
  if (/^3\b/.test(s) || /worse|kharab|bigad|खराब|बिगड़|ಹದಗೆಟ್ಟಿದೆ|ಕೆಟ್ಟ/.test(s)) return 'WORSE';
  if (/^2\b/.test(s) || /same|waisa|vaisa|वैसा|वही|ಹಾಗೆಯೇ|ಅದೇ/.test(s)) return 'SAME';
  return null;
}

/** Day 7: yes / no from text, else null. */
export function yesNoFromText(text) {
  const s = String(text ?? '').trim().toLowerCase();
  if (/^1\b/.test(s) || /\byes\b|haan|han\b|हाँ|हां|ಹೌದು/.test(s)) return 'YES';
  if (/^2\b/.test(s) || /\bno\b|nahi|नहीं|ಇಲ್ಲ/.test(s)) return 'NO';
  return null;
}
