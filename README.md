# PashuRakshak

Show the medicine, hear if it's right. A voice-first WhatsApp assistant that checks the medicine given to a sick animal and follows the case until the animal recovers.

Tech4Bharat, GAVS 2026, problem statement 6.2.

## Run it locally

Needs Node.js 22 LTS, MongoDB 7+ running locally, and ffmpeg on your PATH.

```bash
cd server
cp .env.example .env      # fill in your keys
npm install               # also turns on the git hooks
npm run check             # syntax check
npm test                  # all tests
npm run dev               # API + webhook on http://localhost:3000

cd ../dashboard
npm install
npm run dev               # dashboard on http://localhost:5173
```

Set `USE_FAKE_A=true` in `server/.env` to run without WhatsApp, vision or speech keys.

## First run: data and a dashboard account

```bash
cd server
npm run import:data       # loads data/salts.json (and data/products.json) into MongoDB
npm run seed              # sample cases for the map and demo; creates a first dashboard admin
                          # and prints its password ONCE (only when no admin exists yet)
```

Sign in at http://localhost:5173. More accounts: the **Accounts** page (admins), or
`node scripts/add-user.js --username drrao --role vet --village Hosahalli`.
Roles: `admin` (everything), `vet` (one village), `department` (numbers and map, no farmer details),
`dairy` (Verify page only). Farmers never need an account: they only use WhatsApp or SMS.

## The vet review and the translations (people, not code)

Every verdict comes only from rows of `data/salts.json` that a vet has confirmed, and every safety
sentence must be translated by a native speaker and reviewed by the vet (no AI writes these).

```bash
cd server
node scripts/make-review-sheets.js       # data/review/vet-medicine-review.csv and translations.csv
# the vet / translators fill them in (Excel or Google Sheets, keep UTF-8 CSV)
node scripts/import-vet-review.js        # check only: lists changes and every problem
node scripts/import-vet-review.js --write && npm run import:data
node scripts/import-translations.js --write
```

The importers refuse incomplete rows, changed `{placeholders}` and lines that are too long.

## Farmers without a smartphone

A para-vet sends `FARMER 98765 43210` (add `CALL` for voice calls) and reports the case for them; the
farmer gets follow-ups by SMS and answers with a number. Until SMS is set up (`SMS_PROVIDER`,
`SMS_API_KEY`, `SMS_TEMPLATES` in `server/.env`; India needs DLT-registered templates), those messages
are relayed through the para-vet, who answers with `FOR 3210 2`. A dairy checks a clean-milk proof by
sending `VERIFY PR-XXXX-XXXX` from any phone, or on the Verify page.

## Layout

- `server/src/a/` - receiving, reading and speaking (WhatsApp, label reader, matching, speech, village alert)
- `server/src/b/` - safety rules, database, conversation, scheduler, dashboard API
- `server/src/shared/` - constants and config shared by both
- `dashboard/` - React dashboard
- `data/` - salts, products, sentences and villages datasets
