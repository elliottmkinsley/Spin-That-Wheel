/**
 * Turns the robotic "Name the X: ...it." frame into a real question.
 *
 *   Name the range: Algonquin Peak is one of the highest peaks of it.
 *   -> Algonquin Peak is one of the highest peaks of which range?
 *
 *   Name the country: It has a population of under 1,000.
 *   -> Which country has a population of under 1,000?
 *
 * The frame was a safe intermediate step when rewriting Jeopardy clues, but a
 * quarter of the bank reading the same way is dull and stilted. Anything that
 * can't be inlined cleanly is dropped rather than left half-rewritten.
 *
 *   npm run questions:naturalize -- --dry
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import type { LocalCategory } from '../src/types'

const HERE = dirname(fileURLToPath(import.meta.url))
const BANK = join(HERE, '..', 'src', 'data', 'questions.json')
const DRY = process.argv.includes('--dry')

const FRAME = /^Name the (.+?): (.+)$/

/** "they were" has to become "was" once the subject is singular again. */
const SINGULAR: Record<string, string> = {
  were: 'was',
  are: 'is',
  have: 'has',
  do: 'does',
  "aren't": "isn't",
  "weren't": "wasn't",
  "don't": "doesn't",
  "haven't": "hasn't",
}

const PREPOSITIONS = new Set([
  'in', 'on', 'at', 'by', 'for', 'with', 'from', 'to', 'of', 'about', 'into',
  'over', 'under', 'after', 'before', 'during', 'through', 'against', 'within',
])

/** Words that make the following pronoun the subject of its own clause. */
const CLAUSE_MARKERS = new Set([
  'as', 'if', 'when', 'while', 'because', 'though', 'although', 'since',
  'that', 'than', 'whether', 'until', 'unless', 'before', 'after',
])

/**
 * Openers that prove the captured phrase isn't a noun phrase at all — the
 * clue-splitting upstream grabbed an adverb or a preposition by mistake.
 */
const BAD_NP_START =
  /^(atop|within|among|amongst|beneath|beside|between|beyond|during|through|toward|towards|upon|via|per|than|then|also|not|very|really|quite|almost|nearly|about|around|over|under)\b/i

const head = (np: string): string => np.trim().split(/\s+/).at(-1) ?? ''

function badNounPhrase(np: string): boolean {
  const parts = np.trim().split(/\s+/)
  const first = parts[0].toLowerCase()
  if (parts.length > 6) return true
  if (BAD_NP_START.test(np)) return true
  // "Name the normally" — an adverb, not a thing to be named.
  if (/ly$/i.test(first) && first.length > 4) return true
  // "Which highest California peak" — a superlative can't follow "which".
  if (first === 'most' || first === 'least' || (/est$/i.test(first) && first.length > 5)) return true
  return false
}

const isPlural = (np: string): boolean => /s$/i.test(head(np)) && !/ss$/i.test(head(np))

export interface Naturalized {
  text: string | null
  reason?: string
}

export function naturalize(question: string): Naturalized {
  const m = FRAME.exec(question)
  if (!m) return { text: question }

  const np = m[1].trim()
  const body = m[2].trim()

  // A capitalised head means a proper noun was swallowed into the frame
  // ("Name the Film Denzel Washington"). A capitalised modifier is fine, so
  // "Name the Beatles song" survives.
  if (/^[A-Z]/.test(head(np))) return { text: null, reason: 'proper-np' }
  if (badNounPhrase(np)) return { text: null, reason: 'bad-np' }

  // The clue already asks its own "which", so inlining ours doubles it up.
  if (/\bwhich\b/i.test(body)) return { text: null, reason: 'has-wh' }

  const hits = [...body.matchAll(/\b(it|them|they)\b/gi)]
  if (hits.length !== 1) return { text: null, reason: hits.length ? 'multi-pronoun' : 'no-pronoun' }

  const hit = hits[0]
  const at = hit.index
  const pronoun = hit[1].toLowerCase()
  const before = body.slice(0, at)
  const after = body.slice(at + hit[1].length)
  const prevWord = (before.trim().split(/\s+/).at(-1) ?? '').toLowerCase().replace(/[^a-z]/g, '')

  // "In it, the war ended." can't be inlined without restructuring the verb.
  const leading = before.trim().split(/\s+/).filter(Boolean)
  if (leading.length <= 1 && leading.every((w) => PREPOSITIONS.has(w.toLowerCase()))) {
    if (/^\s*,/.test(after)) return { text: null, reason: 'fronted-adjunct' }
  }

  // "...decreases as it." — the pronoun heads a clause, so it can't become the
  // trailing object of the sentence.
  if (CLAUSE_MARKERS.has(prevWord)) return { text: null, reason: 'clause-subject' }

  // "one of them" only works when the group is plural.
  if (prevWord === 'of' && /\bone\s+of\s*$/i.test(before) && !isPlural(np)) {
    return { text: null, reason: 'partitive-singular' }
  }

  // A noun phrase glued to the front of a clause reads as a second subject.
  if (/^\s*(who|that)\b/i.test(after)) return { text: null, reason: 'relative-clause' }

  let replacement = `which ${np}`
  let tail = after

  // "they" stood in for a singular person, so the verb has to come back down.
  if (pronoun === 'they' && !isPlural(np)) {
    const verb = /^\s+([A-Za-z']+)/.exec(after)
    if (verb) {
      const fixed = SINGULAR[verb[1].toLowerCase()]
      if (fixed) tail = after.replace(/^(\s+)[A-Za-z']+/, `$1${fixed}`)
    }
  }

  if (at === 0) replacement = replacement[0].toUpperCase() + replacement.slice(1)

  let out = `${before}${replacement}${tail}`.replace(/\s+/g, ' ').trim()
  out = out.replace(/[.?!]+$/, '') + '?'

  if (!/^[A-Z]/.test(out)) return { text: null, reason: 'bad-start' }
  if (out.split(/\s+/).length > 18) return { text: null, reason: 'too-long' }
  return { text: out }
}

/* ------------------------------------------------------------------ */

const bank = JSON.parse(readFileSync(BANK, 'utf8')) as { categories: LocalCategory[] }
const reasons = new Map<string, number>()
const samples: string[] = []
let framed = 0
let converted = 0

for (const cat of bank.categories) {
  const kept: typeof cat.questions = []
  for (const q of cat.questions) {
    if (!FRAME.test(q.q)) {
      kept.push(q)
      continue
    }
    framed++
    const res = naturalize(q.q)
    if (!res.text) {
      reasons.set(res.reason!, (reasons.get(res.reason!) ?? 0) + 1)
      continue
    }
    converted++
    if (samples.length < 40 && Math.random() < 0.02) samples.push(`  ${q.q}\n   -> ${res.text}`)
    kept.push({ ...q, q: res.text })
  }
  cat.questions = kept
}

console.log(`frames: ${framed}  converted: ${converted}  dropped: ${framed - converted}`)
for (const [r, n] of [...reasons].sort((a, b) => b[1] - a[1])) console.log(`  ${r.padEnd(16)} ${n}`)
console.log('\nsamples:')
console.log(samples.join('\n'))

if (!DRY) {
  writeFileSync(BANK, JSON.stringify(bank, null, 2))
  const total = bank.categories.reduce((n, c) => n + c.questions.length, 0)
  console.log(`\nwrote ${total} questions`)
}
