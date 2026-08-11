/**
 * Runs every question past an LLM to be rewritten short and sayable, have its
 * answer sanity-checked, and have its difficulty re-graded.
 *
 * Works against any OpenAI-compatible endpoint:
 *
 *   ollama     local, unlimited, no key — the workhorse for a run this size
 *   gemini     1,000 free requests/day, best judgement, for the marked pile
 *   groq       14,400 free requests/day but a tight 6K tokens/min
 *   openrouter free ":free" models
 *
 * Every reply is validated against the same rules the auditor enforces, plus a
 * guard against the model inventing names or numbers that weren't in the
 * original. Anything it can't fix cleanly is dropped; anything whose answer
 * looks wrong is set aside for a second pass rather than silently trusted.
 * Decisions are cached, so a run that dies halfway resumes where it left off.
 *
 *   npm run questions:rewrite -- --dry --limit 60      preview
 *   npm run questions:rewrite                          the whole backlog
 *   npm run questions:rewrite -- --source review --provider gemini
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import type { LocalCategory, RawQuestion } from '../src/types'
import { RULES } from './audit-questions'
import { normalizeText } from './dedup'
import type { Candidate } from './harvest-jeopardy'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const BANK = join(ROOT, 'src', 'data', 'questions.json')
const HARVEST = join(HERE, 'candidates', 'harvest.json')
const CACHE_DIR = join(ROOT, '.cache')
const CACHE = join(CACHE_DIR, 'rewrites.jsonl')
const REVIEW = join(CACHE_DIR, 'review.json')

/* ---------------------------------------------------------------- config */

const arg = (name: string, fallback?: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')
    ? process.argv[i + 1]
    : fallback
}
const flag = (name: string): boolean => process.argv.includes(`--${name}`)

interface Provider {
  url: string
  model: string
  keyEnv: string
  rpm: number
  concurrency: number
}

const PROVIDERS: Record<string, Provider> = {
  ollama: {
    url: 'http://127.0.0.1:11434/v1/chat/completions',
    model: 'llama3.1:8b',
    keyEnv: 'OLLAMA_KEY',
    rpm: 100000,
    concurrency: 4,
  },
  gemini: {
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    model: 'gemini-2.5-flash-lite',
    keyEnv: 'GEMINI_API_KEY',
    rpm: 15,
    concurrency: 1,
  },
  groq: {
    url: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'llama-3.3-70b-versatile',
    keyEnv: 'GROQ_API_KEY',
    rpm: 25,
    concurrency: 2,
  },
  openrouter: {
    url: 'https://openrouter.ai/api/v1/chat/completions',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    keyEnv: 'OPENROUTER_API_KEY',
    rpm: 15,
    concurrency: 1,
  },
}

const providerName = arg('provider', 'ollama')!
const provider = PROVIDERS[providerName]
if (!provider) {
  console.error(`unknown provider "${providerName}". try: ${Object.keys(PROVIDERS).join(', ')}`)
  process.exit(1)
}

const MODEL = arg('model', provider.model)!
const BATCH = Number(arg('batch', '20'))
const LIMIT = Number(arg('limit', '0'))
const RPM = Number(arg('rpm', String(provider.rpm)))
const CONCURRENCY = Number(arg('concurrency', String(provider.concurrency)))
const SOURCE = arg('source', 'both')! // bank | harvest | both | review
const DRY = flag('dry')
const DEBUG = flag('debug')
/** Add rescued questions to the bank instead of rebuilding it from scratch. */
const MERGE = flag('merge')
let debugged = false
const MAX_WORDS = 16

function loadEnv(): void {
  for (const file of ['.env.local', '.env']) {
    const path = join(ROOT, file)
    if (!existsSync(path)) continue
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
  }
}
loadEnv()

const API_KEY = process.env[provider.keyEnv] ?? ''
if (!API_KEY && providerName !== 'ollama') {
  console.error(`missing ${provider.keyEnv}. Put it in .env.local:\n\n  ${provider.keyEnv}=...\n`)
  process.exit(1)
}

/* ---------------------------------------------------------------- prompt */

const SYSTEM = `You clean up trivia questions for a party game. One player reads the question out loud and the others shout answers, so a question only works if it lands the first time it is heard.

For each numbered item you get a QUESTION and its ANSWER. Return four things.

MOST IMPORTANT: many items are quiz show clues written as STATEMENTS, often
pointing at the answer with "this" or "these". You must turn every one of them
into a direct question. Never reply with a statement. Worked examples:

  CLUE: Angora is made from the fur of this mammal      ANSWER: rabbit
  -> "Which mammal's fur is used to make angora?"

  CLUE: River mentioned most often in the Bible         ANSWER: the Jordan
  -> "Which river is mentioned most often in the Bible?"

  CLUE: Scottish word for lake                          ANSWER: loch
  -> "What is the Scottish word for a lake?"

  CLUE: In 1868 this man put up London's first traffic signal   ANSWER: J.P. Knight
  -> "Who put up London's first traffic signal in 1868?"


1. "q" — the question, rewritten so it is:
   - ONE sentence, ${MAX_WORDS} words or fewer, ending in a question mark
   - instantly clear when heard once, in everyday words
   - easy to say out loud: no tongue-twisters, no abbreviations, no symbols
   - self-contained: never "this man" or "it", always name what is being asked
   Keep the proper nouns that identify the subject. Never add names, titles or
   numbers that were not in the original. Never include the answer in the question.
   Spell out abbreviations. Write awkward numbers as words and round ugly figures.
   No parentheses, brackets, semicolons, dashes or ellipses.

2. "a" — the answer, trimmed to the shortest form a reader can check at a glance.
   Drop leading "the"/"a", drop explanations, keep it under five words.
   Do NOT change what the answer actually is. If the given answer is wrong,
   leave it alone and say so with the verdict below.

3. "d" — how hard it is for ordinary partygoers, NOT for a quiz expert:
   - "easy"   : most adults would just know it
     "What color are Smurfs?", "How many legs does a spider have?"
   - "medium" : a well-read adult, or someone into that topic, would get it
     "Which planet has the Great Red Spot?", "Who painted the Mona Lisa?"
   - "hard"   : needs real specialist or obscure knowledge
     "Which element has atomic number 42?", "Who was Rome's fifth emperor?"
   Grade honestly against those examples. Most questions are not hard.

4. "v" — your verdict:
   - "ok"    : the question is clear and the answer is correct
   - "check" : the answer looks wrong, ambiguous, or does not fit the question
   - "drop"  : nonsense, unanswerable, or unfixable without inventing facts

Reply with ONLY this JSON object, no markdown fence, one entry per item:
{"items":[{"id":1,"q":"...","a":"...","d":"easy","v":"ok"}]}`

/* ------------------------------------------------------------ validation */

const COMMON_WORDS = new Set(
  ('what which who whose whom where when why how in on at by for from to of a an the and or but ' +
    'is are was were be been being has have had do does did this that these those it its as with ' +
    'about into over under after before during through name called known first last many much')
    .split(' '),
)

/** Abbreviations in the original, as bare letters: "U.S." and "NASA" alike. */
function abbreviations(original: string): Set<string> {
  const out = new Set<string>()
  for (const token of original.split(/\s+/)) {
    const bare = token.replace(/[^A-Za-z.]/g, '')
    if (/^(?:[A-Za-z]\.){2,}$/.test(bare)) out.add(bare.replace(/\./g, '').toUpperCase())
    else if (/^[A-Z]{2,}$/.test(bare)) out.add(bare)
  }
  return out
}

/**
 * Names and numbers in the rewrite that the original never mentioned. We ask
 * for abbreviations to be spelled out, so a run of capitalised words whose
 * initials match an abbreviation in the original counts as expansion rather
 * than invention: "U.S." earns "United States".
 */
function inventedTokens(original: string, rewrite: string): string[] {
  const src = new Set(
    original.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean),
  )
  const words = rewrite.replace(/[^A-Za-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean)
  const abbrevs = abbreviations(original)

  const expanded = new Set<number>()
  for (let i = 0; i < words.length; i++) {
    if (!/^[A-Z]/.test(words[i])) continue
    let initials = ''
    for (let j = i; j < words.length && /^[A-Z]/.test(words[j]); j++) {
      initials += words[j][0].toUpperCase()
      if (initials.length >= 2 && abbrevs.has(initials)) {
        for (let k = i; k <= j; k++) expanded.add(k)
      }
    }
  }

  const bad: string[] = []
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const lower = w.toLowerCase()
    if (i === 0 || COMMON_WORDS.has(lower) || expanded.has(i)) continue
    if (!/^[A-Z]/.test(w) && !/^\d+$/.test(w)) continue
    if (!src.has(lower)) bad.push(w)
  }
  return bad
}

/** True when the model only tightened the answer rather than replacing it. */
function answerPreserved(before: string, after: string): boolean {
  const norm = (s: string) =>
    s.toLowerCase().replace(/^(the|a|an)\s+/, '').replace(/[^a-z0-9 ]/g, '').trim()
  const b = norm(before)
  const a = norm(after)
  return a === b || b.includes(a) || a.includes(b)
}

/**
 * The audit's answer-in-question rule matches whole words, so it misses
 * "What sport does Rocky Balboa box?" giving away "Boxing". Comparing stems
 * catches the inflected forms a rewrite is most likely to slip in.
 */
const stem = (w: string): string => w.replace(/(ings|ing|ers|er|ed|es|s)$/, '')

function leaksAnswer(question: string, answer: string): boolean {
  const split = (s: string) =>
    s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean)
  const qWords = split(question).map(stem)

  /* "Which desert is in Arizona?" naming the Painted Desert is not a giveaway:
     a noun sitting right after the interrogative is the category being asked
     for, not the answer being handed over. */
  const asksFor = new Set<string>()
  for (let i = 0; i < qWords.length - 1; i++) {
    if (qWords[i] === 'which' || qWords[i] === 'what') {
      asksFor.add(qWords[i + 1])
      if (qWords[i + 2]) asksFor.add(qWords[i + 2])
    }
  }

  const qStems = new Set(qWords.filter((w) => w.length >= 3))
  for (const word of split(answer)) {
    if (COMMON_WORDS.has(word)) continue
    const s = stem(word)
    if (s.length >= 3 && qStems.has(s) && !asksFor.has(s)) return true
  }
  return false
}

interface Reply {
  id: number
  q: string
  a: string
  d: string
  v: string
}

type Check = { ok: true; q: string; a: string; d: RawQuestion['d'] } | { ok: false; reason: string }

function validate(original: RawQuestion, row: Reply): Check {
  const verdict = String(row.v || '').toLowerCase()
  if (verdict === 'drop') return { ok: false, reason: 'model-drop' }
  if (verdict === 'check') return { ok: false, reason: 'needs-review' }

  const d = String(row.d || '').toLowerCase()
  let q = String(row.q || '').trim()
  let a = String(row.a || '').trim()

  if (!q || !a) return { ok: false, reason: 'empty' }
  // A dropped question mark on an otherwise proper question isn't worth losing.
  if (!q.endsWith('?') && /^(what|which|who|whose|whom|where|when|why|how)\b/i.test(q)) {
    q = `${q.replace(/[.!,;:]+$/, '')}?`
  }
  if (!q.endsWith('?')) return { ok: false, reason: 'no-question-mark' }
  if (q.split(/\s+/).length > MAX_WORDS) return { ok: false, reason: 'too-long' }
  if (d !== 'easy' && d !== 'medium' && d !== 'hard') return { ok: false, reason: 'bad-difficulty' }

  // A reworded answer is not worth discarding a good rewrite over: keep the
  // original wording, which is the one we know is right, and judge against it.
  if (!answerPreserved(original.a, a)) a = original.a

  for (const rule of RULES) {
    if (rule.test(q, a)) return { ok: false, reason: `rule:${rule.id}` }
  }
  if (leaksAnswer(q, a)) return { ok: false, reason: 'leaks-answer' }
  const invented = inventedTokens(original.q, q)
  if (invented.length) return { ok: false, reason: `invented:${invented.slice(0, 2).join(',')}` }

  return { ok: true, q, a, d: d as RawQuestion['d'] }
}

/* ----------------------------------------------------------------- cache */

interface CacheRow {
  key: string
  q?: string
  a?: string
  d?: string
  /** Set when the item should be dropped or sent for review. */
  fail?: string
}

const cache = new Map<string, CacheRow>()
if (existsSync(CACHE)) {
  for (const line of readFileSync(CACHE, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line) as CacheRow
      cache.set(row.key, row)
    } catch {
      /* a torn line from an interrupted write */
    }
  }
}

const keyOf = (q: { q: string; a: string }): string =>
  createHash('sha1').update(`${q.q}|${q.a}`).digest('hex').slice(0, 16)

function remember(row: CacheRow): void {
  cache.set(row.key, row)
  if (!existsSync(CACHE_DIR)) mkdirSync(CACHE_DIR, { recursive: true })
  appendFileSync(CACHE, `${JSON.stringify(row)}\n`)
}

/* ------------------------------------------------------------------ http */

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

async function chat(messages: { role: string; content: string }[]): Promise<string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (API_KEY) headers.Authorization = `Bearer ${API_KEY}`

  for (let attempt = 0; attempt < 5; attempt++) {
    let res: Response
    try {
      res = await fetch(provider.url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: MODEL,
          messages,
          temperature: 0.2,
          // Small local models drift out of JSON without this. The parser
          // still scans for the array, so a wrapper object is harmless.
          response_format: { type: 'json_object' },
        }),
      })
    } catch (err) {
      if (attempt === 4) throw err
      await sleep(2000 * 2 ** attempt)
      continue
    }

    if (res.status === 429 || res.status >= 500) {
      const body = await res.text()
      const wait = Number(res.headers.get('retry-after')) * 1000 || 2000 * 2 ** attempt
      if (res.status === 429 && /quota|per day|daily/i.test(body) && wait > 60_000) {
        throw new Error(`DAILY_QUOTA ${body.slice(0, 160)}`)
      }
      await sleep(wait)
      continue
    }
    if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`)

    const json = (await res.json()) as { choices?: { message?: { content?: string } }[] }
    return json.choices?.[0]?.message?.content ?? ''
  }
  throw new Error('gave up after 5 attempts')
}

function parseReply(raw: string): Map<number, Reply> {
  const out = new Map<number, Reply>()
  const text = raw.replace(/```(?:json)?/g, '').trim()
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start < 0 || end < 0) return out
  try {
    for (const row of JSON.parse(text.slice(start, end + 1)) as Reply[]) {
      if (row && typeof row.id === 'number') out.set(row.id, row)
    }
  } catch {
    /* a malformed batch just yields nothing and gets retried later */
  }
  return out
}

/* ------------------------------------------------------------------ jobs */

interface Job {
  question: RawQuestion
  cat: string
  key: string
  /** On a retry, what was wrong with the previous attempt. */
  problem?: string
}

/**
 * Failures that say the rewrite was clumsy, not that the question is bad. A
 * first attempt that ran long or piled up clauses usually comes back fine when
 * the model is told what it got wrong, so these earn a second chance.
 */
const RETRYABLE = new Set([
  'too-long',
  'no-question-mark',
  'empty',
  'leaks-answer',
  'rule:too-long',
  'rule:multi-clause',
  'rule:big-number',
  'rule:long-word',
  'rule:answer-long',
  'rule:answer-hedged',
  'rule:dotted-initials',
  'rule:title-case',
  'rule:double-punct',
  'rule:stray-punctuation',
  'rule:missing-apostrophe',
  'rule:unpronounceable',
  'rule:lowercase-start',
  'rule:dangling-pronoun',
  'rule:non-ascii',
  'rule:brackets',
  'rule:unbalanced-quotes',
])

/** Plain-English guidance for the model, keyed off the rule that tripped. */
const ADVICE: Record<string, string> = {
  'too-long': 'far too long, cut it right down',
  'rule:too-long': 'far too long, cut it right down',
  'rule:multi-clause': 'too many clauses, use one clause and no commas',
  'rule:big-number': 'write the number in words or round it',
  'rule:long-word': 'replace the long word with a simpler one',
  'rule:answer-long': 'shorten the answer to a couple of words',
  'rule:answer-hedged': 'give one definite answer, no hedging',
  'rule:dotted-initials': 'spell the initials out as a name or drop them',
  'rule:title-case': 'use normal sentence capitals',
  'rule:unpronounceable': 'hard to say out loud, use plainer words',
  'leaks-answer': 'it gave the answer away, remove that word',
  'no-question-mark': 'it was a statement, ask it as a question',
}

const bank = JSON.parse(readFileSync(BANK, 'utf8')) as { categories: LocalCategory[] }

const jobs: Job[] = []
if (SOURCE === 'bank' || SOURCE === 'both' || SOURCE === 'retry') {
  for (const cat of bank.categories) {
    for (const question of cat.questions) jobs.push({ question, cat: cat.id, key: keyOf(question) })
  }
}
if (SOURCE === 'harvest' || SOURCE === 'both' || SOURCE === 'retry') {
  if (!existsSync(HARVEST)) {
    console.error(`missing ${HARVEST} — run npm run questions:harvest first`)
    process.exit(1)
  }
  for (const c of JSON.parse(readFileSync(HARVEST, 'utf8')) as Candidate[]) {
    const question: RawQuestion = { q: c.q, a: c.a, d: c.d }
    jobs.push({ question, cat: c.cat, key: keyOf(question) })
  }
}
if (SOURCE === 'review') {
  if (!existsSync(REVIEW)) {
    console.error(`missing ${REVIEW} — nothing marked for review yet`)
    process.exit(1)
  }
  for (const j of JSON.parse(readFileSync(REVIEW, 'utf8')) as Job[]) {
    jobs.push({ ...j, key: keyOf(j.question) })
  }
}

/* Give the clumsy rewrites one more go, telling the model what went wrong.
   The fresh decision is appended later and wins, since the loader keeps the
   last entry for a key. */
const requeued: Job[] = []
if (SOURCE === 'retry') {
  for (const job of jobs) {
    const decided = cache.get(job.key)
    if (!decided?.fail || !RETRYABLE.has(decided.fail)) continue
    job.problem = ADVICE[decided.fail] ?? decided.fail.replace(/^rule:/, '').replace(/-/g, ' ')
    cache.delete(job.key)
    requeued.push(job)
  }
  console.log(`retrying ${requeued.length} rewrites that failed on style`)
}

/* A retry only revisits the failures. Everything else is loaded purely so the
   rebuild at the end still sees the whole bank; re-running questions that
   already passed would just risk spoiling them. */
const pending = SOURCE === 'retry' ? requeued : jobs.filter((j) => !cache.has(j.key))
const todo = LIMIT ? pending.slice(0, LIMIT) : pending

console.log(
  `${jobs.length} questions in scope | ${jobs.length - pending.length} already decided | ` +
    `sending ${todo.length} to ${providerName}/${MODEL} (batch ${BATCH}, ${CONCURRENCY} in flight)`,
)

const stats = { ok: 0, dropped: 0, review: 0 }
const reasons = new Map<string, number>()
const samples: string[] = []
const reviewQueue: Job[] = []
const started = Date.now()
let processed = 0
let quotaHit = false

const batches: Job[][] = []
for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH))

const interval = 60_000 / RPM
let nextSlot = Date.now()

async function runBatch(batch: Job[]): Promise<void> {
  const wait = nextSlot - Date.now()
  nextSlot = Math.max(Date.now(), nextSlot) + interval
  if (wait > 0) await sleep(wait)

  let reply: Map<number, Reply>
  try {
    const raw = await chat([
      { role: 'system', content: SYSTEM },
      {
        role: 'user',
        content: batch
          .map(
            (j, i) =>
              `${i + 1}. QUESTION: ${j.question.q}\n   ANSWER: ${j.question.a}` +
              (j.problem ? `\n   YOUR LAST TRY WAS REJECTED: ${j.problem}` : ''),
          )
          .join('\n\n'),
      },
    ])
    if (DEBUG && !debugged) {
      debugged = true
      console.log(`\n--- raw reply ---\n${raw}\n--- end ---\n`)
    }
    reply = parseReply(raw)
  } catch (err) {
    if (String(err).includes('DAILY_QUOTA')) quotaHit = true
    else reasons.set('request-failed', (reasons.get('request-failed') ?? 0) + 1)
    return
  }

  for (const [n, job] of batch.entries()) {
    const row = reply.get(n + 1)
    if (!row) {
      reasons.set('no-reply', (reasons.get('no-reply') ?? 0) + 1)
      continue // left uncached so a later run retries it
    }
    const check = validate(job.question, row)
    if (check.ok) {
      stats.ok++
      if (samples.length < 25 && (DRY || Math.random() < 0.02)) {
        samples.push(`  ${job.question.q}\n   -> [${check.d}] ${check.q}\n      = ${check.a}`)
      }
      remember({ key: job.key, q: check.q, a: check.a, d: check.d })
    } else if (check.reason === 'needs-review') {
      stats.review++
      reviewQueue.push(job)
      remember({ key: job.key, fail: 'review' })
    } else {
      stats.dropped++
      reasons.set(check.reason, (reasons.get(check.reason) ?? 0) + 1)
      remember({ key: job.key, fail: check.reason })
    }
  }

  processed += batch.length
  const rate = processed / ((Date.now() - started) / 1000)
  const left = todo.length - processed
  const eta = rate > 0 ? Math.round(left / rate / 60) : 0
  process.stdout.write(
    `\r  ${processed}/${todo.length}  kept ${stats.ok}  review ${stats.review}  ` +
      `dropped ${stats.dropped}  ${rate.toFixed(1)}/s  eta ${eta}m    `,
  )
}

/* A small pool of in-flight batches; Ollama serves several at once. */
let cursor = 0
await Promise.all(
  Array.from({ length: Math.min(CONCURRENCY, batches.length) }, async () => {
    while (cursor < batches.length && !quotaHit) await runBatch(batches[cursor++])
  }),
)

console.log('\n')
if (quotaHit) console.log('hit the daily quota — progress is cached, rerun to continue\n')
if (samples.length) console.log(`samples:\n${samples.join('\n')}\n`)
if (reasons.size) {
  console.log('rejections:')
  for (const [r, n] of [...reasons].sort((a, b) => b[1] - a[1])) console.log(`  ${r.padEnd(22)} ${n}`)
}

/* ----------------------------------------------------------------- apply */

if (reviewQueue.length) {
  if (!existsSync(CACHE_DIR)) mkdirSync(CACHE_DIR, { recursive: true })
  const existing: Job[] = existsSync(REVIEW) ? JSON.parse(readFileSync(REVIEW, 'utf8')) : []
  const merged = [...existing, ...reviewQueue]
  writeFileSync(REVIEW, JSON.stringify(merged, null, 1))
  console.log(`\n${merged.length} questions waiting in ${REVIEW}`)
}

/* Rebuild every category from the cached decisions. In merge mode the bank is
   kept as it stands and only newly rescued questions are added, which is what
   a recovery pass wants: it works from the original clues, so rebuilding from
   scratch would throw away every question already rewritten. */
const byCategory = new Map<string, LocalCategory>()
for (const cat of bank.categories) {
  byCategory.set(cat.id, { ...cat, questions: MERGE ? [...cat.questions] : [] })
}

const seen = new Set<string>()
if (MERGE) {
  for (const cat of bank.categories) for (const q of cat.questions) seen.add(normalizeText(q.q))
}

let kept = 0
let removed = 0
for (const job of jobs) {
  const decided = cache.get(job.key)
  const cat = byCategory.get(job.cat)
  if (!cat) continue

  let final: RawQuestion
  if (!decided) {
    // A requeued job with no fresh decision never got its retry, so it keeps
    // the rejection it already had rather than falling back to raw clue text.
    if (job.problem || MERGE) {
      removed++
      continue
    }
    final = job.question // not looked at yet; leave it as it is
  } else if (decided.fail) {
    removed++
    continue
  } else {
    final = { q: decided.q!, a: decided.a!, d: decided.d as RawQuestion['d'] }
    kept++
  }

  // Decisions cached before a rule existed would otherwise walk straight back
  // in, so the audit gets the last word on everything entering the bank.
  if (RULES.some((r) => r.test(final.q, final.a))) {
    removed++
    continue
  }

  const key = normalizeText(final.q)
  if (seen.has(key)) continue
  seen.add(key)
  cat.questions.push(final)
}

bank.categories = [...byCategory.values()]
const total = bank.categories.reduce((n, c) => n + c.questions.length, 0)
const diff = { easy: 0, medium: 0, hard: 0 }
for (const c of bank.categories) for (const q of c.questions) diff[q.d]++

console.log(`\nrewrote ${kept}, dropped ${removed}, bank now ${total}`)
console.log(`difficulty: easy ${diff.easy}, medium ${diff.medium}, hard ${diff.hard}`)

if (DRY) {
  console.log('(--dry: bank not written; decisions are cached so a real run is instant)')
} else {
  writeFileSync(BANK, JSON.stringify(bank, null, 2))
  console.log(`wrote ${BANK}`)
}
