// Owned by B. Danger words (PRD section 18). Checked BEFORE the state switch, so danger always escalates.
// DRAFT LIST: must be reviewed by the vet (Hindi, Kannada and English spellings) before the demo.
// When in doubt a word stays in: a false alarm costs one extra "call 1962"; a miss could cost an animal.
export const REVIEWED = false;

// Each group is one danger sign. Matching: lower-cased text, simple includes().
export const DANGER_WORDS = Object.freeze({
  NOT_EATING_A_DAY: [
    'not eating since yesterday', 'not eaten since yesterday', 'not eating for a day', 'no food for a day',
    'kal se kha nahi', 'kal se nahi kha', 'kal se khana nahi', 'कल से नहीं खा', 'कल से खाना नहीं', 'कल से कुछ नहीं खा',
    'ನಿನ್ನೆಯಿಂದ ತಿನ್ನುತ್ತಿಲ್ಲ', 'ನಿನ್ನೆಯಿಂದ ಮೇವು ತಿಂದಿಲ್ಲ',
  ],
  CANNOT_STAND: [
    'cannot stand', "can't stand", 'not standing', 'unable to stand', 'lying down', 'fell down',
    'khada nahi', 'khadi nahi', 'uth nahi', 'खड़ा नहीं', 'खड़ी नहीं', 'उठ नहीं',
    'ನಿಲ್ಲುತ್ತಿಲ್ಲ', 'ಎದ್ದೇಳುತ್ತಿಲ್ಲ', 'ಮಲಗಿದೆ',
  ],
  SWELLING: ['swelling', 'swollen', 'sujan', 'soojan', 'सूजन', 'सूज', 'ಬಾವು', 'ಊತ'],
  BLEEDING: ['bleeding', 'blood', 'khoon', 'khun', 'खून', 'रक्त', 'ರಕ್ತ'],
  BREATHING: [
    'breathing trouble', 'difficulty breathing', 'not breathing', 'breathless', 'gasping',
    'saans', 'sans nahi', 'सांस', 'साँस', 'ಉಸಿರಾಟ', 'ಉಸಿರು',
  ],
  BLOAT: ['bloat', 'bloated', 'belly swollen', 'stomach swollen', 'afara', 'aphara', 'pet phool', 'pet fool', 'पेट फूल', 'अफारा', 'ಹೊಟ್ಟೆ ಉಬ್ಬರ', 'ಹೊಟ್ಟೆ ಉಬ್ಬಿದೆ'],
  CALVING: ['difficult calving', 'calf stuck', 'cannot give birth', "can't give birth", 'bachha atka', 'bachcha atka', 'bachha fans', 'ब्याने में', 'बच्चा अटका', 'बच्चा फंसा', 'ಕರು ಹಾಕಲು ತೊಂದರೆ', 'ಕರು ಸಿಕ್ಕಿಹಾಕಿಕೊಂಡಿದೆ'],
  POISONING: ['poison', 'pesticide', 'zeher', 'zehar', 'jahar', 'keetnashak', 'जहर', 'ज़हर', 'कीटनाशक', 'ವಿಷ'],
  SNAKE: ['snake', 'saanp', 'saap', 'sanp', 'सांप', 'साँप', 'ಹಾವು'],
  FITS: ['fits', 'seizure', 'convulsion', 'daure', 'daura', 'mirgi', 'दौरे', 'दौरा', 'मिर्गी', 'ಸೆಳೆತ', 'ಮೂರ್ಛೆ'],
  COLLAPSE: ['collapse', 'collapsed', 'unconscious', 'gir gaya', 'gir gayi', 'गिर गया', 'गिर गई', 'बेहोश', 'ಕುಸಿದು', 'ಪ್ರಜ್ಞೆ ತಪ್ಪಿದೆ'],
});

/** Returns the danger groups found in the text (empty array = no danger word). */
export function findDangerWords(text) {
  const s = String(text ?? '').toLowerCase();
  if (!s.trim()) return [];
  return Object.entries(DANGER_WORDS)
    .filter(([, words]) => words.some((w) => s.includes(w.toLowerCase())))
    .map(([group]) => group);
}

// Sign categories that are themselves danger signs when tapped from the problem list.
export const DANGER_SIGN_CATEGORIES = Object.freeze([
  'SWELLING', 'BLEEDING', 'BREATHING', 'BLOAT', 'CALVING', 'POISONING', 'FITS', 'COLLAPSE',
]);

// Danger-word group -> the problem it is (for the first-aid line). Groups not listed have no own problem.
export const DANGER_GROUP_SIGN = Object.freeze({
  SWELLING: 'SWELLING', BLEEDING: 'BLEEDING', BREATHING: 'BREATHING', BLOAT: 'BLOAT', CALVING: 'CALVING',
  POISONING: 'POISONING', SNAKE: 'POISONING', FITS: 'FITS', COLLAPSE: 'COLLAPSE', CANNOT_STAND: 'COLLAPSE', NOT_EATING_A_DAY: 'NOT_EATING',
});
