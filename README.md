# PashuRakshak

**Show the medicine, hear if it's right.** A voice-first WhatsApp assistant that checks the medicine given
to a sick animal, sends sourced first aid, alerts the nearest para-vet and follows the case until the
animal recovers. Hindi, Kannada and English.

Tech4Bharat, GAVS 2026, problem statement 6.2.

## What it does

1. The farmer sends a **photo of the medicine**, or **says or types the problem**.
2. The bot asks which animal and a few symptom questions, and sorts the case **RED / AMBER / GREEN**.
3. It reads the label: **allowed / banned / expired / not for this animal**, with milk waiting days.
4. It sends **first aid** quoted word for word from FAO, ICAR-IVRI and TNAU, as text and voice.
5. RED or AMBER: "call 1962" and the **nearest para-vet is asked to call the farmer**.
6. **Dose reminders, day 1/3/7 check-ins**, and a milk record code a dairy can verify.
7. **Watchtower**: 3 similar cases within 5 km in 7 days warn nearby farmers and vets.

**Safety:** the bot never names a disease and never suggests a medicine or dose. Medicine verdicts come
only from rows a vet has confirmed; until then the answer is "show it to a vet". AI never writes advice.

## Try it live

No install needed:

- **Chat with the bot:** https://pashurakshak-rho.vercel.app/chat (the same bot as on WhatsApp)
- **Vet dashboard:** https://pashurakshak-rho.vercel.app 

In the chat, pick a language and try:

| Type or do this | What happens |
|---|---|
| `gaay ko bukhar hai` | Which animal → symptom questions → fever first aid |
| `meri gaay ka pet phool gaya hai` | Emergency: bloat first aid with its source, then "call 1962" |
| `bakri ko saanp ne kaata` | Emergency: snake-bite first aid, then "call 1962" |
| 📷 Upload a photo of a medicine label | Reads the label and gives the medicine verdict |
| `naya` | Starts over |

The 🎤 button lets you speak instead of typing.

## Run it on your own computer (about 10 minutes)

### 1. Install

You need [Node.js 22](https://nodejs.org), [MongoDB 7+](https://www.mongodb.com/try/download/community)
running locally, and [ffmpeg](https://ffmpeg.org/download.html).

```bash
cd server
cp .env.example .env
npm install
npm run import:data
npm run seed
npm run dev
```

`npm run seed` prints a dashboard admin password **once**. Copy it.

In a second terminal:

```bash
cd dashboard
npm install
npm run dev
```

### 2. Choose a mode (in `server/.env`)

| Mode | Set in `server/.env` | Photos |
|---|---|---|
| **Quick look** (no keys) | `USE_FAKE_A=true` | Any photo is read as a sample medicine |
| **Full** (real label reading) | `VISION_API_KEY` and `VISION_MODEL` (Google Gemini) | Medicine labels are really read |

Restart `npm run dev` in `server/` after changing `.env`.

### 3. Chat with the bot

Open **http://localhost:5173/chat** and try the messages in the table above.

### 4. See the vet dashboard

Open **http://localhost:5173** and sign in as `admin` with the password from `npm run seed`. Your
chat shows up under **Cases**, with the village map, case history and the para-vet escalation.

**About medicine verdicts:** the bot explains what the medicine is (contents, type, maker, what the
company says it is for) and stops banned or expired ones. No salt has been confirmed by a vet yet, so it
never says a medicine is safe and never gives a dose: it says to ask a vet. That is by design.

## Tech stack

| Part | Built with |
|---|---|
| Bot server | Node.js 22, Express, MongoDB, Agenda (reminders) |
| Dashboard and web chat | React, Vite, Tailwind CSS, Leaflet |
| Messaging | WhatsApp Cloud API |
| AI | Google Gemini (label reading, first-aid search), Sarvam AI (Hindi/Kannada voice) |
| Data | 178 salts, 131 products from company websites, 34 sourced first-aid entries |

## Folders

| Folder | What's inside |
|---|---|
| `server/` | Bot, safety rules, database, scheduler, API (`npm test` runs all tests) |
| `dashboard/` | Vet dashboard and the `/chat` web chat |
| `data/` | Medicines, first-aid library, translated messages, villages |
| `rag/` | Builds and checks the first-aid library ([`rag/README.md`](rag/README.md)) |

## Running it on WhatsApp

Fill the `WA_` keys in `server/.env` (Meta WhatsApp Cloud API), expose port 3000 with a tunnel such as
ngrok, and point the Meta webhook at it. `npm run wa:check` (in `server/`) checks the setup.
