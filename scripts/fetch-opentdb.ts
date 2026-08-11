/**
 * Bulk-downloads the entire Open Trivia DB question bank and converts it into
 * candidate files for the ingestion pipeline (scripts/candidates/opentdb.json).
 *
 * Uses a session token so the API never serves the same question twice, and
 * respects the 1-request-per-5-seconds rate limit. Takes ~10 minutes.
 *
 * Run with: npx tsx scripts/fetch-opentdb.ts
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

/** OpenTDB category id -> our category id */
const CATEGORY_MAP: Record<number, string> = {
  9: 'general-knowledge',
  10: 'art-literature',
  11: 'movies',
  12: 'pop-music',
  13: 'musicals-theatre',
  14: 'tv-shows',
  15: 'video-games',
  16: 'board-games',
  17: 'science',
  18: 'tech',
  19: 'math',
  20: 'mythology',
  21: 'sports',
  22: 'geography',
  23: 'history',
  24: 'world-leaders',
  25: 'art-literature',
  26: 'famous-people',
  27: 'animals',
  28: 'cars',
  29: 'superheroes',
  31: 'anime-manga',
  32: 'cartoons',
  // 30 (Gadgets) folded into tech below
  30: 'tech',
}

const RATE_LIMIT_MS = 5300

let lastFetchAt = 0
async function throttledJson(url: string): Promise<any> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const wait = lastFetchAt + RATE_LIMIT_MS - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    lastFetchAt = Date.now()
    try {
      const res = await fetch(url)
      if (res.status === 429) {
        console.log('  429, backing off...')
        await new Promise((r) => setTimeout(r, 8000))
        continue
      }
      if (!res.ok) throw new Error(`http ${res.status}`)
      return await res.json()
    } catch (err) {
      console.log(`  fetch error (${(err as Error).message}), retrying...`)
      await new Promise((r) => setTimeout(r, 8000))
    }
  }
  throw new Error(`giving up on ${url}`)
}

function dec(s: string): string {
  return decodeURIComponent(s).trim()
}

/** Convert an OpenTDB result into our question format, or null if unusable. */
function convert(r: any): RawQuestion | null {
  const text = dec(r.question)
  const answer = dec(r.correct_answer)
  const difficulty = r.difficulty as Difficulty
  if (!text || !answer || text.length < 12 || text.length > 220 || answer.length > 90) return null
  if (!['easy', 'medium', 'hard'].includes(difficulty)) return null

  if (r.type === 'boolean') {
    const stripped = text.replace(/^true or false[:.,]?\s*/i, '')
    return { q: `True or false: ${stripped}`, a: answer, d: difficulty }
  }

  // "Which of the following..." questions are unanswerable without options,
  // so append the shuffled choices to the question text.
  const needsOptions = /which of (the following|these)|of the following/i.test(text)
  if (needsOptions) {
    const options = [answer, ...(r.incorrect_answers ?? []).map(dec)]
    for (let i = options.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[options[i], options[j]] = [options[j], options[i]]
    }
    const q = `${text} Options: ${options.join(', ')}`
    if (q.length > 300) return null
    return { q, a: answer, d: difficulty }
  }

  return { q: text, a: answer, d: difficulty }
}

async function main() {
  const out: Record<string, RawQuestion[]> = {}
  let total = 0

  console.log('Requesting session token...')
  const tokenData = await throttledJson('https://opentdb.com/api_token.php?command=request')
  const token: string = tokenData.token

  for (const [openTdbId, ourCategory] of Object.entries(CATEGORY_MAP)) {
    const countData = await throttledJson(`https://opentdb.com/api_count.php?category=${openTdbId}`)
    const available: number = countData.category_question_count?.total_question_count ?? 0
    console.log(`[category ${openTdbId} -> ${ourCategory}] ${available} questions available`)

    let remaining = available
    while (remaining > 0) {
      const amount = Math.min(50, remaining)
      const data = await throttledJson(
        `https://opentdb.com/api.php?amount=${amount}&category=${openTdbId}&encode=url3986&token=${token}`,
      )
      if (data.response_code === 4 || data.response_code === 1) {
        console.log(`  exhausted (code ${data.response_code})`)
        break
      }
      if (data.response_code !== 0) {
        console.log(`  unexpected code ${data.response_code}, skipping category`)
        break
      }
      const questions: RawQuestion[] = []
      for (const r of data.results) {
        const converted = convert(r)
        if (converted) questions.push(converted)
      }
      ;(out[ourCategory] ??= []).push(...questions)
      total += questions.length
      remaining -= data.results.length
      console.log(`  +${questions.length} (running total ${total})`)
    }
  }

  const dir = join(dirname(fileURLToPath(import.meta.url)), 'candidates')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'opentdb.json'), JSON.stringify(out, null, 1) + '\n', 'utf8')
  console.log(`\nDONE: wrote ${total} questions to scripts/candidates/opentdb.json`)
}

main().catch((err) => {
  console.error('FAILED:', err)
  process.exit(1)
})
