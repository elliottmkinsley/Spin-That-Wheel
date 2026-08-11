/**
 * Quality audit for the question bank.
 *
 * Every question is checked against a battery of "can a person read this out
 * loud, once, without stumbling?" rules. Nothing is modified — this reports
 * what's wrong so the fix-up scripts have a target and so we can prove the
 * bank is clean when they're done.
 *
 *   npm run questions:audit              full report
 *   npm run questions:audit -- <rule>    show 25 samples for one rule
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import type { LocalCategory, RawQuestion } from '../src/types'

const HERE = dirname(fileURLToPath(import.meta.url))
const BANK = join(HERE, '..', 'src', 'data', 'questions.json')

export const MAX_WORDS = 18
export const MAX_ANSWER_WORDS = 5

const words = (s: string): string[] => s.trim().split(/\s+/)

/** Words we're happy to see lowercase; used to spot Title Cased Sentences. */
const COMMON = new Set(
  ('a an the and or but if of in on at to from by with for as is are was were be been being ' +
    'has have had do does did can will would could should may might must not no this these ' +
    'that those it its his her their our your my he she they we you i who whom whose which ' +
    'what when where why how than then so such all any both each few more most other some ' +
    'very just also only over under again once here there out up down about into through ' +
    'during before after above below between against because while until since upon among')
    .split(' '),
)

export interface Rule {
  id: string
  /** What it means and why it disqualifies a question. */
  why: string
  test: (q: string, a: string) => boolean
}

export const RULES: Rule[] = [
  {
    id: 'too-long',
    why: 'more than 18 words is a mouthful to read aloud',
    test: (q) => words(q).length > MAX_WORDS,
  },
  {
    id: 'frame',
    why: 'the robotic "Name the X: ...it." construction',
    test: (q) => /^Name the .+?: /.test(q),
  },
  {
    id: 'not-a-question',
    why: 'reads as a statement, so the player never hears what is being asked',
    test: (q) =>
      !/^(what|which|who|whose|whom|where|when|why|how|name (the|this|that)|in what|in which)\b/i.test(
        q,
      ) && !q.trimEnd().endsWith('?'),
  },
  {
    id: 'dangling-pronoun',
    why: 'opens on a pronoun, so there is nothing for it to point at',
    test: (q) => /^(it|its|they|them|their|he|his|she|her|this one|these)\b/i.test(q),
  },
  {
    // Quiz show clues lean on the category card on screen, so "this planet"
    // made sense there and is unanswerable once the question stands alone.
    id: 'dangling-this',
    why: 'points at "this" something the player was never shown',
    test: (q) =>
      /\b(this|these)\b/i.test(q) && !/\bth(is|ese) (year|day|month|week|time|many|much)\b/i.test(q),
  },
  {
    id: 'lowercase-start',
    why: 'starts lowercase, which looks like truncated text',
    test: (q) => /^[a-z]/.test(q),
  },
  {
    id: 'missing-apostrophe',
    why: 'contractions written without apostrophes read as typos',
    test: (q) =>
      /\b(dont|doesnt|didnt|cant|wont|isnt|arent|wasnt|werent|theyre|youre|whos|thats|whats|ive|wouldnt|couldnt|shouldnt|havent|hasnt|hadnt|aint)\b/i.test(
        q,
      ),
  },
  {
    id: 'title-case',
    why: 'Every Word Capitalized Like This, which is hard to scan',
    test: (q) => {
      const w = words(q)
      if (w.length < 5) return false
      const capitalizable = w.filter((x) => /^[A-Za-z]/.test(x))
      const caps = capitalizable.filter((x) => /^[A-Z]/.test(x))
      return capitalizable.length >= 5 && caps.length / capitalizable.length > 0.75
    },
  },
  {
    id: 'multi-clause',
    why: 'two or more commas means nested clauses',
    test: (q) => (q.match(/,/g)?.length ?? 0) > 1,
  },
  {
    id: 'big-number',
    why: 'long or decimal numbers are painful to say and to hear',
    test: (q) => /\d[\d,]{4,}|\d+\.\d{2}|\$\d[\d,]*\.?\d*/.test(q),
  },
  {
    id: 'long-word',
    why: 'a 15+ character word will trip the reader',
    test: (q) => words(q).some((w) => w.replace(/[^A-Za-z-]/g, '').length > 14),
  },
  {
    id: 'dotted-initials',
    why: 'strings like N.H.R.A. have no obvious spoken form',
    test: (q) => /\b(?:[A-Za-z]\.){2,}/.test(q.replace(/\b(U\.S\.|U\.K\.)/g, '')),
  },
  {
    id: 'unpronounceable',
    why: 'a token with no vowels is almost certainly mangled text',
    test: (q) =>
      words(q).some((w) => {
        const t = w.replace(/[^A-Za-z]/g, '')
        return t.length >= 4 && !/[aeiouy]/i.test(t)
      }),
  },
  {
    id: 'brackets',
    why: 'parentheses and brackets have no spoken equivalent',
    test: (q) => /[()[\]{}]/.test(q),
  },
  {
    id: 'stray-punctuation',
    why: 'semicolons, dashes and ellipses break the flow mid-sentence',
    test: (q) => /[;]|--|\s-\s|\.\.\./.test(q),
  },
  {
    id: 'unbalanced-quotes',
    why: 'an odd number of quote marks means a truncated title',
    test: (q) => ((q.match(/"/g)?.length ?? 0) % 2) !== 0,
  },
  {
    id: 'quote-heavy',
    why: 'more than two quoted titles in one breath',
    test: (q) => (q.match(/"/g)?.length ?? 0) > 4,
  },
  {
    id: 'non-ascii',
    why: 'accents and symbols usually mean a broken import',
    test: (q) => /[^\x20-\x7E]/.test(q),
  },
  {
    id: 'double-punct',
    why: 'stacked punctuation like "?." or ",."',
    test: (q) => /[?!.,]{2,}$|\s[?!,.]/.test(q),
  },
  {
    id: 'answer-long',
    why: 'the reader has to judge the answer at a glance',
    test: (_q, a) => words(a).length > MAX_ANSWER_WORDS,
  },
  {
    id: 'answer-empty',
    why: 'no answer to read',
    test: (_q, a) => a.trim().length < 1,
  },
  {
    id: 'answer-hedged',
    why: 'answers with alternates or notes slow the reader down',
    test: (_q, a) => /\bor\b|\/|accept|either|also/i.test(a),
  },
  {
    id: 'answer-in-question',
    why: 'the question gives away its own answer',
    test: (q, a) => {
      const strip = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').trim().split(/\s+/)
      const ans = strip(a).filter((w) => !COMMON.has(w))
      if (!ans.length || ans.join('').length < 5) return false
      const qw = strip(q)
      // Whole answer must appear as a run of words, so "vitamin d" doesn't
      // match "vitamin does".
      for (let i = 0; i + ans.length <= qw.length; i++) {
        if (ans.every((w, j) => qw[i + j] === w)) return true
      }
      return false
    },
  },
]

/* ------------------------------------------------------------------ */

function report(): void {
  const bank = JSON.parse(readFileSync(BANK, 'utf8')) as { categories: LocalCategory[] }
  const all: { cat: string; q: RawQuestion }[] = []
  for (const c of bank.categories) for (const q of c.questions) all.push({ cat: c.id, q })

  const only = process.argv[2]
  if (only) {
    const rule = RULES.find((r) => r.id === only)
    if (!rule) {
      console.error(`unknown rule "${only}". known: ${RULES.map((r) => r.id).join(', ')}`)
      process.exit(1)
    }
    const hits = all.filter(({ q }) => rule.test(q.q, q.a))
    console.log(`${rule.id}: ${hits.length} hits — ${rule.why}\n`)
    for (let i = 0; i < Math.min(25, hits.length); i++) {
      const pick = hits[Math.floor(Math.random() * hits.length)]
      console.log(`[${pick.cat}] ${pick.q.q}\n    -> ${pick.q.a}`)
    }
    return
  }

  console.log(`bank: ${all.length} questions in ${bank.categories.length} categories\n`)
  const flagged = new Set<RawQuestion>()
  const rows = RULES.map((rule) => {
    const hits = all.filter(({ q }) => rule.test(q.q, q.a))
    hits.forEach(({ q }) => flagged.add(q))
    return { id: rule.id, count: hits.length, why: rule.why }
  }).sort((a, b) => b.count - a.count)

  for (const r of rows) {
    const pct = ((r.count / all.length) * 100).toFixed(1)
    console.log(`${r.id.padEnd(18)} ${String(r.count).padStart(6)}  ${pct.padStart(5)}%  ${r.why}`)
  }

  const clean = all.length - flagged.size
  console.log(
    `\nclean: ${clean} (${((clean / all.length) * 100).toFixed(1)}%)  |  flagged: ${flagged.size}`,
  )

  const lengths = all.map(({ q }) => words(q.q).length).sort((a, b) => a - b)
  const at = (p: number) => lengths[Math.floor(lengths.length * p)]
  console.log(`words: p50 ${at(0.5)}  p90 ${at(0.9)}  p99 ${at(0.99)}  max ${lengths.at(-1)}`)
}

// Only runs when invoked directly, so the rules can be imported for reuse.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) report()
