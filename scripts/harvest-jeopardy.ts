/**
 * Pulls raw clues out of the full 538k-clue Jeopardy dump into a candidate
 * pool for the rewrite agent.
 *
 * This deliberately does almost no rewriting. The old regex pipeline had to
 * mangle clues into shape and threw away anything it couldn't parse; the agent
 * can rewrite far more of them, so the job here is only to pick clues worth
 * spending model time on, route them to a category, and balance the pool.
 *
 *   npm run questions:harvest -- --per-category 1800
 */

import { createReadStream, writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { DENY_CATEGORY, DENY_CLUE, clean, difficulty, route } from './fetch-jeopardy'
import { normalizeText } from './dedup'
import type { LocalCategory } from '../src/types'

const HERE = dirname(fileURLToPath(import.meta.url))
const TSV = join(HERE, 'jeopardy', 'jeopardy_dataset_seasons_1-41', 'combined_season1-41.tsv')
const BANK = join(HERE, '..', 'src', 'data', 'questions.json')
const OUT_DIR = join(HERE, 'candidates')
const OUT = join(OUT_DIR, 'harvest.json')

const arg = (name: string, fallback: number): number => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? Number(process.argv[i + 1]) : fallback
}

const PER_CATEGORY = arg('per-category', 1800)
/** General knowledge is the catch-all, so it needs a wider cap of its own. */
const GENERAL_CAP = arg('general-cap', 5000)

/* The agent shortens these, so accept longer clues than the bank allows. */
const MIN_CLUE_WORDS = 4
const MAX_CLUE_WORDS = 34
const MAX_ANSWER_WORDS = 6

export interface Candidate {
  cat: string
  q: string
  a: string
  d: 'easy' | 'medium' | 'hard'
}

function usable(clue: string, answer: string): boolean {
  if (!clue || !answer) return false
  if (DENY_CLUE.test(clue)) return false
  if (/[^\x20-\x7E]/.test(clue) || /[^\x20-\x7E]/.test(answer)) return false
  const words = clue.split(/\s+/).length
  if (words < MIN_CLUE_WORDS || words > MAX_CLUE_WORDS) return false
  if (answer.split(/\s+/).length > MAX_ANSWER_WORDS) return false
  // Self-referential clues about the puzzle itself never survive a rewrite.
  if (/\bthis category\b|\bcategory\b.*\bname\b/i.test(clue)) return false
  return true
}

async function main() {
  if (!existsSync(TSV)) {
    console.error(`missing ${TSV}\nDownload the v41 release zip and extract it into scripts/jeopardy.`)
    process.exit(1)
  }

  /* Everything already in the bank, so the agent never re-does settled work. */
  const bank = JSON.parse(readFileSync(BANK, 'utf8')) as { categories: LocalCategory[] }
  const seen = new Set<string>()
  for (const cat of bank.categories) for (const q of cat.questions) seen.add(normalizeText(q.q))
  const inBank = seen.size

  const byCategory = new Map<string, Candidate[]>()
  let total = 0
  let denied = 0
  let duplicate = 0

  const rl = createInterface({
    input: createReadStream(TSV, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  })

  let header = true
  for await (const line of rl) {
    if (header) {
      header = false
      continue
    }
    if (!line.trim()) continue
    const col = line.split('\t')
    if (col.length < 8) continue

    const [round, value, , rawCategory, , rawClue, rawAnswer, airDate] = col
    total++

    if (DENY_CATEGORY.test(rawCategory)) {
      denied++
      continue
    }
    const clue = clean(rawClue)
    const answer = clean(rawAnswer)
    if (!usable(clue, answer)) {
      denied++
      continue
    }

    const key = normalizeText(clue)
    if (seen.has(key)) {
      duplicate++
      continue
    }
    seen.add(key)

    const cat = route(rawCategory, clue)
    const list = byCategory.get(cat) ?? []
    list.push({ cat, q: clue, a: answer, d: difficulty(round, Number(value) || 0, airDate) })
    byCategory.set(cat, list)
  }

  /* Cap each category, preferring a spread of difficulties over whatever
     happened to air first. */
  const out: Candidate[] = []
  const counts: [string, number][] = []
  for (const [cat, list] of byCategory) {
    const cap = cat === 'general-knowledge' ? GENERAL_CAP : PER_CATEGORY
    const buckets: Record<string, Candidate[]> = { easy: [], medium: [], hard: [] }
    for (const c of list) buckets[c.d].push(c)
    const picked: Candidate[] = []
    for (let i = 0; picked.length < cap; i++) {
      const before = picked.length
      for (const d of ['easy', 'medium', 'hard'] as const) {
        if (buckets[d][i] && picked.length < cap) picked.push(buckets[d][i])
      }
      if (picked.length === before) break // all three buckets exhausted
    }
    out.push(...picked)
    counts.push([cat, picked.length])
  }

  if (!existsSync(OUT_DIR)) mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(OUT, JSON.stringify(out))

  console.log(`read ${total} clues`)
  console.log(`  ${denied} rejected by filters, ${duplicate} already in the bank`)
  console.log(`  ${inBank} bank questions used for dedup`)
  console.log(`\nharvested ${out.length} candidates across ${counts.length} categories`)
  const sorted = counts.sort((a, b) => b[1] - a[1])
  console.log(`  fullest: ${sorted.slice(0, 5).map(([c, n]) => `${c} ${n}`).join(', ')}`)
  console.log(`  thinnest: ${sorted.slice(-8).map(([c, n]) => `${c} ${n}`).join(', ')}`)
  const byDiff = { easy: 0, medium: 0, hard: 0 }
  for (const c of out) byDiff[c.d]++
  console.log(`  difficulty split: easy ${byDiff.easy}, medium ${byDiff.medium}, hard ${byDiff.hard}`)
}

main()
