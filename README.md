# PashuRakshak

Show the medicine, hear if it's right. A voice-first WhatsApp assistant that checks the medicine given to a sick animal and follows the case until the animal recovers.

Tech4Bharat, GAVS 2026, problem statement 6.2.

## How it works

A farmer sends a **photo of the medicine** given to a sick animal, or just **says or types the problem**
(Hindi, Kannada or English; voice notes work). Then the bot:

1. Asks **which animal**, and **what is wrong** (a list; "🚨 Emergency" opens the emergency signs).
2. Asks a few **symptom questions**: the animal's age group (once per animal), since when, eating,
   standing, plus one more for some problems. The vet's rules sort the answers into GREEN / AMBER / RED.
3. Gives the **medicine verdict**: allowed / banned / expired / not for this animal / not in our list,
   with the milk waiting days.
4. Sends **first aid** from a sourced library, word for word, with its source, ending with
   "This is first aid only. Contact a vet." (text + voice note).
5. **RED**: first aid, the verdict, then "call 1962 now". **AMBER**: "see a vet within a day".
   In both cases the para-vet gets the case summary and is asked **"📞 Can you call this farmer?"**.
   No answer in 15 minutes: the next vet within 5 km is asked; after 2 the case is flagged and the
   farmer is told to call 1962.
6. Logs the case, sends **dose reminders** and **day 1 / 3 / 7 check-ins**, and a **waiting-period record
   code** when the waiting period ends.
7. **Watchtower**: 3 cases of the same problem within 5 km in 7 days warn nearby farmers and vets.

## Safety by design

- The bot never names a disease and never suggests a medicine or a dose.
- Verdicts come only from rows of `data/salts.json` that a vet has confirmed. Anything else is
  "not in our vet-checked list: show it to a vet".
- Danger words and danger answers always escalate first, whatever the chat is doing.
- First aid is never written by AI: it is a library entry, shown word for word, from a trusted
  source. AI only *chooses* among entries, and an unclear choice falls back to general first aid,
  a "see a vet" message and a flag for the para-vet. No live web search reaches farmers.
- Case details reach a para-vet only with the farmer's recorded consent.

## Try it: demo medicines

Buy one of these in any veterinary medical shop and send a photo of its label (or type the name when
the bot asks for it). Each row matches the company's own product page.

| Medicine (brand) | Company | Salt | Form |
|---|---|---|---|
| ALBENTAS 600 | Intas Animal Health | Albendazole | bolus |
| ANALGON | Vetoquinol | Albendazole | bolus |
| FENTAS | Intas Animal Health | Fenbendazole | bolus |
| PANACUR VET | MSD Animal Health | Fenbendazole | suspension or powder |
| INTAOXY 500 | Intas Animal Health | Oxytetracycline | bolus |
| MELONEX | Intas Animal Health | Meloxicam | injection |
| NEOMEC 1% | Intas Animal Health | Ivermectin | injection |
| TOLFINE 8% | Vetoquinol | Tolfenamic acid | injection |
| BLOATOSIL | Vetoquinol | Simethicone | liquid |
| BUTOX VET | MSD Animal Health | Deltamethrin | spray |

**What you will see:** until the vet confirms a salt's row in `data/salts.json`, every verdict is
"⚠️ … is not in our vet-checked list yet. Show it to a vet before giving more.". That is the safe answer by design. Once the
vet confirms the row (allowed animals, milk waiting days), the same photo gives "✅ allowed for this
animal, don't sell its milk for N days" and a waiting-period record at the end.
Not for the demo: ALBENTAS 2500 and SULFTRIM 240 (their company pages contradict themselves).

**First aid and danger: try typing these** (no photo needed):

| Type | What happens |
|---|---|
| `meri gaay ka pet phool gaya hai` | Emergency: bloat first aid (with source), then "call 1962" |
| `bakri ko saanp ne kaata` | Emergency: snake-bite first aid, then "call 1962" |
| `gaay ko bukhar hai` | Which animal, then the symptom questions, then fever first aid |
| `seeng toot gaya khoon aa raha` | Bleeding: broken-horn first aid, then "call 1962" |
| `naya` | Starts over at any point |

## First-aid library (RAG)

`data/firstaid.json` holds 34 first-aid entries (3-4 steps each), every one taken from a trusted
source with a quote that is checked **word for word** against the source text:

- [FAO, *A manual for the primary animal health care worker*](https://www.fao.org/4/t0690e/t0690e00.htm)
  (ruminants, pigs, poultry, treating sick animals)
- [FAO, *Small-Scale Dairy Farming Manual*, Vol. 5](https://www.fao.org/docrep/pdf/011/t1265e/t1285e.pdf)
  (farmer's first aid, downer cow, poisoning, wounds)
- [ICAR-IVRI, *First Aid and Management of Bloat and Ruminal Acidosis*](https://ivri.nic.in/Extension/Download/Literature_2025_1.pdf)
- [TNAU Agritech, cattle and buffalo problems](https://agritech.tnau.ac.in/expert_system/cattlebuffalo/general%20problems_disease.html)
  and [cattle diseases](https://agritech.tnau.ac.in/animal_husbandry/animhus_cattle%20_diseases.html)

Steps that need a trained person (drenches, kerosene, tourniquets, cutting, piercing) and herbal
remedies were left out. A vet must still review every entry (`reviewed: false`). How to rebuild the
index: see `rag/README.md`.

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

Check the WhatsApp connection (settings, token, phone number ID, webhook subscription), from `server/`:
`npm run wa:check`, `npm run wa:check -- --subscribe`, or `npm run wa:check -- --send 91XXXXXXXXXX`
(sends Meta's hello_world template). Set `WA_APP_SECRET` so the webhook only accepts requests signed by
Meta; without it, webhooks are accepted only while `DEMO_MODE=true`.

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
node scripts/make-review-sheets.js       # data/review/: vet-medicine-review, vet-firstaid-review, translations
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
are relayed through the para-vet, who answers with `FOR 3210 2`. A dairy checks a waiting-period record by
sending `VERIFY PR-XXXX-XXXX` from any phone, or on the Verify page.

## Layout

- `server/src/a/` - receiving, reading and speaking (WhatsApp, label reader, matching, speech, village alert)
- `server/src/b/` - safety rules, database, conversation, scheduler, dashboard API
- `server/src/shared/` - constants and config shared by both
- `dashboard/` - React dashboard
- `data/` - salts, products, sentences, villages and the first-aid library (`firstaid.json` + its search index)
- `rag/` - Python tools that download the first-aid sources, check every quote and build the search index
