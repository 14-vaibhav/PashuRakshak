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

## Layout

- `server/src/a/` - receiving, reading and speaking (WhatsApp, label reader, matching, speech, village alert)
- `server/src/b/` - safety rules, database, conversation, scheduler, dashboard API
- `server/src/shared/` - constants and config shared by both
- `dashboard/` - React dashboard
- `data/` - salts, products, sentences and villages datasets
