// Owned by B. `npm run import:data`: validates data/salts.json, then upserts it into Salt,
// and data/products.json (Person A's file, if present) into Product.
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { config } from '../src/shared/config.js';
import { connectDb } from '../src/b/db/connect.js';
import { Salt, Product } from '../src/b/db/models.js';
import { validateSalts } from '../src/b/db/validateData.js';

const read = (name) => {
  const file = path.join(config.paths.data, name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
};

const salts = read('salts.json');
if (!salts) {
  console.error('data/salts.json not found');
  process.exit(1);
}
const errors = validateSalts(salts);
if (errors.length) {
  console.error(`salts.json has ${errors.length} problem(s):\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
console.log(`salts.json OK: ${salts.length} rows, ${salts.filter((s) => s.vetChecked === true).length} vet-checked`);

await connectDb(config.mongoUri);
await Salt.bulkWrite(salts.map((s) => ({ replaceOne: { filter: { saltId: s.saltId }, replacement: s, upsert: true } })));
console.log(`Upserted ${salts.length} salts`);

const products = read('products.json');
if (products) {
  await Product.bulkWrite(products.map((p) => ({ replaceOne: { filter: { productId: p.productId }, replacement: p, upsert: true } })));
  console.log(`Upserted ${products.length} products`);
} else {
  console.log('data/products.json not there yet (Person A) - skipped');
}
await mongoose.disconnect();
