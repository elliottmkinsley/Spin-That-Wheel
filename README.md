# Spin That Wheel 🎡

[Play a round](https://elliottmkinsley.github.io/Spin-That-Wheel/) · [How I built the question bank and wheel](https://github.com/elliottmkinsley/elliottmkinsley/tree/main/projects/trivia)

A pass-the-phone party trivia game. Spin a wheel of random categories, hand the phone to a friend, and answer rapid-fire trivia before the timer runs out.

## How to play

1. **Setup** — pick the number of players (2-8), enter names in turn order, choose rounds per player (1-5), the trivia timer (1 / 1.5 / 2 minutes), and difficulty (easy / medium / hard).
2. **Spin** — the wheel has one category slice per turn (players × rounds). The current player spins to get their category, and the slice is removed from the wheel.
3. **Trivia**. Pass the phone to the reader. They read each question aloud and tap **Right** (+1 point), **Wrong**, or **Skip**. Use **Undo** during the round to correct the last answer. Open the recap after the timer ends to review the questions.
4. **Repeat** — the wheel shrinks each turn until it's empty, then the final scoreboard crowns the winner.

## Questions

- **Local bank**. The 75 categories contain 77,199 entries tagged by difficulty in `src/data/questions.json`. The browser loads the bank separately from the main interface. After it loads, the game can draw questions without calling a trivia service.
- **Written to be read out loud**: every question is a real question (median 12 words, 20 max), so the reader never has to untangle a sentence mid-turn. See "Read-aloud pass" below.
- **No repeats**: every question served is remembered in `localStorage`, so you won't see repeats within a match or across game nights. A category recycles only once it's fully exhausted.
- **Sources**: hand-written questions, generated fact-table questions (`scripts/generate-questions.ts`), plus bulk imports from [Open Trivia DB](https://opentdb.com), [The Trivia API](https://the-trivia-api.com), [OpenTriviaQA](https://github.com/uberspot/OpenTriviaQA), and the [Jeopardy clue dataset](https://github.com/jwolle1/jeopardy_clue_dataset) (~538k real clues keyword-routed into our categories, with unmatched ones landing in General Knowledge), all passed through the dedup pipeline below.

## Adding more questions

There is an automated ingestion pipeline that checks new questions against the entire existing bank before adding them:

1. Drop one or more JSON files into `scripts/candidates/`, mapping category ids to questions:

   ```json
   {
     "movies": [
       { "q": "Who directed 'Jurassic Park'?", "a": "Steven Spielberg", "d": "medium" }
     ]
   }
   ```

2. Run the merge:

   ```bash
   npm run questions:add
   ```

To re-download fresh questions from the public sources (they grow over time):

```bash
npx tsx scripts/fetch-opentdb.ts       # ~10 min, rate-limited by the API
npx tsx scripts/fetch-triviaapi.ts     # a few minutes
npx tsx scripts/fetch-opentriviaqa.ts  # seconds; respects per-category caps
npm run questions:add                  # dedup + merge the downloads
```

For the Jeopardy dataset, first download and extract [the release zip](https://github.com/jwolle1/jeopardy_clue_dataset/releases) into `scripts/jeopardy/`, then run `npx tsx scripts/fetch-jeopardy.ts` (edit its `GAP_TARGETS` caps to control which categories it fills).

Each candidate is rejected if it matches an existing question exactly, has near-identical wording, or asks about the same fact (same answer with similar phrasing). Accepted questions are appended to `src/data/questions.json` and the candidate files are deleted. The script prints a per-category report of what was accepted and why anything was rejected.

Question identity in the game is a content hash of the question text, so adding, removing, or reordering questions never breaks the "no repeats" tracking.

## Read-aloud pass

Bulk sources (especially Jeopardy) are written as statement clues — "...at the southern end of this mountain range" — which are accurate but awkward to say out loud. Two scripts turn the raw bank into questions a human can just read:

```bash
npm run questions:simplify   # rewrite + prune (run once after a bulk import)
npm run questions:polish     # grammar clean-up; safe to re-run any time
```

`simplify` normalizes punctuation and abbreviations, converts the shapes that can be rewritten safely ("He won an Emmy..." → "Who won an Emmy...?", "...this mountain range" → "Name the mountain range: ...it."), and drops anything still long, multi-clause, or referring to something unnamed. It keeps roughly a third of the input, which is deliberate — there are far more questions than a game night can use, so short and clear wins over plentiful.

`polish` then repairs the tail the rewriter gets wrong without a real parser: object pronouns, stacked punctuation, and phrases that swallowed a proper noun.

Both print a report, and `simplify --dry` previews sample rewrites without touching the bank.

## Development

```bash
npm install
npm run dev      # start the dev server
npm run build    # production build
```

Built with React + TypeScript + Vite. No backend required.
