/**
 * Bulk-downloads questions from The Trivia API (the-trivia-api.com, free for
 * non-commercial use) into scripts/candidates/triviaapi.json.
 *
 * The API returns random samples with no session token, so we keep requesting
 * per category/difficulty and stop once new-question yield dries up.
 *
 * Run with: npx tsx scripts/fetch-triviaapi.ts
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

type Difficulty = 'easy' | 'medium' | 'hard'

interface RawQuestion {
  q: string
  a: string
  d: Difficulty
}

/** Trivia API category -> our category id */
const CATEGORY_MAP: Record<string, string> = {
  arts_and_literature: 'art-literature',
  film_and_tv: 'movies',
  food_and_drink: 'food',
  general_knowledge: 'general-knowledge',
  geography: 'geography',
  history: 'history',
  music: 'pop-music',
  science: 'science',
  society_and_culture: 'world-cultures',
  sport_and_leisure: 'sports',
}

const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard']
const SLEEP_MS = 1100
// Stop a category/difficulty after this many consecutive low-yield requests.
const STALE_LIMIT = 4

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function convert(item: any): RawQuestion | null {
  const text: string = (item.question?.text ?? '').trim()
  const answer: string = (item.correctAnswer ?? '').trim()
  const difficulty = item.difficulty as Difficulty
  if (!text || !answer || text.length < 12 || text.length > 220 || answer.length > 90) return null
  if (!DIFFICULTIES.includes(difficulty)) return null
  if (/which of (the following|these)|of the following/i.test(text)) return null
  return { q: text, a: answer, d: difficulty }
}

async function main() {
  const out: Record<string, RawQuestion[]> = {}
  const seen = new Set<string>()
  let total = 0

  for (const [apiCategory, ourCategory] of Object.entries(CATEGORY_MAP)) {
    for (const difficulty of DIFFICULTIES) {
      let stale = 0
      let fetched = 0
      while (stale < STALE_LIMIT) {
        await sleep(SLEEP_MS)
        let items: any[]
        try {
          const res = await fetch(
            `https://the-trivia-api.com/v2/questions?limit=50&categories=${apiCategory}&difficulties=${difficulty}`,
          )
          if (res.status === 429) {
            console.log('  429, backing off 15s...')
            await sleep(15000)
            continue
          }
          if (!res.ok) throw new Error(`http ${res.status}`)
          items = await res.json()
        } catch (err) {
          console.log(`  fetch error (${(err as Error).message}), retrying...`)
          await sleep(8000)
          stale++
          continue
        }

        let added = 0
        for (const item of items) {
          const id: string = item.id ?? item.question?.text
          if (seen.has(id)) continue
          seen.add(id)
          const converted = convert(item)
          if (!converted) continue
          ;(out[ourCategory] ??= []).push(converted)
          added++
        }
        total += added
        fetched += added
        stale = added < 4 ? stale + 1 : 0
      }
      console.log(`[${apiCategory}/${difficulty} -> ${ourCategory}] +${fetched} (running total ${total})`)
    }
  }

  const dir = join(dirname(fileURLToPath(import.meta.url)), 'candidates')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'triviaapi.json'), JSON.stringify(out, null, 1) + '\n', 'utf8')
  console.log(`\nDONE: wrote ${total} questions to scripts/candidates/triviaapi.json`)
}

main().catch((err) => {
  console.error('FAILED:', err)
  process.exit(1)
})
