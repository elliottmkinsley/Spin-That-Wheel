/**
 * Sends awkward questions to an LLM to be rewritten short, clear and sayable.
 *
 * Works with any OpenAI-compatible endpoint, so it can run on a free tier:
 *
 *   gemini    (default) 1,000 free requests/day on flash-lite, 250K tokens/min
 *   groq      14,400 free requests/day, but a tight 6K tokens/min
 *   openrouter free ":free" models
 *   ollama    local, unlimited, no key
 *
 * Questions are sent in batches, every reply is validated against the same
 * rules the auditor enforces, and anything the model can't fix cleanly is
 * dropped rather than trusted. Results are cached, so a run that dies halfway
 * (or hits a daily quota) resumes where it left off.
 *
 *   npm run questions:rewrite -- --dry --limit 40     preview 40 rewrites
 *   npm run questions:rewrite                         fix the whole backlog
 *   npm run questions:rewrite -- --provider groq
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import type { LocalCategory, RawQuestion } from '../src/types'
import { RULES } from './audit-questions'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const BANK = join(ROOT, 'src', 'data', 'questions.json')
const CACHE_DIR = join(ROOT, '.cache')
const CACHE = join(CACHE_DIR, 'rewrites.jsonl')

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
  /** Requests per minute allowed by the free tier. */
  rpm: number
}

const PROVIDERS: Record<string, Provider> = {
  gemini: {
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    model: 'gemini-2.5-flash-lite',
    keyEnv: 'GEMINI_API_KEY',
    rpm: 15,
  },
  groq: {
    url: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'llama-3.3-70b-versatile',
    keyEnv: 'GROQ_API_KEY',
    rpm: 25,
  },
  openrouter: {
    url: 'https://openrouter.ai/api/v1/chat/completions',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    keyEnv: 'OPENROUTER_API_KEY',
    rpm: 15,
  },
  ollama: {
    url: 'http://localhost:11434/v1/chat/completions',
    model: 'llama3.1:8b',
    keyEnv: 'OLLAMA_KEY',
    rpm: 600,
  },
}

const providerName = arg('provider', 'gemini')!
const provider = PROVIDERS[providerName]
if (!provider) {
  console.error(`unknown provider "${providerName}". try: ${Object.keys(PROVIDERS).join(', ')}`)
  process.exit(1)
}

const MODEL = arg('model', provider.model)!
const BATCH = Number(arg('batch', '20'))
const LIMIT = Number(arg('limit', '0'))
const RPM = Number(arg('rpm', String(provider.rpm)))
const DRY = flag('dry')
const MAX_WORDS = 16

/** Reads .env.local so the key doesn't have to live in the shell. */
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
  console.error(
    `missing ${provider.keyEnv}.\n` +
      `Put it in .env.local at the project root:\n\n  ${provider.keyEnv}=your-key-here\n`,
  )
  process.exit(1)
}

/* ---------------------------------------------------------------- prompt */

const SYSTEM = `You rewrite trivia questions for a party game where one player reads the question out loud and the others answer immediately.

Rewrite each question so it is:
- ONE sentence, ${MAX_WORDS} words or fewer, ending in a question mark
- instantly clear when heard once, using everyday words
- easy to say: no tongue-twisters, no obscure abbreviations, no symbols

Hard rules:
- The given answer MUST stay exactly correct for your rewritten question.
- NEVER include the answer, or an obvious form of it, in the question.
- Only use facts present in the original question. Never invent details.
- Keep the proper nouns that identify the subject. Do not add new names, titles or numbers.
- Spell out abbreviations (U.S. -> United States). Write awkward numbers in words, and round ugly figures.
- No parentheses, brackets, semicolons, dashes or ellipses.
- If a question is nonsense, unanswerable, gives away its answer, or cannot be fixed without inventing facts, return "DROP" as its text.

Reply with ONLY a JSON array, no markdown fence:
[{"id": 1, "q": "rewritten question?"}, {"id": 2, "q": "DROP"}]`

const buildUser = (items: Job[]): string =>
  items
    .map((it, i) => `${i + 1}. Q: ${it.question.q}\n   A: ${it.question.a}`)
    .join('\n\n')

/* ------------------------------------------------------------ validation */

const COMMON_START = new Set([
  'what', 'which', 'who', 'whose', 'whom', 'where', 'when', 'why', 'how', 'in', 'name', 'the', 'a',
  'an', 'this', 'that', 'at', 'on', 'by', 'for', 'from', 'to', 'of', 'during', 'after', 'before',
])

/** Capitalised words and numbers the model added that weren't in the original. */
function inventedTokens(original: string, rewrite: string): string[] {
  const src = new Set(
    original.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean),
  )
  const words = rewrite.replace(/[^A-Za-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean)
  const bad: string[] = []
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const lower = w.toLowerCase()
    if (i === 0 || COMMON_START.has(lower)) continue
    const isName = /^[A-Z]/.test(w)
    const isNumber = /^\d+$/.test(w)
    if (!isName && !isNumber) continue
    if (!src.has(lower)) bad.push(w)
  }
  return bad
}

interface Rejection {
  ok: false
  reason: string
}
type Check = { ok: true } | Rejection

function validate(original: RawQuestion, rewrite: string): Check {
  if (rewrite === 'DROP') return { ok: false, reason: 'model-drop' }
  if (!rewrite.trim()) return { ok: false, reason: 'empty' }
  if (!rewrite.trimEnd().endsWith('?')) return { ok: false, reason: 'no-question-mark' }
  if (rewrite.split(/\s+/).length > MAX_WORDS) return { ok: false, reason: 'too-long' }

  for (const rule of RULES) {
    if (rule.test(rewrite, original.a)) return { ok: false, reason: `rule:${rule.id}` }
  }

  const invented = inventedTokens(original.q, rewrite)
  if (invented.length) return { ok: false, reason: `invented:${invented.slice(0, 2).join(',')}` }

  return { ok: true }
}

/* ----------------------------------------------------------------- cache */

interface CacheRow {
  key: string
  q: string | null
}

const cache = new Map<string, string | null>()
if (existsSync(CACHE)) {
  for (const line of readFileSync(CACHE, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line) as CacheRow
      cache.set(row.key, row.q)
    } catch {
      /* skip a torn line from an interrupted write */
    }
  }
}

const keyOf = (q: RawQuestion): string =>
  createHash('sha1').update(`${q.q}|${q.a}`).digest('hex').slice(0, 16)

function remember(key: string, q: string | null): void {
  cache.set(key, q)
  if (!existsSync(CACHE_DIR)) mkdirSync(CACHE_DIR, { recursive: true })
  appendFileSync(CACHE, `${JSON.stringify({ key, q } satisfies CacheRow)}\n`)
}

/* ------------------------------------------------------------------ http */

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

async function chat(messages: { role: string; content: string }[]): Promise<string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (API_KEY) headers.Authorization = `Bearer ${API_KEY}`

  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(provider.url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: MODEL, messages, temperature: 0.3 }),
    })

    if (res.status === 429 || res.status >= 500) {
      const wait = Number(res.headers.get('retry-after')) * 1000 || 2000 * 2 ** attempt
      const body = await res.text()
      if (/quota|daily|per day/i.test(body) && res.status === 429 && wait > 60_000) {
        throw new Error(`DAILY_QUOTA ${body.slice(0, 200)}`)
      }
      console.log(`  rate limited (${res.status}), waiting ${Math.round(wait / 1000)}s`)
      await sleep(wait)
      continue
    }

    if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 300)}`)

    const json = (await res.json()) as { choices: { message: { content: string } }[] }
    return json.choices?.[0]?.message?.content ?? ''
  }
  throw new Error('gave up after 5 attempts')
}

function parseReply(raw: string): Map<number, string> {
  const out = new Map<number, string>()
  const text = raw.replace(/^```(?:json)?/gm, '').replace(/```$/gm, '').trim()
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start < 0 || end < 0) return out
  try {
    const rows = JSON.parse(text.slice(start, end + 1)) as { id: number; q: string }[]
    for (const row of rows) if (typeof row?.id === 'number' && typeof row?.q === 'string') {
      out.set(row.id, row.q.trim())
    }
  } catch {
    /* a malformed batch just falls through as zero rewrites */
  }
  return out
}

/* ------------------------------------------------------------------ main */

interface Job {
  cat: string
  index: number
  question: RawQuestion
  key: string
}

const bank = JSON.parse(readFileSync(BANK, 'utf8')) as { categories: LocalCategory[] }

const jobs: Job[] = []
for (const cat of bank.categories) {
  cat.questions.forEach((question, index) => {
    const broken = RULES.some((r) => r.test(question.q, question.a))
    if (broken) jobs.push({ cat: cat.id, index, question, key: keyOf(question) })
  })
}

const pending = jobs.filter((j) => !cache.has(j.key))
const todo = LIMIT ? pending.slice(0, LIMIT) : pending

console.log(
  `${jobs.length} questions need work | ${jobs.length - pending.length} already cached | ` +
    `rewriting ${todo.length} via ${providerName}/${MODEL}`,
)

const stats = { ok: 0, dropped: 0 }
const reasons = new Map<string, number>()
const samples: string[] = []
const interval = 60_000 / RPM

for (let i = 0; i < todo.length; i += BATCH) {
  const batch = todo.slice(i, i + BATCH)
  const started = Date.now()

  let reply: Map<number, string>
  try {
    reply = parseReply(
      await chat([
        { role: 'system', content: SYSTEM },
        { role: 'user', content: buildUser(batch) },
      ]),
    )
  } catch (err) {
    const msg = String(err)
    if (msg.includes('DAILY_QUOTA')) {
      console.log('\nhit the daily free quota — progress is cached, rerun tomorrow to continue')
      break
    }
    console.log(`  batch failed: ${msg.slice(0, 160)}`)
    continue
  }

  batch.forEach((job, n) => {
    const text = reply.get(n + 1)
    if (text === undefined) {
      reasons.set('no-reply', (reasons.get('no-reply') ?? 0) + 1)
      return // leave uncached so a later run retries it
    }
    const check = validate(job.question, text)
    if (check.ok) {
      stats.ok++
      if (samples.length < 30) samples.push(`  ${job.question.q}\n   -> ${text}`)
      remember(job.key, text)
    } else {
      stats.dropped++
      reasons.set(check.reason, (reasons.get(check.reason) ?? 0) + 1)
      remember(job.key, null)
    }
  })

  const done = Math.min(i + BATCH, todo.length)
  process.stdout.write(`\r  ${done}/${todo.length}  kept ${stats.ok}  dropped ${stats.dropped}   `)

  const elapsed = Date.now() - started
  if (elapsed < interval && done < todo.length) await sleep(interval - elapsed)
}

console.log('\n')
if (samples.length) console.log(`samples:\n${samples.join('\n')}\n`)
if (reasons.size) {
  console.log('rejections:')
  for (const [r, n] of [...reasons].sort((a, b) => b[1] - a[1])) console.log(`  ${r.padEnd(24)} ${n}`)
}

/* Apply every cached decision, including ones from earlier runs. */
let applied = 0
let removed = 0
for (const cat of bank.categories) {
  const kept: RawQuestion[] = []
  for (const question of cat.questions) {
    const key = keyOf(question)
    if (!cache.has(key)) {
      kept.push(question)
      continue
    }
    const rewrite = cache.get(key)
    if (rewrite === null) {
      removed++
      continue
    }
    applied++
    kept.push({ ...question, q: rewrite! })
  }
  cat.questions = kept
}

const total = bank.categories.reduce((n, c) => n + c.questions.length, 0)
console.log(`\nrewrote ${applied}, dropped ${removed}, bank now ${total}`)

if (DRY) {
  console.log('(--dry: bank not written; rewrites are cached so a real run is instant)')
} else {
  writeFileSync(BANK, JSON.stringify(bank, null, 2))
  console.log(`wrote ${BANK}`)
}
