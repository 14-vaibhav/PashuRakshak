// Reads each product's own company page (the URL in data/products.json) and keeps, WORD FOR WORD:
//   uses     what the company says the medicine is for ("Indications"), at most 3 lines
//   species  the animals the company names ("Target Species: ...")
// Lines with a dose or an amount (mg, ml, per kg, "administer ...") are dropped: the bot never gives doses.
// Nothing is written by AI and nothing is reworded. Pages that cannot be read are listed and skipped.
//
//   node scripts/fetch-product-info.js            dry run: reads the pages, prints what it found
//   node scripts/fetch-product-info.js --write    also saves data/product-info.json
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from '../src/shared/config.js';

const MAX_USES = 3;
const MAX_LINE = 140;
// Doses, amounts and how to give it: never shown to farmers.
const DOSE = /\d\s*(mg|mcg|µg|ml|g|gm|kg|iu|%)\b|\bper\s+\d|body\s*weight|\badminist|\bdose|\bdosage|\binject|\bi\.?v\.?\b|\bs\.?c\.?\b|\bi\.?m\.?\b|\borally\b/i;

const decode = (s) => s
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#8217;|&rsquo;/g, "'").replace(/&#8211;|&ndash;/g, '-')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#039;|&#39;/g, "'");
const textLines = (htmlBlock) => decode(htmlBlock
  .replace(/<br\s*\/?>|<\/p>|<\/li>|<\/div>|<\/h\d>/gi, '\n')
  .replace(/<[^>]+>/g, ''))
  .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);

/** The lines in the block that follows a heading named like `names`, or []. */
function sectionAfter(html, names) {
  const re = new RegExp(`<(h[1-6]|strong|b|th|dt)[^>]*>\\s*(?:${names})\\s*:?\\s*</\\1>([\\s\\S]{0,4000}?)(?=<(?:h[1-6]|strong|th|dt)[^>]*>|$)`, 'i');
  const m = re.exec(html);
  return m ? textLines(m[2]) : [];
}

/** { uses: [..], species: '..' | null } from one product page. Exported for tests. */
export function extractInfo(html) {
  const clean = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '');
  const uses = sectionAfter(clean, 'Indications?|Uses?|Indicated for')
    .filter((l) => !DOSE.test(l) && l.length <= MAX_LINE && !/^target species/i.test(l))
    .slice(0, MAX_USES);
  const sp = /Target Species\s*:\s*([^<\n]{3,120})/i.exec(clean);
  const species = sp ? decode(sp[1]).replace(/\s+/g, ' ').trim() : null;
  return { uses, species: species && !DOSE.test(species) ? species : null };
}

async function main() {
  const write = process.argv.includes('--write');
  const products = JSON.parse(fs.readFileSync(path.join(config.paths.data, 'products.json'), 'utf8'));
  const list = Array.isArray(products) ? products : products.products;
  const out = {};
  const failed = [];
  for (const p of list) {
    const url = /https?:\/\/\S+/.exec(p.source ?? '')?.[0];
    if (!url) { failed.push(`${p.productId} ${p.brand}: no URL`); continue; }
    try {
      const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (PashuRakshak product info)' }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const info = extractInfo(await res.text());
      if (!info.uses.length && !info.species) throw new Error('no Indications or Target Species found');
      out[p.productId] = { brand: p.brand, ...info, url, fetchedAt: new Date().toISOString().slice(0, 10) };
      console.log(`ok   ${p.productId} ${p.brand}: ${info.uses.length} uses${info.species ? `, species: ${info.species}` : ''}`);
    } catch (err) {
      failed.push(`${p.productId} ${p.brand}: ${err.message}`);
    }
    await new Promise((r) => setTimeout(r, 700)); // polite to the company sites
  }
  console.log(`\n${Object.keys(out).length} of ${list.length} products have company info. Not found:\n  ${failed.join('\n  ')}`);
  if (write) {
    const file = path.join(config.paths.data, 'product-info.json');
    fs.writeFileSync(file, JSON.stringify({
      _about: 'Built by server/scripts/fetch-product-info.js: the company\'s own words from each product page, word for word. No doses. Not checked by a vet.',
      products: out,
    }, null, 2) + '\n');
    console.log(`Saved ${file}`);
  } else {
    console.log('Dry run: add --write to save data/product-info.json');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
