// Owned by B. Danger words (PRD section 18). Checked BEFORE the state switch, so danger always escalates.
// DRAFT LIST: must be reviewed by the vet (Hindi, Kannada and English spellings) before the demo.
// When in doubt a word stays in: a false alarm costs one extra "call 1962"; a miss could cost an animal.
export const REVIEWED = false;

// Each group is one danger sign. Matching on lower-cased text: words in Latin letters (English and
// Hinglish) match as WHOLE words or phrases ("fits" is not found in "benefits"), so each needed form is
// listed (poison, poisoned, poisoning). Hindi and Kannada script entries match anywhere in the text.
export const DANGER_WORDS = Object.freeze({
  NOT_EATING_A_DAY: [
    'not eating since yesterday', 'not eaten since yesterday', 'not eating for a day', 'no food for a day',
    'kal se kha nahi', 'kal se nahi kha', 'kal se khana nahi', 'कल से नहीं खा', 'कल से खाना नहीं', 'कल से कुछ नहीं खा',
    'ನಿನ್ನೆಯಿಂದ ತಿನ್ನುತ್ತಿಲ್ಲ', 'ನಿನ್ನೆಯಿಂದ ಮೇವು ತಿಂದಿಲ್ಲ',
    'kal se nahi khaya', 'kal se nahi khayi', 'kal se kuch nahi khaya', 'kal se kuch nahi khayi', 'din se kuch nahi khayi', 'din se nahi khayi',
    'din se kuch nahi khaya', 'din se kuchh nahi khaya', 'din se nahi khaya', 'din se khana nahi', 'din se kha nahi',
    'दिन से कुछ नहीं खाया', 'दिन से नहीं खा', 'दिन से खाना नहीं',
  ],
  CANNOT_STAND: [
    'cannot stand', "can't stand", 'not standing', 'unable to stand', 'lying down', 'fell down',
    'khada nahi', 'khadi nahi', 'uth nahi', 'uthti nahi', 'uthta nahi', 'uth nahi rahi', 'uth nahi raha',
    'खड़ा नहीं', 'खड़ी नहीं', 'उठ नहीं', 'उठती नहीं', 'उठता नहीं',
    'ನಿಲ್ಲುತ್ತಿಲ್ಲ', 'ಎದ್ದೇಳುತ್ತಿಲ್ಲ', 'ಮಲಗಿದೆ',
  ],
  SWELLING: ['swelling', 'swollen', 'sujan', 'soojan', 'सूजन', 'सूज', 'ಬಾವು', 'ಊತ'],
  BLEEDING: ['bleeding', 'bleeds', 'blood', 'bloody', 'khoon', 'khun', 'खून', 'रक्त', 'ರಕ್ತ'],
  BREATHING: [
    'breathing trouble', 'difficulty breathing', 'not breathing', 'breathless', 'gasping',
    'saans', 'sans nahi', 'सांस', 'साँस', 'ಉಸಿರಾಟ', 'ಉಸಿರು',
  ],
  BLOAT: ['bloat', 'bloated', 'bloating', 'belly swollen', 'stomach swollen', 'afara', 'aphara', 'pet phool', 'pet fool',
    'pet phoolna', 'pet phoola', 'pet phooli', 'pet phula', 'pet phuli', 'pet phul gaya', 'pet bahut phula', 'pet bahut phool', 'phula hua', 'phool gaya', 'पेट फूल', 'पेट बहुत फूल', 'फूला हुआ', 'अफारा', 'ಹೊಟ್ಟೆ ಉಬ್ಬರ', 'ಹೊಟ್ಟೆ ಉಬ್ಬಿದೆ'],
  CALVING: ['difficult calving', 'calf stuck', 'cannot give birth', "can't give birth", 'bachha atka', 'bachcha atka', 'bachha fansa', 'bachcha fansa', 'bachha phansa',
    'bachcha bahar nahi', 'bachha bahar nahi', 'baccha bahar nahi', 'ब्याने में', 'बच्चा अटका', 'बच्चा फंसा', 'बच्चा बाहर नहीं', 'ಕರು ಹಾಕಲು ತೊಂದರೆ', 'ಕರು ಸಿಕ್ಕಿಹಾಕಿಕೊಂಡಿದೆ'],
  POISONING: ['poison', 'poisoned', 'poisoning', 'poisonous', 'pesticide', 'pesticides', 'zeher', 'zehar', 'jahar', 'keetnashak',
    'urea kha', 'urea khaa', 'urea kha liya', 'ate urea', 'eaten urea', 'urea khaya', 'जहर', 'ज़हर', 'कीटनाशक', 'यूरिया खा', 'ವಿಷ', 'ಯೂರಿಯಾ ತಿಂದ'],
  SNAKE: ['snake', 'snakes', 'snakebite', 'saanp', 'saap', 'sanp', 'सांप', 'साँप', 'ಹಾವು'],
  FITS: ['fits', 'seizure', 'seizures', 'convulsion', 'convulsions', 'daure', 'daura', 'mirgi', 'दौरे', 'दौरा', 'मिर्गी', 'ಸೆಳೆತ', 'ಮೂರ್ಛೆ'],
  COLLAPSE: ['collapse', 'collapsed', 'unconscious', 'gir gaya', 'gir gayi', 'गिर गया', 'गिर गई', 'बेहोश', 'ಕುಸಿದು', 'ಪ್ರಜ್ಞೆ ತಪ್ಪಿದೆ'],
});

const LATIN = /^[a-z0-9 '-]+$/;
const escape = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Latin words: whole word / phrase (no letter or digit just before or after). Other scripts: anywhere.
const MATCHERS = Object.entries(DANGER_WORDS).map(([group, words]) => [group, words.map((w) => {
  const word = w.toLowerCase();
  if (!LATIN.test(word)) return (s) => s.includes(word);
  const re = new RegExp(`(?<![a-z0-9])${escape(word).replace(/ /g, '\\s+')}(?![a-z0-9])`);
  return (s) => re.test(s);
})]);

/** Returns the danger groups found in the text (empty array = no danger word). */
export function findDangerWords(text) {
  const s = String(text ?? '').toLowerCase();
  if (!s.trim()) return [];
  return MATCHERS.filter(([, tests]) => tests.some((t) => t(s))).map(([group]) => group);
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
