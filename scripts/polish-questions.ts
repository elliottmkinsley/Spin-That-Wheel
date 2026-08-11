/**
 * Grammar clean-up pass over the rewritten question bank.
 *
 * simplify-questions.ts converts Jeopardy-style clues without a real parser,
 * so a small tail of its output lands wrong. This pass repairs what it can and
 * drops what it can't. It is safe to run repeatedly.
 *
 *   npm run questions:polish
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import type { LocalCategory } from '../src/types'

const HERE = dirname(fileURLToPath(import.meta.url))
const BANK = join(HERE, '..', 'src', 'data', 'questions.json')

const PREPOSITIONS = 'to|of|in|on|by|with|for|from|at|as|into|about|near|under|over'

/** Determiners that leave "Name the ___" pointing at nothing. */
const BAD_HEADS = new Set([
  'both', 'all', 'each', 'other', 'others', 'same', 'such', 'own', 'more',
  'most', 'many', 'few', 'several', 'any', 'some', 'every', 'another',
])

const bank = JSON.parse(readFileSync(BANK, 'utf8')) as { categories: LocalCategory[] }

let fixedPronoun = 0
let fixedPunct = 0
let droppedProper = 0
let droppedAmbiguous = 0
let droppedDangling = 0
let total = 0

for (const cat of bank.categories) {
  const kept = []
  for (const q of cat.questions) {
    total++
    let text = q.q

    // "the sequel to they" — object position needs "them".
    const pronounFixed = text.replace(
      new RegExp(`\\b(${PREPOSITIONS}) they\\b`, 'gi'),
      (_m, prep: string) => `${prep} them`,
    )
    if (pronounFixed !== text) {
      fixedPronoun++
      text = pronounFixed
    }

    // The frame appended a period onto a question mark.
    const punctFixed = text.replace(/([?!])\.$/, '$1')
    if (punctFixed !== text) {
      fixedPunct++
      text = punctFixed
    }

    // "one of them have" -> "one of them has"
    text = text.replace(/\bone of (them|these) have\b/gi, 'one of $1 has')

    // "Name the film Denzel Washington:" means a proper noun got swallowed
    // into the noun phrase. A real frame always ends in a common noun.
    const frame = /^Name the (.+?): (.*)$/.exec(text)
    if (frame) {
      const head = frame[1].split(' ').pop() ?? ''
      if (/^[A-Z]/.test(head) || BAD_HEADS.has(head.toLowerCase())) {
        droppedProper++
        continue
      }
      // Repeating the substituted pronoun means the clue referred to more
      // than one unnamed thing, so the sentence no longer resolves.
      const repeated = ['it', 'them', 'they'].some(
        (p) => (frame[2].match(new RegExp(`\\b${p}\\b`, 'gi')) ?? []).length > 1,
      )
      if (repeated) {
        droppedAmbiguous++
        continue
      }
    }

    // Anything still pointing at an unnamed "this" never got converted.
    if (/\b(this|these)\b/i.test(text)) {
      droppedDangling++
      continue
    }

    kept.push({ ...q, q: text })
  }
  cat.questions = kept
}

const remaining = bank.categories.reduce((n, c) => n + c.questions.length, 0)
console.log(`scanned ${total} questions`)
console.log(`  fixed object pronouns : ${fixedPronoun}`)
console.log(`  fixed trailing punct  : ${fixedPunct}`)
console.log(`  dropped proper-noun NP: ${droppedProper}`)
console.log(`  dropped ambiguous ref : ${droppedAmbiguous}`)
console.log(`  dropped dangling this : ${droppedDangling}`)
console.log(`remaining: ${remaining}`)

writeFileSync(BANK, JSON.stringify(bank))
console.log(`wrote ${BANK}`)
