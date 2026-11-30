// Owned by B. Public barrel: the ONLY file Person A imports B's functions from
// (plus server/src/b/db/models.js for the Watchtower).
// Day-1 placeholders throw until B replaces them.
export { checkMedicine } from './safety/checkMedicine.js';
export { getSentence } from './safety/sentences.js';

const todo = (name) => async () => { throw new Error(`${name}() not implemented yet (Person B)`); };

export const findOrCreateFarmer = todo('findOrCreateFarmer');
export const createCase = todo('createCase');
export const addTreatment = todo('addTreatment');
export const getPassbook = todo('getPassbook');
export const handleIncoming = todo('handleIncoming');
