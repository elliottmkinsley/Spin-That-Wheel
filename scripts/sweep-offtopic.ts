/**
 * One-off cleanup: Jeopardy pun categories (e.g. "RIVERS" full of people
 * named River) can slip showbiz/sports clues into fact categories. Move any
 * question in a nature/geo/science/food category that clearly references
 * entertainment or sports into the general-knowledge grab-bag.
 *
 * Run with: npx tsx scripts/sweep-offtopic.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const BANK = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data', 'questions.json')

const SWEEP_CATEGORIES = new Set([
  'mountains-rivers',
  'ocean',
  'weather',
  'space',
  'animals',
  'dinosaurs',
  'capital-cities',
  'flags-countries',
  'us-states',
  'landmarks',
  'geography',
  'chemistry',
  'math',
  'human-body',
  'science',
  'food',
  'desserts',
  'junk-food',
  'cooking-kitchen',
  'inventions',
  'cars',
  'health-fitness',
])

const OFFTOPIC =
  /\b(oscar|academy award|actor|actress|sitcom|grammy|billboard|box office|broadway|movie|film|album|hit single|hit song|rapper|the beatles|nba|nfl|super bowl|touchdown|quarterback|world series|home run|heisman|wimbledon)\b/i

interface Raw {
  q: string
  a: string
  d: string
}
interface Cat {
  id: string
  name: string
  emoji: string
  questions: Raw[]
}

const bank = JSON.parse(readFileSync(BANK, 'utf8')) as { categories: Cat[] }
const general = bank.categories.find((c) => c.id === 'general-knowledge')!

let moved = 0
for (const cat of bank.categories) {
  if (!SWEEP_CATEGORIES.has(cat.id)) continue
  const keep: Raw[] = []
  for (const q of cat.questions) {
    if (OFFTOPIC.test(q.q)) {
      general.questions.push(q)
      moved++
      if (moved <= 15) console.log(`[${cat.id}] -> general: "${q.q.slice(0, 90)}"`)
    } else {
      keep.push(q)
    }
  }
  cat.questions = keep
}

writeFileSync(BANK, JSON.stringify(bank, null, 1) + '\n', 'utf8')
console.log(`\nMoved ${moved} off-topic questions to general-knowledge`)
console.log(`general-knowledge now has ${general.questions.length} questions`)
