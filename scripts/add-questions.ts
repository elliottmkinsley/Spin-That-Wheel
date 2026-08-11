/**
 * Question ingestion pipeline.
 *
 * Reads candidate question files from scripts/candidates/*.json, checks every
 * candidate against the entire existing bank (and the other candidates in the
 * same run) for duplicates, and appends only unique questions to
 * src/data/questions.json.
 *
 * Candidate file format — a JSON object mapping category id to questions:
 * {
 *   "movies": [ { "q": "...", "a": "...", "d": "easy" | "medium" | "hard" } ],
 *   "sports": [ ... ]
 * }
 *
 * Run with: npm run questions:add
 * Processed candidate files are deleted after a successful merge.
 */
import { readFileSync, writeFileSync, readdirSync, unlinkSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { QuestionIndex, indexQuestion } from './dedup'

interface RawQuestion {
  q: string
  a: string
  d: 'easy' | 'medium' | 'hard'
}

interface Category {
  id: string
  name: string
  emoji: string
  questions: RawQuestion[]
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const bankPath = join(root, 'src', 'data', 'questions.json')
const candidatesDir = join(root, 'scripts', 'candidates')

const bank: { categories: Category[] } = JSON.parse(readFileSync(bankPath, 'utf8'))
const categoriesById = new Map(bank.categories.map((c) => [c.id, c]))

// Index the entire existing bank for duplicate checks.
const index = new QuestionIndex()
let startingTotal = 0
for (const cat of bank.categories) {
  for (const raw of cat.questions) {
    index.add(indexQuestion(raw.q, raw.a, cat.id))
    startingTotal++
  }
}

if (!existsSync(candidatesDir)) {
  console.error(`No candidates directory found at ${candidatesDir}`)
  process.exit(1)
}

const files = readdirSync(candidatesDir).filter((f) => f.endsWith('.json'))
if (files.length === 0) {
  console.log('No candidate files to process.')
  process.exit(0)
}

let accepted = 0
let rejected = 0
let invalid = 0
const perCategory = new Map<string, number>()

for (const file of files.sort()) {
  const filePath = join(candidatesDir, file)
  let parsed: Record<string, RawQuestion[]>
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'))
  } catch (err) {
    console.error(`SKIP ${file}: invalid JSON (${(err as Error).message})`)
    continue
  }

  console.log(`\n=== ${file} ===`)
  for (const [categoryId, questions] of Object.entries(parsed)) {
    const cat = categoriesById.get(categoryId)
    if (!cat) {
      console.error(`  UNKNOWN CATEGORY "${categoryId}" — ${questions.length} questions skipped`)
      invalid += questions.length
      continue
    }
    for (const raw of questions) {
      if (
        typeof raw.q !== 'string' || raw.q.trim().length < 8 ||
        typeof raw.a !== 'string' || raw.a.trim().length < 1 ||
        !['easy', 'medium', 'hard'].includes(raw.d)
      ) {
        console.error(`  INVALID [${categoryId}] ${JSON.stringify(raw).slice(0, 80)}`)
        invalid++
        continue
      }
      const candidate = indexQuestion(raw.q, raw.a, categoryId)
      const dupe = index.findDuplicate(candidate)
      if (dupe) {
        rejected++
        console.log(
          `  REJECT [${categoryId}] "${raw.q}"\n    ~ matches [${dupe.existing.categoryId}] "${dupe.existing.q}" (${dupe.reason})`,
        )
        continue
      }
      cat.questions.push({ q: raw.q.trim(), a: raw.a.trim(), d: raw.d })
      index.add(candidate)
      perCategory.set(categoryId, (perCategory.get(categoryId) ?? 0) + 1)
      accepted++
    }
  }
  unlinkSync(filePath)
}

writeFileSync(bankPath, JSON.stringify(bank, null, 2) + '\n', 'utf8')

console.log('\n===== Summary =====')
console.log(`Accepted: ${accepted}   Rejected (duplicates): ${rejected}   Invalid: ${invalid}`)
for (const [cat, n] of [...perCategory.entries()].sort()) {
  console.log(`  ${cat}: +${n}`)
}
console.log(`Bank size: ${startingTotal} -> ${startingTotal + accepted} questions`)
