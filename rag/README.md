# First-aid library tools (Python)

These tools build and check the first-aid library the bot uses. The bot itself (Node) only reads
`data/firstaid.json` and `data/firstaid.index.json`; Python runs only when the library changes.

```bash
cd code
python3 -m venv rag/.venv
rag/.venv/bin/pip install -r rag/requirements.txt

rag/.venv/bin/python -I rag/fetch_sources.py           # download the sources in rag/sources.json -> rag/sources/
rag/.venv/bin/python -I rag/build_index.py             # check every entry and quote (free)
rag/.venv/bin/python -I rag/build_index.py --embed     # + embeddings: one Gemini call (VISION_API_KEY in server/.env)
```

`build_index.py` refuses the library if any entry:
- has fewer than 3 or more than 4 steps, or a step too long for WhatsApp;
- names a medicine or salt from `data/salts.json`, or has a dose;
- uses a method a farmer must not do alone (drench, kerosene, tourniquet, ...);
- has a quote that is not found word for word in its source (on the given PDF page).

After **any** change to an entry's title, steps or keywords, run `--embed` again: the bot turns
search off (tree and general first aid still work) while the index does not match the library,
and `npm test` fails until it does.

How the bot picks an entry (`server/src/a/firstaid/findFirstAid.js`):
1. **Tree** (free): the problem, animal, age group and triage level.
2. **Search** (only when the farmer described it in their own words): the words are embedded
   (`gemini-embedding-2`), the 3 closest entries above 0.68 similarity are offered, and Gemini
   chooses one or none. It never writes text.
3. **General**: nothing fits: the GENERAL entry; the case is flagged NO_FIRST_AID_MATCH, the farmer
   is told to see a vet and the para-vet is asked to call.

Sources not used: DAHD *Standard Veterinary Treatment Guidelines* (2024), whose file moved off
dahd.gov.in and whose archive copy is blocked by some Indian internet providers, and Vikaspedia,
whose pages need a browser. The DAHD guidelines are written for vets (drugs, doses) anyway.
