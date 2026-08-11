/**
 * Downloads the OpenTriviaQA dump (github.com/uberspot/OpenTriviaQA, ~44k
 * questions) and converts it into scripts/candidates/opentriviaqa.json.
 *
 * Questions are keyword-routed into our categories with a per-category cap so
 * thin categories fill up while oversized ones stay put. Difficulty is
 * estimated from question/answer length since the dump has no tags.
 *
 * Run with: npx tsx scripts/fetch-opentriviaqa.ts
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeText } from './dedup'

type Difficulty = 'easy' | 'medium' | 'hard'

interface RawQuestion {
  q: string
  a: string
  d: Difficulty
}

const BASE = 'https://raw.githubusercontent.com/uberspot/OpenTriviaQA/master/categories'

/**
 * Gap-fill mode: only collect for categories still short of the 2x goal.
 * Values are max candidates to gather (gap + buffer for dedup rejects).
 */
const GAP_TARGETS: Record<string, number> = {
  'video-games': 1450,
  'world-cultures': 800,
  '2000s-throwback': 600,
  'anime-manga': 280,
  '90s-throwback': 280,
  'wizarding-world': 90,
  'star-wars': 90,
  'hobbies-crafts': 80,
  riddles: 60,
  '80s-throwback': 30,
}

type Rule = [RegExp, string]

/** Per dump file: keyword routing rules (first match wins) and a fallback. */
const ROUTING: Record<string, { rules: Rule[]; fallback: string }> = {
  animals: {
    rules: [
      [/shark|whale|dolphin|octopus|jellyfish|coral|crab|squid|seal\b|sea |ocean|fish/i, 'ocean'],
      [/dinosaur|t-?rex|jurassic|prehistoric/i, 'dinosaurs'],
    ],
    fallback: 'animals',
  },
  'brain-teasers': {
    rules: [
      [/\bmath|number|digit|count|sum\b|equal|multiply|divide/i, 'math'],
      [/\bword\b|letter|spell|anagram|vowel|alphabet/i, 'words'],
    ],
    fallback: 'riddles',
  },
  celebrities: {
    rules: [
      [/president|senator|governor/i, 'famous-people'],
      [/\bband\b|singer|album|song|rapper|grammy/i, 'pop-music'],
    ],
    fallback: 'celebrities',
  },
  entertainment: {
    rules: [
      [/harry potter|hogwarts|dumbledore/i, 'wizarding-world'],
      [/star wars|jedi|skywalker|darth/i, 'star-wars'],
      [/disney|pixar/i, 'disney'],
      [/superman|batman|spider-?man|marvel|x-men|superhero|comic/i, 'superheroes'],
      [/board game|monopoly|scrabble|chess|checkers|clue\b/i, 'board-games'],
      [/cartoon|animated series|anime/i, 'cartoons'],
      [/musical|broadway|theatre|theater|opera/i, 'musicals-theatre'],
      [/horror|scary|halloween/i, 'horror'],
      [/\btv\b|television|sitcom|series/i, 'tv-shows'],
      [/song|band|album|singer|hit single/i, 'pop-music'],
      [/video game|nintendo|playstation|xbox|arcade/i, 'video-games'],
      [/toy\b|doll\b|lego/i, 'toys'],
    ],
    fallback: 'movies',
  },
  'for-kids': {
    rules: [
      [/animal|dog\b|cat\b|bird|lion|bear\b/i, 'animals'],
      [/disney|mickey|princess/i, 'disney'],
      [/cartoon|looney|scooby/i, 'cartoons'],
      [/candy|dessert|ice cream|chocolate|cookie/i, 'desserts'],
      [/food|pizza|fruit|vegetable/i, 'food'],
      [/toy|game\b|lego/i, 'toys'],
      [/dinosaur/i, 'dinosaurs'],
      [/space|planet|moon|star\b/i, 'space'],
      [/color|letter|word|rhyme/i, 'words'],
      [/holiday|christmas|easter|santa/i, 'holidays'],
    ],
    fallback: 'general-knowledge',
  },
  general: {
    rules: [
      [/cook|recipe|baking|kitchen|chef|ingredient/i, 'cooking-kitchen'],
      [/food|drink|fruit|cheese|bread|coffee|tea\b|wine|beer/i, 'food'],
      [/candy|chocolate|dessert|cake|cookie/i, 'desserts'],
      [/brand|company|logo|corporation/i, 'brands'],
      [/money|dollar|currency|bank|stock|econom/i, 'money-business'],
      [/holiday|christmas|thanksgiving|halloween|easter/i, 'holidays'],
      [/fashion|clothing|dress|shoe|designer/i, 'fashion'],
      [/health|diet|vitamin|exercise|muscle/i, 'health-fitness'],
      [/invent|patent/i, 'inventions'],
      [/car\b|cars\b|automobile|engine|motorcycle/i, 'cars'],
      [/animal|bird|insect|mammal/i, 'animals'],
      [/word\b|language|phrase|slang|latin/i, 'words'],
      [/flag\b/i, 'flags-countries'],
      [/weather|hurricane|tornado|climate/i, 'weather'],
    ],
    fallback: 'general-knowledge',
  },
  geography: {
    rules: [
      [/capital/i, 'capital-cities'],
      [/river|mountain|lake\b|desert|volcano|waterfall|peak\b|canyon/i, 'mountains-rivers'],
      [/flag/i, 'flags-countries'],
      [/\bstate\b|u\.?s\.?a?\b.*state|american state/i, 'us-states'],
      [/ocean|sea\b|island|reef|coast/i, 'ocean'],
      [/landmark|tower|statue|bridge|palace|cathedral|pyramid/i, 'landmarks'],
    ],
    fallback: 'geography',
  },
  history: {
    rules: [
      [/ancient|rome|roman|egypt|greek|greece|maya|aztec|inca|mesopotamia|babylon|pharaoh/i, 'ancient-civilizations'],
      [/king\b|queen\b|emperor|monarch|royal|tsar|czar/i, 'royals'],
      [/president/i, 'presidents'],
      [/prime minister|dictator|chancellor|leader/i, 'world-leaders'],
      [/war\b|battle|army|soldier|revolution/i, 'history'],
    ],
    fallback: 'history',
  },
  hobbies: {
    rules: [
      [/cook|baking|recipe|kitchen/i, 'cooking-kitchen'],
      [/board game|chess|monopoly|scrabble|poker|card game|bridge\b/i, 'board-games'],
      [/photo|knit|sew|garden|paint|craft|collect|origami|pottery/i, 'hobbies-crafts'],
      [/fish(ing)?|hunt|camp|hik/i, 'hobbies-crafts'],
    ],
    fallback: 'hobbies-crafts',
  },
  humanities: {
    rules: [
      [/ancient|rome|roman|egypt|greek|philosopher/i, 'ancient-civilizations'],
      [/novel|author|book|poet|writer|literature/i, 'books-authors'],
      [/paint|sculpt|artist|museum/i, 'art-literature'],
      [/language|word|latin|grammar/i, 'words'],
    ],
    fallback: 'art-literature',
  },
  literature: {
    rules: [
      [/harry potter|hogwarts|rowling/i, 'wizarding-world'],
      [/tolkien|hobbit|narnia|dragon|fantasy|game of thrones/i, 'fantasy'],
      [/sherlock|mystery|detective|christie|crime novel/i, 'crime-detectives'],
      [/poem|poet\b|poetry/i, 'art-literature'],
    ],
    fallback: 'books-authors',
  },
  movies: {
    rules: [
      [/harry potter|hogwarts/i, 'wizarding-world'],
      [/star wars|jedi|skywalker|darth|death star/i, 'star-wars'],
      [/horror|scream|nightmare|halloween|exorcist|zombie/i, 'horror'],
      [/disney|pixar|animated/i, 'disney'],
      [/superman|batman|spider-?man|marvel|avengers|x-men/i, 'superheroes'],
      [/sci-?fi|alien|terminator|matrix|blade runner|space odyssey/i, 'sci-fi'],
      [/198\d/i, '80s-throwback'],
      [/199\d/i, '90s-throwback'],
      [/200\d/i, '2000s-throwback'],
    ],
    fallback: 'movies',
  },
  music: {
    rules: [
      [/beatles|elvis|rolling stones|led zeppelin|pink floyd|hendrix|queen\b|bob dylan/i, 'music-legends'],
      [/musical|broadway|opera|theatre|theater/i, 'musicals-theatre'],
      [/198\d/i, '80s-throwback'],
      [/199\d/i, '90s-throwback'],
      [/200\d/i, '2000s-throwback'],
      [/classical|symphony|composer|mozart|beethoven|bach/i, 'music-legends'],
    ],
    fallback: 'pop-music',
  },
  newest: {
    rules: [
      [/movie|film|actor|actress/i, 'movies'],
      [/song|band|album|singer/i, 'pop-music'],
      [/\btv\b|television|series/i, 'tv-shows'],
      [/game\b|nintendo|playstation|xbox/i, 'video-games'],
      [/sport|team\b|championship/i, 'sports'],
    ],
    fallback: 'general-knowledge',
  },
  people: {
    rules: [
      [/president/i, 'presidents'],
      [/king\b|queen\b|prince|princess|royal/i, 'royals'],
      [/actor|actress|celebrit|star\b|hollywood/i, 'celebrities'],
      [/scientist|physicist|chemist|einstein|newton|inventor/i, 'famous-people'],
      [/author|writer|novelist|poet/i, 'books-authors'],
      [/prime minister|leader|politician|dictator/i, 'world-leaders'],
    ],
    fallback: 'famous-people',
  },
  'religion-faith': {
    rules: [
      [/zeus|thor|odin|greek god|norse|mytholog|goddess/i, 'mythology'],
      [/christmas|easter|hanukkah|ramadan|diwali|holiday/i, 'holidays'],
    ],
    fallback: 'religion-beliefs',
  },
  'science-technology': {
    rules: [
      [/element|chemical|periodic|atom\b|molecule|compound|acid\b/i, 'chemistry'],
      [/planet|galaxy|nasa|astronaut|solar system|comet|asteroid|nebula|orbit/i, 'space'],
      [/\bbone|organ\b|blood|brain|heart|muscle|dna|body|disease|cell\b/i, 'human-body'],
      [/dinosaur|fossil|prehistoric/i, 'dinosaurs'],
      [/weather|storm|hurricane|tornado|climate|cloud/i, 'weather'],
      [/invent|patent/i, 'inventions'],
      [/computer|internet|software|robot|smartphone|website/i, 'tech'],
      [/math|geometry|algebra|equation|number theory/i, 'math'],
      [/ocean|marine|sea\b/i, 'ocean'],
    ],
    fallback: 'science',
  },
  sports: {
    rules: [
      [/nba|basketball/i, 'basketball'],
      [/nfl|super bowl|quarterback|touchdown|american football/i, 'american-football'],
      [/soccer|fifa|world cup|premier league|uefa/i, 'soccer'],
      [/olympic/i, 'olympics'],
    ],
    fallback: 'sports',
  },
  television: {
    rules: [
      [/cartoon|animated|simpsons|anime/i, 'cartoons'],
      [/star trek|sci-?fi|twilight zone|x-files/i, 'sci-fi'],
      [/198\d/i, '80s-throwback'],
      [/199\d/i, '90s-throwback'],
      [/200\d/i, '2000s-throwback'],
    ],
    fallback: 'tv-shows',
  },
  'video-games': {
    rules: [
      [/mario|zelda|pac-?man|donkey kong|atari|arcade|sega/i, 'video-games'],
    ],
    fallback: 'video-games',
  },
  world: {
    rules: [
      [/capital/i, 'capital-cities'],
      [/flag/i, 'flags-countries'],
      [/religion|church|temple|mosque|buddhis|hindu|islam/i, 'religion-beliefs'],
      [/river|mountain|lake\b|desert/i, 'mountains-rivers'],
      [/food|cuisine|dish\b/i, 'food'],
      [/language|speak/i, 'words'],
    ],
    fallback: 'world-cultures',
  },
}

interface Parsed {
  question: string
  answer: string
  choices: string[]
}

function parseDumpFile(text: string): Parsed[] {
  const out: Parsed[] = []
  const blocks = text.split(/\r?\n\r?\n/)
  for (const block of blocks) {
    const lines = block.split(/\r?\n/)
    let question = ''
    let answer = ''
    const choices: string[] = []
    let inQuestion = false
    for (const line of lines) {
      if (line.startsWith('#Q ')) {
        question = line.slice(3).trim()
        inQuestion = true
      } else if (line.startsWith('^ ')) {
        answer = line.slice(2).trim()
        inQuestion = false
      } else if (/^[A-D] /.test(line)) {
        choices.push(line.slice(2).trim())
        inQuestion = false
      } else if (inQuestion && line.trim()) {
        question += ' ' + line.trim()
      }
    }
    if (question && answer) out.push({ question, answer, choices })
  }
  return out
}

function estimateDifficulty(q: string, a: string, source: string): Difficulty {
  if (source === 'for-kids') return 'easy'
  if (q.length > 140 || a.length > 28) return 'hard'
  if (q.length < 75 && a.length <= 14) return 'easy'
  return 'medium'
}

function cleanText(s: string): string {
  return s.replace(/\s+/g, ' ').replace(/``|''/g, '"').trim()
}

function convert(p: Parsed, source: string): RawQuestion | null {
  let q = cleanText(p.question)
  const a = cleanText(p.answer)
  if (q.length < 15 || q.length > 200 || a.length < 1 || a.length > 60) return null
  // Skip mangled encodings and screaming-caps entries.
  if (/[^\x20-\x7E'\u2018\u2019\u201C\u201D&éèáàíóúñüö-]/.test(q + a)) return null
  const letters = q.replace(/[^a-zA-Z]/g, '')
  const upper = q.replace(/[^A-Z]/g, '')
  if (letters.length > 20 && upper.length / letters.length > 0.6) return null
  if (!/\?$/.test(q)) {
    // Many dump entries are fill-in-the-blank statements; keep only questions.
    if (!/^(name|give|identify)/i.test(q)) return null
  }
  if (/which of (the following|these)|of the following/i.test(q)) {
    if (p.choices.length < 2) return null
    q = `${q} Options: ${p.choices.join(', ')}`
    if (q.length > 300) return null
  }
  return { q, a, d: estimateDifficulty(q, a, source) }
}

async function main() {
  const bankPath = join(dirname(fileURLToPath(import.meta.url)), '../src/data/questions.json')
  const bank = JSON.parse(readFileSync(bankPath, 'utf8'))
  const counts = new Map<string, number>()
  const existingNorms = new Set<string>()
  for (const cat of bank.categories) {
    counts.set(cat.id, cat.questions.length)
    for (const q of cat.questions) existingNorms.add(normalizeText(q.q))
  }

  const out: Record<string, RawQuestion[]> = {}
  const roomFor = (cat: string) =>
    (GAP_TARGETS[cat] ?? 0) - (out[cat]?.length ?? 0)

  let total = 0
  let dropped = 0
  for (const [source, routing] of Object.entries(ROUTING)) {
    const res = await fetch(`${BASE}/${source}`)
    if (!res.ok) {
      console.log(`SKIP ${source}: http ${res.status}`)
      continue
    }
    const parsed = parseDumpFile(await res.text())
    let kept = 0
    for (const p of parsed) {
      const converted = convert(p, source)
      if (!converted) continue
      // Skip questions already in the bank so cap slots go to new material.
      if (existingNorms.has(normalizeText(converted.q))) continue
      let target: string | null = null
      for (const [pattern, cat] of routing.rules) {
        if (pattern.test(converted.q)) {
          target = cat
          break
        }
      }
      target ??= routing.fallback
      if (roomFor(target) <= 0) {
        // Primary target full: try the fallback, otherwise drop for evenness.
        if (target !== routing.fallback && roomFor(routing.fallback) > 0) {
          target = routing.fallback
        } else {
          dropped++
          continue
        }
      }
      ;(out[target] ??= []).push(converted)
      kept++
      total++
    }
    console.log(`[${source}] parsed ${parsed.length}, kept ${kept} (running total ${total})`)
  }

  const dir = join(dirname(fileURLToPath(import.meta.url)), 'candidates')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'opentriviaqa.json'), JSON.stringify(out, null, 1) + '\n', 'utf8')
  console.log(`\nDONE: wrote ${total} questions (${dropped} dropped by caps)`)
}

main().catch((err) => {
  console.error('FAILED:', err)
  process.exit(1)
})
