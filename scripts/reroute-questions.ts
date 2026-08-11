/**
 * Puts every question in the category it actually belongs to.
 *
 * The bank was routed by matching keywords against the Jeopardy category title
 * a clue aired under, which is often nothing like the clue itself: a round
 * called "SEA-ING THINGS" sends a question about Morocco into Ocean Life. That
 * matters here because the player picks the category off the wheel and expects
 * questions about it.
 *
 * The model only gets to move a question when it plainly does not fit, and only
 * to one of the existing categories, so a bad reply costs nothing.
 *
 *   npm run questions:reroute -- --dry --limit 200
 *   npm run questions:reroute
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import type { LocalCategory, RawQuestion } from '../src/types'
import { Client, JsonlCache, PROVIDERS, arg, flag, loadEnv, parseReply, runPool } from './llm'

const HERE = dirname(fileURLToPath(import.meta.url))
const BANK = join(HERE, '..', 'src', 'data', 'questions.json')

loadEnv()

const providerName = arg('provider', 'ollama')!
const provider = PROVIDERS[providerName]
if (!provider) {
  console.error(`unknown provider "${providerName}". try: ${Object.keys(PROVIDERS).join(', ')}`)
  process.exit(1)
}

const MODEL = arg('model', provider.model)!
const BATCH = Number(arg('batch', '20'))
const LIMIT = Number(arg('limit', '0'))
const CONCURRENCY = Number(arg('concurrency', String(provider.concurrency)))
const DRY = flag('dry')
/** Keep only the moves that cannot hollow out a category. */
const CONSERVATIVE = flag('conservative')
/** Rebuild straight from cached decisions without calling the model again. */
const APPLY_ONLY = flag('apply')

const key = process.env[provider.keyEnv] ?? ''
if (!key && providerName !== 'ollama') {
  console.error(`missing ${provider.keyEnv}. Put it in .env.local`)
  process.exit(1)
}

const client = new Client(provider, MODEL, key)

/* ------------------------------------------------------------------ bank */

const bank = JSON.parse(readFileSync(BANK, 'utf8')) as { categories: LocalCategory[] }
const valid = new Set(bank.categories.map((c) => c.id))
const CATALOGUE = bank.categories.map((c) => `${c.id} = ${c.name}`).join('\n')

interface Job {
  question: RawQuestion
  from: string
  key: string
}

/**
 * Which broad category each specific one would collapse into. A model asked
 * where a question "really" belongs will happily rule that every river is
 * geography and every quarterback is sport, emptying the categories that make
 * the wheel worth spinning. Moves in this direction are refused; the reverse,
 * pulling a question out of a broad bucket into a precise one, is the point.
 */
const COLLAPSES_INTO: Record<string, string[]> = {
  'capital-cities': ['geography'],
  'mountains-rivers': ['geography', 'science'],
  landmarks: ['geography'],
  'us-states': ['geography'],
  'flags-countries': ['geography'],
  'world-cultures': ['geography', 'history'],
  ocean: ['geography', 'science', 'animals'],
  'american-football': ['sports'],
  basketball: ['sports'],
  soccer: ['sports'],
  olympics: ['sports'],
  'ancient-civilizations': ['history'],
  presidents: ['history', 'world-leaders', 'famous-people'],
  royals: ['history', 'famous-people'],
  'world-leaders': ['history', 'famous-people'],
  chemistry: ['science'],
  space: ['science'],
  'human-body': ['science'],
  animals: ['science'],
  dinosaurs: ['science', 'animals'],
  weather: ['science'],
  math: ['science'],
  disney: ['movies'],
  horror: ['movies'],
  'sci-fi': ['movies'],
  'star-wars': ['movies'],
  'wizarding-world': ['movies', 'fantasy'],
  cartoons: ['tv-shows'],
  'anime-manga': ['tv-shows'],
  'music-legends': ['pop-music'],
  desserts: ['food'],
  'junk-food': ['food'],
  'cooking-kitchen': ['food'],
  celebrities: ['famous-people'],
  '80s-throwback': ['history', 'pop-music', 'movies'],
  '90s-throwback': ['history', 'pop-music', 'movies'],
  '2000s-throwback': ['history', 'pop-music', 'movies'],
  'weird-facts': ['general-knowledge', 'science'],
  riddles: ['general-knowledge', 'words'],
  'famous-quotes': ['general-knowledge', 'words'],
}

const wouldCollapse = (from: string, to: string): boolean =>
  (COLLAPSES_INTO[from] ?? []).includes(to)

/**
 * The catch-all categories. Left to itself the model treats these as the true
 * home of anything vaguely related — every question naming a country becomes
 * geography — so in conservative mode nothing is allowed to move into them.
 */
const BROAD = new Set([
  'geography',
  'history',
  'science',
  'sports',
  'general-knowledge',
  'movies',
  'tv-shows',
  'food',
  'pop-music',
  'famous-people',
  'animals',
  'art-literature',
  'words',
  'world-cultures',
])

/**
 * Conservative mode keeps only the moves that cannot do harm: pulling a
 * question out of general-knowledge, which is the acknowledged dumping ground,
 * and into a category precise enough to be worth landing on.
 */
const accept = (from: string, to: string, conservative: boolean): boolean => {
  if (!to || to === from) return false
  if (wouldCollapse(from, to)) return false
  if (conservative) return from === 'general-knowledge' && !BROAD.has(to)
  return true
}

/** Comma-separated category ids, handy for checking one category's routing. */
const ONLY = new Set((arg('only', '') ?? '').split(',').filter(Boolean))

const jobs: Job[] = []
for (const cat of bank.categories) {
  for (const question of cat.questions) {
    jobs.push({
      question,
      from: cat.id,
      key: createHash('sha1').update(`${question.q}|${cat.id}`).digest('hex').slice(0, 16),
    })
  }
}

/* ---------------------------------------------------------------- prompt */

const SYSTEM = `You file trivia questions into the right category for a party game. The player picks a category off a wheel, so every question in it must be about that subject.

These are the only categories, given as "id = name":

${CATALOGUE}

For each numbered item you get a QUESTION, its ANSWER and the category it is FILED under.

Reply "keep" unless the question plainly does not belong where it is. Moving a
question is the exception, not the rule.

ALWAYS PREFER THE MOST SPECIFIC CATEGORY. A narrow category existing at all
means questions on that subject belong in it, never in a broader one:
  - a capital city question belongs in capital-cities, NOT geography
  - a river or mountain question belongs in mountains-rivers, NOT geography
  - an NFL question belongs in american-football, NOT sports
  - a question about a US president belongs in presidents, NOT history
  - a Star Wars question belongs in star-wars, NOT movies
So if a question already sits in a specific category that suits it, keep it
there. geography, history, science, sports and general-knowledge are last
resorts, for questions with no narrower home.

Move a question only when it is about a different subject altogether. "Which
African country borders the Mediterranean?" filed under ocean is not about sea
life, so it moves. A question about a shark filed under ocean stays.

Reply with ONLY this JSON object, one entry per item, using category ids exactly as written above:
{"items":[{"id":1,"cat":"keep"},{"id":2,"cat":"geography"}]}`

/* ------------------------------------------------------------------- run */

interface Row {
  key: string
  to: string
}

const cache = new JsonlCache<Row>('routes.jsonl')
/* Every job is loaded so the rebuild still sees the whole bank; --only just
   narrows which of them get sent to the model. */
const pending = APPLY_ONLY
  ? []
  : jobs.filter((j) => !cache.has(j.key) && (!ONLY.size || ONLY.has(j.from)))
const todo = LIMIT ? pending.slice(0, LIMIT) : pending

console.log(
  `${jobs.length} questions | ${jobs.length - pending.length} already filed | ` +
    `checking ${todo.length} with ${providerName}/${MODEL}`,
)

const batches: Job[][] = []
for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH))

const moves = new Map<string, number>()
const samples: string[] = []
const started = Date.now()
let processed = 0
let moved = 0
let refused = 0
let quotaHit = false

await runPool(
  batches,
  CONCURRENCY,
  provider.rpm,
  async (batch) => {
    let reply: Map<number, { id: number; cat: string }>
    try {
      reply = parseReply(
        await client.chat([
          { role: 'system', content: SYSTEM },
          {
            role: 'user',
            content: batch
              .map(
                (j, i) =>
                  `${i + 1}. QUESTION: ${j.question.q}\n   ANSWER: ${j.question.a}\n   FILED: ${j.from}`,
              )
              .join('\n\n'),
          },
        ]),
      )
    } catch (err) {
      if (String(err).includes('DAILY_QUOTA')) quotaHit = true
      return
    }

    for (const [n, job] of batch.entries()) {
      const row = reply.get(n + 1)
      if (!row) continue // left uncached so a later run retries it

      const to = String(row.cat || '').trim().toLowerCase()
      // Anything unrecognised, or any move that would hollow out a specific
      // category, is treated as "leave it alone".
      const ok = to && to !== 'keep' && valid.has(to) && to !== job.from && !wouldCollapse(job.from, to)
      const target = ok ? to : job.from
      if (to && to !== 'keep' && to !== job.from && wouldCollapse(job.from, to)) refused++
      if (target !== job.from) {
        moved++
        moves.set(`${job.from} -> ${target}`, (moves.get(`${job.from} -> ${target}`) ?? 0) + 1)
        if (samples.length < 20) {
          samples.push(`  [${job.from} -> ${target}] ${job.question.q}\n      = ${job.question.a}`)
        }
      }
      cache.remember({ key: job.key, to: target })
    }

    processed += batch.length
    const rate = processed / ((Date.now() - started) / 1000)
    const eta = rate > 0 ? Math.round((todo.length - processed) / rate / 60) : 0
    process.stdout.write(
      `\r  ${processed}/${todo.length}  moved ${moved}  ${rate.toFixed(1)}/s  eta ${eta}m    `,
    )
  },
  () => quotaHit,
)

console.log('\n')
if (samples.length) console.log(`sample moves:\n${samples.join('\n')}\n`)
console.log('busiest moves:')
for (const [move, n] of [...moves].sort((a, b) => b[1] - a[1]).slice(0, 15)) {
  console.log(`  ${move.padEnd(46)} ${n}`)
}

/* ----------------------------------------------------------------- apply */

const rebuilt = new Map<string, LocalCategory>()
for (const cat of bank.categories) rebuilt.set(cat.id, { ...cat, questions: [] })

let applied = 0
for (const job of jobs) {
  const proposed = cache.get(job.key)?.to ?? job.from
  const target = accept(job.from, proposed, CONSERVATIVE) ? proposed : job.from
  if (target !== job.from) applied++
  rebuilt.get(target)?.questions.push(job.question)
}
console.log(`\napplied ${applied} moves${CONSERVATIVE ? ' (conservative)' : ''}`)

bank.categories = [...rebuilt.values()]
const counts = bank.categories.map((c) => ({ id: c.id, n: c.questions.length })).sort((a, b) => a.n - b.n)
const total = counts.reduce((n, c) => n + c.n, 0)

console.log(`\nmoved ${moved} of ${jobs.length}, bank still ${total}`)
console.log(`refused ${refused} moves that would have hollowed out a specific category`)
console.log(`thinnest: ${counts.slice(0, 5).map((c) => `${c.id} ${c.n}`).join(', ')}`)
console.log(`fullest:  ${counts.slice(-5).reverse().map((c) => `${c.id} ${c.n}`).join(', ')}`)

if (DRY) console.log('(--dry: bank not written; decisions are cached)')
else {
  writeFileSync(BANK, JSON.stringify(bank))
  console.log('wrote the bank')
}
