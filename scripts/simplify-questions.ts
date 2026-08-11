/**
 * Rewrites the question bank for reading out loud.
 *
 * Most of the bulk-imported questions are Jeopardy-style statement clues
 * ("...at the southern end of this mountain range"). They're accurate but
 * clumsy for a human reader, so this pass:
 *
 *   1. Normalizes punctuation/abbreviations that trip people up mid-sentence.
 *   2. Rewrites the two safely-convertible shapes into real questions:
 *        "He won an Emmy..."            -> "Who won an Emmy...?"
 *        "...this mountain range"       -> "Name the mountain range: ...it."
 *   3. Throws out anything still long, multi-clause, or self-referential.
 *
 * We start with far more questions than a game night can burn through, so the
 * filter is deliberately aggressive — short and clear beats plentiful.
 *
 * Usage:
 *   npm run questions:simplify -- --dry    preview samples, write nothing
 *   npm run questions:simplify             rewrite src/data/questions.json
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import type { LocalCategory, RawQuestion } from '../src/types'

const HERE = dirname(fileURLToPath(import.meta.url))
const BANK = join(HERE, '..', 'src', 'data', 'questions.json')

/** Longest question we'll serve, in words. Roughly 6 seconds of speech. */
const MAX_WORDS = 16
/** Questions this long only survive if a category needs padding. */
const RELAXED_MAX_WORDS = 20
/** Every category should keep at least this many questions per difficulty. */
const FLOOR_PER_DIFFICULTY = 60
/** Answers longer than this are a chore to read and judge. */
const MAX_ANSWER_WORDS = 7

/* ------------------------------------------------------------------ */
/* Normalizing                                                         */
/* ------------------------------------------------------------------ */

const ENTITIES: [RegExp, string][] = [
  [/&quot;/gi, '"'],
  [/&#0?39;|&apos;|&#8217;/gi, "'"],
  [/&amp;/gi, '&'],
  [/&nbsp;/gi, ' '],
  [/&eacute;/gi, 'e'],
  [/&uuml;/gi, 'u'],
  [/&ouml;/gi, 'o'],
  [/&hellip;/gi, '...'],
  [/&ldquo;|&rdquo;/gi, '"'],
  [/&lsquo;|&rsquo;/gi, "'"],
]

/** Spoken forms for things that make a reader stumble. */
const SPOKEN: [RegExp, string][] = [
  [/\s*&\s*/g, ' and '],
  [/\b1st\b/gi, 'first'],
  [/\b2nd\b/gi, 'second'],
  [/\b3rd\b/gi, 'third'],
  [/\b4th\b/gi, 'fourth'],
  [/\b5th\b/gi, 'fifth'],
  [/\b6th\b/gi, 'sixth'],
  [/\b7th\b/gi, 'seventh'],
  [/\b8th\b/gi, 'eighth'],
  [/\b9th\b/gi, 'ninth'],
  [/\b10th\b/gi, 'tenth'],
  [/\bNo\. (\d)/g, 'number $1'],
  [/\bMt\./g, 'Mount'],
  [/\bSt\. /g, 'Saint '],
  [/\bpres\./gi, 'President'],
  [/\bgov\./gi, 'Governor'],
  [/\bsen\./gi, 'Senator'],
]

function normalize(input: string): string {
  let s = input
  for (const [re, to] of ENTITIES) s = s.replace(re, to)
  s = s
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
  for (const [re, to] of SPOKEN) s = s.replace(re, to)
  return s.replace(/\s+/g, ' ').replace(/\s+([,.;:?!])/g, '$1').trim()
}

const words = (s: string): number => s.trim().split(/\s+/).length

/* ------------------------------------------------------------------ */
/* Hard rejects                                                        */
/* ------------------------------------------------------------------ */

/** Clues that point at something the player can't see or hear. */
const MEDIA =
  /\b(seen here|heard here|pictured|shown here|this clue|audio|video|sings?:|as seen|depicted here|watch|listen)\b/i

/** Wordplay/meta clue formats that only work in a written puzzle. */
const META =
  /\b(anagram|rhymes with|3-letter|4-letter|5-letter|letter word|spelled backwards?|acrostic|hidden word|missing letter|crossword)\b/i

/** Constructions that are painful to say aloud. */
const CLAUSY = /[;:()[\]]|--|\s-\s|\.\.\./

function hardReject(s: string): boolean {
  if (MEDIA.test(s) || META.test(s) || CLAUSY.test(s)) return true
  // Unbalanced or nested quoting turns into a mess when read out.
  if ((s.match(/"/g)?.length ?? 0) % 2 !== 0) return true
  if ((s.match(/,/g)?.length ?? 0) > 2) return true
  // Stray non-ASCII usually means a mangled import.
  if (/[^\x20-\x7E]/.test(s)) return true
  return false
}

/* ------------------------------------------------------------------ */
/* Shape detection and rewriting                                       */
/* ------------------------------------------------------------------ */

const QUESTION_START =
  /^(what|which|who|whose|whom|where|when|why|how|name |in what|in which|of these)/i

/** Words that must never appear inside a substituted noun phrase. */
const NP_BREAK = new Set([
  'and', 'or', 'but', 'in', 'on', 'by', 'with', 'for', 'to', 'from', 'at',
  'as', 'that', 'which', 'who', 'than', 'then', 'if', 'when', 'while', 'a',
  'an', 'the', 'its', 'his', 'her', 'their', 'it', 'you', 'we', 'they', 'them',
  'us', 'me', 'i', 'he', 'she',
])

/** Head nouns that make the "Name the ___" frame say nothing useful. */
const VACUOUS_HEADS = new Set(['name', 'one', 'ones', 'days', 'thing', 'things'])

/** Verb forms that must change when a singular subject becomes "they". */
const AGREEMENT: Record<string, string> = {
  was: 'were',
  is: 'are',
  has: 'have',
  does: 'do',
  "wasn't": "weren't",
  "isn't": "aren't",
  "hasn't": "haven't",
  "doesn't": "don't",
}

/** "X is this Y" would become "X is it", which reads badly. */
const BE_VERB = /\b(is|are|was|were|be|being|been)$/i

/**
 * Verbs that reliably mark the end of a noun phrase. Without a parser this
 * whitelist is what lets us know "this singer played..." has the noun phrase
 * "singer" and not "singer played".
 */
const VERBS = new Set([
  'is', 'are', 'was', 'were', 'has', 'have', 'had', 'will', 'would', 'can',
  'could', 'should', 'may', 'might', 'must', 'does', 'did', 'do', 'became',
  'begins', 'began', 'ends', 'ended', 'went', 'comes', 'came', 'won', 'wins',
  'wrote', 'writes', 'played', 'plays', 'starred', 'stars', 'gave', 'gives',
  'took', 'takes', 'made', 'makes', 'holds', 'held', 'means', 'meant',
  'started', 'starts', 'died', 'dies', 'lived', 'lives', 'serves', 'served',
  'contains', 'contained', 'includes', 'included', 'features', 'featured',
  'appeared', 'appears', 'debuted', 'debuts', 'sits', 'sat', 'stands', 'stood',
  'runs', 'ran', 'leads', 'led', 'brings', 'brought', 'carries', 'carried',
  'hosts', 'hosted', 'sings', 'sang', 'directed', 'directs', 'created',
  'creates', 'produced', 'produces', 'invented', 'discovered', 'founded',
  'ruled', 'rules', 'reigned', 'coined', 'earned', 'earns', 'sold', 'sells',
  'opened', 'opens', 'closed', 'closes', 'joined', 'joins', 'replaced',
  'replaces', 'follows', 'followed', 'preceded', 'connects', 'flows',
  'borders', 'lies', 'occurs', 'occurred', 'happens', 'happened', 'allows',
  'provides', 'helps', 'uses', 'offers', 'requires', 'grew', 'grows', 'fell',
  'falls', 'rose', 'rises', 'hits', 'scored', 'scores', 'threw', 'caught',
  'portrayed', 'portrays', 'voiced', 'composed', 'painted', 'designed',
  'built', 'builds', 'developed', 'wears', 'wore', 'eats', 'ate', 'sold',
])

const PREPOSITIONS = new Set([
  'to', 'of', 'in', 'on', 'by', 'with', 'for', 'from', 'at', 'as', 'into',
  'about', 'near', 'under', 'over', 'through', 'across', 'against',
])

/** Conjunctions that make a comma a safe clause boundary. */
const CONJUNCTIONS = new Set(['but', 'and', 'yet', 'while', 'though', 'although', 'so', 'then'])

/** Noun phrases about people read better with "they/them" than "it". */
const PERSON_NOUNS = new Set([
  'man', 'woman', 'person', 'actor', 'actress', 'singer', 'author', 'writer',
  'poet', 'artist', 'painter', 'director', 'president', 'king', 'queen',
  'leader', 'player', 'quarterback', 'athlete', 'comedian', 'composer',
  'scientist', 'inventor', 'explorer', 'general', 'star', 'novelist',
  'playwright', 'musician', 'rapper', 'chef', 'designer', 'politician',
  'senator', 'governor', 'journalist', 'host', 'dancer', 'boxer', 'golfer',
  'pitcher', 'coach', 'duo', 'group', 'band', 'team',
])

const stripPunct = (t: string): string => t.replace(/[.,?!:"']+$/, '')
const isPlainWord = (t: string): boolean => /^[A-Za-z][A-Za-z-]*$/.test(stripPunct(t))

/**
 * "...at the southern end of this mountain range"
 *   -> "Name the mountain range: ...at the southern end of it."
 *
 * Only three positions are unambiguous enough to rewrite safely: the phrase
 * ending the clue, one closing a clause before a conjunction, and one acting
 * as the subject of a known verb. Anything else risks mangling word order.
 */
function rewriteThisClue(s: string): string | null {
  const tokens = s.split(' ')
  const idx = tokens.findIndex((t) => /^(this|these)$/i.test(stripPunct(t)))
  if (idx === -1) return null
  const after = tokens.slice(idx + 1)
  if (after.length === 0) return null

  let npLength = 0
  let subject = false

  if (after.length <= 4 && after.every(isPlainWord)) {
    // Trailing: "...of this mountain range"
    if (BE_VERB.test(stripPunct(tokens[idx - 1] ?? ''))) return null
    npLength = after.length
  } else {
    for (let i = 0; i < Math.min(after.length, 4); i++) {
      const word = stripPunct(after[i]).toLowerCase()
      if (i > 0 && VERBS.has(word)) {
        // "According to this rapper Yeezus is..." — a preposition before
        // "this" means the phrase is an object and the verb belongs to a
        // different subject, so substituting here scrambles the sentence.
        if (PREPOSITIONS.has(stripPunct(tokens[idx - 1] ?? '').toLowerCase())) return null
        npLength = i
        subject = true
        break
      }
      if (!isPlainWord(after[i])) break
      // Clause boundary: "with this ship, but Barbara..."
      if (after[i].endsWith(',') && CONJUNCTIONS.has(stripPunct(after[i + 1] ?? '').toLowerCase())) {
        npLength = i + 1
        break
      }
    }
  }
  if (npLength === 0) return null

  const npTokens = after.slice(0, npLength).map(stripPunct)
  if (npTokens.some((w) => !w || /'/.test(w))) return null
  if (npTokens.some((w) => NP_BREAK.has(w.toLowerCase()))) return null
  // A verb inside the phrase means we grabbed part of the predicate.
  if (npTokens.some((w) => VERBS.has(w.toLowerCase()))) return null
  if (npTokens[npTokens.length - 1].toLowerCase() === 'of') return null

  const head = npTokens[npTokens.length - 1].toLowerCase()
  if (VACUOUS_HEADS.has(head)) return null
  // A capitalized head noun means a proper name got pulled into the phrase.
  if (/^[A-Z]/.test(npTokens[npTokens.length - 1])) return null
  const person = PERSON_NOUNS.has(head)
  const plural = /^these$/i.test(stripPunct(tokens[idx]))
  const pronoun = person || plural ? (subject ? 'they' : 'them') : 'it'

  const trailingPunct = after[npLength - 1].match(/[.,?!:"]+$/)?.[0] ?? ''
  const tail = after.slice(npLength)
  // Singular "they" needs its verb to agree: "they was" -> "they were".
  if (subject && pronoun === 'they' && tail.length) {
    const fixed = AGREEMENT[stripPunct(tail[0]).toLowerCase()]
    if (fixed) tail[0] = fixed + (tail[0].match(/[.,?!:"]+$/)?.[0] ?? '')
  }
  const rest = [...tokens.slice(0, idx), pronoun + trailingPunct, ...tail].join(' ')

  // A second "this" means we'd still be pointing at something unnamed.
  if (/\b(this|these)\b/i.test(rest)) return null

  const body = rest.replace(/[.\s]+$/, '')
  if (!body) return null
  const sentence = body.charAt(0).toUpperCase() + body.slice(1)
  // Don't stack a period onto something that already ends in punctuation.
  const stop = /[?!]"?$/.test(sentence) ? '' : '.'
  return `Name the ${npTokens.join(' ')}: ${sentence}${stop}`
}

/** "He won an Emmy..." -> "Who won an Emmy...?" */
const PRONOUN_LEAD: [RegExp, string][] = [
  [/^(he|she)\b/i, 'Who'],
  [/^it\b/i, 'What'],
]

function rewritePronounClue(s: string): string | null {
  for (const [re, word] of PRONOUN_LEAD) {
    if (!re.test(s)) continue
    const rest = s.replace(re, word)
    if (/\b(this|these)\b/i.test(rest)) return null
    return rest.replace(/[.!?\s]+$/, '') + '?'
  }
  return null
}

/** Returns a read-aloud-ready question, or null if it can't be salvaged. */
function simplify(raw: string): string | null {
  const s = normalize(raw)
  if (hardReject(s)) return null

  let out: string | null = null
  if (QUESTION_START.test(s) || s.endsWith('?')) {
    // "Name the longest river in Nigeria" is an instruction, not a question.
    const end = /^name\b/i.test(s) ? '.' : '?'
    out = s.replace(/[.!?\s]+$/, '') + end
    // A leftover "this X" in question form still refers to nothing.
    if (/\b(this|these)\b/i.test(out)) out = null
  }
  out ??= rewritePronounClue(s)
  out ??= rewriteThisClue(s)
  if (!out) return null

  const cleaned = out.replace(/\s+/g, ' ').trim()
  if (words(cleaned) < 4) return null
  if (/\b(it|them|they|he|she)\b/i.test(cleaned.split(':')[0]) && cleaned.includes(':')) {
    // Frame itself shouldn't contain a dangling pronoun.
    return null
  }
  return cleaned
}

/* ------------------------------------------------------------------ */
/* Answers                                                             */
/* ------------------------------------------------------------------ */

function simplifyAnswer(raw: string): string | null {
  let s = normalize(raw)
  // "(Coast Guard accepted)" style notes go; "(Edna St. Vincent) Millay" unwraps.
  s = s.replace(/\(([^)]*)\)/g, (_m, inner: string) =>
    /accept|also|or\b|either/i.test(inner) ? '' : inner,
  )
  s = s.replace(/\s+/g, ' ').replace(/^["'\s]+|["'\s.]+$/g, '').trim()
  if (!s) return null
  if (words(s) > MAX_ANSWER_WORDS) return null
  if (/[^\x20-\x7E]/.test(s)) return null
  return s
}

/* ------------------------------------------------------------------ */
/* Run                                                                 */
/* ------------------------------------------------------------------ */

interface Scored extends RawQuestion {
  score: number
}

/** Lower is better: short, single-clause questions win. */
function score(q: string): number {
  return words(q) + (q.match(/,/g)?.length ?? 0) * 3 + (q.includes('"') ? 1 : 0)
}

const dry = process.argv.includes('--dry')
const bank = JSON.parse(readFileSync(BANK, 'utf8')) as { categories: LocalCategory[] }

let before = 0
let after = 0
const samples: string[] = []
const shortfalls: string[] = []

for (const cat of bank.categories) {
  before += cat.questions.length

  const kept: Scored[] = []
  const seen = new Set<string>()
  for (const raw of cat.questions) {
    const q = simplify(raw.q)
    const a = q ? simplifyAnswer(raw.a) : null
    if (!q || !a) continue
    if (words(q) > RELAXED_MAX_WORDS) continue
    const key = q.toLowerCase().replace(/[^a-z0-9 ]/g, '')
    if (seen.has(key)) continue
    seen.add(key)
    kept.push({ q, a, d: raw.d, score: score(q) })
    if (samples.length < 5000 && q !== raw.q) samples.push(`${raw.q}\n  -> ${q}`)
  }

  // Prefer the tightest questions, but keep each difficulty stocked.
  const final: RawQuestion[] = []
  for (const d of ['easy', 'medium', 'hard'] as const) {
    const pool = kept.filter((k) => k.d === d).sort((a, b) => a.score - b.score)
    const tight = pool.filter((k) => words(k.q) <= MAX_WORDS)
    const chosen = tight.length >= FLOOR_PER_DIFFICULTY ? tight : pool
    if (chosen.length < FLOOR_PER_DIFFICULTY) {
      shortfalls.push(`${cat.id}/${d}: ${chosen.length}`)
    }
    for (const k of chosen) final.push({ q: k.q, a: k.a, d: k.d })
  }

  cat.questions = final
  after += final.length
}

console.log(`questions: ${before} -> ${after} (${Math.round((after / before) * 100)}% kept)`)
if (shortfalls.length) {
  console.log(`\nthin buckets (< ${FLOOR_PER_DIFFICULTY}):\n  ${shortfalls.join('\n  ')}`)
}

if (dry) {
  console.log('\n--- sample rewrites ---')
  for (let i = 0; i < 30; i++) {
    console.log(samples[Math.floor(Math.random() * samples.length)] + '\n')
  }
  console.log('(dry run — nothing written)')
} else {
  writeFileSync(BANK, JSON.stringify(bank))
  console.log(`\nwrote ${BANK}`)
}
