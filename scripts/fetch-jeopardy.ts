/**
 * Convert the Jeopardy clue dataset (jwolle1/jeopardy_clue_dataset, ~538k
 * clues from Seasons 1-41) into candidate questions.
 *
 * Expects the extracted TSV at:
 *   scripts/jeopardy/jeopardy_dataset_seasons_1-41/combined_season1-41.tsv
 *
 * Clues are routed to our categories using the Jeopardy category title and
 * clue text. Anything that doesn't match goes into `general-knowledge` as a
 * random grab-bag. Wordplay categories (anagrams, rhymes, "before & after")
 * and media clues (audio/video/pictures) are skipped because they don't work
 * read aloud. Output: scripts/candidates/jeopardy.json
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { normalizeText } from './dedup'

type Difficulty = 'easy' | 'medium' | 'hard'
interface RawQuestion {
  q: string
  a: string
  d: Difficulty
}

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const TSV = path.join(
  __dirname,
  'jeopardy',
  'jeopardy_dataset_seasons_1-41',
  'combined_season1-41.tsv',
)
const BANK = path.join(__dirname, '..', 'src', 'data', 'questions.json')
const OUT = path.join(__dirname, 'candidates', 'jeopardy.json')

/**
 * Gap-fill mode (pass 2): after the initial 68k-clue import, only collect
 * for categories still short of the "at least doubled" goal. Values are max
 * candidates to gather (gap + buffer for dedup rejects). Categories not
 * listed get nothing.
 */
const GAP_TARGETS: Record<string, number> = {
  'video-games': 800,
  '2000s-throwback': 600,
  '90s-throwback': 280,
  'anime-manga': 260,
  'wizarding-world': 90,
  'star-wars': 90,
  'hobbies-crafts': 60,
  riddles: 40,
}

/** Categories whose gimmick doesn't survive being read aloud. */
export const DENY_CATEGORY =
  /"|BEFORE & AFTER|BEFORE AND AFTER|ANAGRAM|RHYME|SPELL|CROSSWORD|HOMOPHONE|HIDDEN|SCRAMBLE|COMMON BOND|IN COMMON|STARTS WITH|START WITH|ENDS? (WITH|IN)|ADD A |DROP A |MISSING|SOUNDS LIKE|ALSO A |ALLITERAT|\d-LETTER|LETTER PERFECT|POTENT POTABLES ONLY KIDDING NEVER|JEOPORTMANTEAU|STUPID ANSWERS|SAY THE|FILL IN THE|QUASI|GOES BOTH WAYS|FIRST & LAST|LAST & FIRST/i

/** Clues that reference something you can't see/hear in a phone game. */
export const DENY_CLUE =
  /seen here|heard here|shown here|pictured|depicted|this clue|clue crew|the following|audio|video|monitor|on screen|onscreen|<a |https?:|www\.|\.jpg|\.png|\.mp[34]/i

export interface Rule {
  re: RegExp
  cat: string
}

// Order matters: first match wins. Matched against the Jeopardy category
// title (uppercase in the dataset).
export const CATEGORY_RULES: Rule[] = [
  { re: /HARRY POTTER|HOGWARTS/i, cat: 'wizarding-world' },
  { re: /STAR WARS/i, cat: 'star-wars' },
  { re: /STAR TREK|SCI-?FI|SCIENCE FICTION/i, cat: 'sci-fi' },
  { re: /ANIME|MANGA/i, cat: 'anime-manga' },
  { re: /CARTOON|ANIMAT|LOONEY|THE SIMPSONS/i, cat: 'cartoons' },
  { re: /VIDEO GAME|NINTENDO|ARCADE|XBOX|PLAYSTATION|POKEMON|POKÉMON|GAMING|GAMERS?|SUPER MARIO|ZELDA|SONIC THE HEDGEHOG|SEGA|MINECRAFT|FORTNITE|ATARI/i, cat: 'video-games' },
  { re: /STUDIO GHIBLI|MIYAZAKI|JAPANESE ANIMATION/i, cat: 'anime-manga' },
  { re: /BOARD GAME|CHESS|MONOPOLY|CARD GAME/i, cat: 'board-games' },
  { re: /\bTOYS?\b|DOLLS/i, cat: 'toys' },
  { re: /SUPERHERO|COMIC BOOK|MARVEL|DC COMICS|SUPERMAN|BATMAN|SPIDER-MAN|X-MEN/i, cat: 'superheroes' },
  { re: /DISNEY|PIXAR|MUPPET/i, cat: 'disney' },
  { re: /HORROR|SCARY|STEPHEN KING|VAMPIRE|ZOMBIE/i, cat: 'horror' },
  { re: /MUSICAL|BROADWAY|THEATRE|THEATER|OPERA|SONDHEIM/i, cat: 'musicals-theatre' },
  { re: /OSCAR|ACADEMY AWARD|MOVIE|FILM|CINEMA|ACTORS|ACTRESSES|BOX OFFICE|SILVER SCREEN|AT THE MOVIES|DIRECTORS/i, cat: 'movies' },
  { re: /\bTV\b|TELEVISION|SITCOM|PRIME ?TIME|TALK SHOW|GAME SHOW|SOAP OPERA|EMMY/i, cat: 'tv-shows' },
  { re: /\bRAP\b|HIP-?HOP|POP MUSIC|POP STARS|SONGS?\b|SINGERS?|ALBUM|BILLBOARD|ONE-HIT|LYRICS|GRAMMY|TOP 40/i, cat: 'pop-music' },
  { re: /BEATLES|ELVIS|ROCK ?['&N]*ROLL|CLASSIC ROCK|COMPOSERS|CLASSICAL MUSIC|SYMPHON|JAZZ|MOTOWN|COUNTRY MUSIC/i, cat: 'music-legends' },
  { re: /MUSIC|MUSICIAN|INSTRUMENTS/i, cat: 'pop-music' },
  { re: /MYTHOLOG|GREEK GOD|NORSE|MYTHICAL|LEGENDS? OF|FOLKLORE/i, cat: 'mythology' },
  { re: /BIBLE|BIBLICAL|RELIGION|SAINTS|POPES?\b|CHURCH|ISLAM|JUDAISM|BUDDH|HINDU|SCRIPTURE|THEOLOG/i, cat: 'religion-beliefs' },
  { re: /DINOSAUR|PREHISTORIC|FOSSIL/i, cat: 'dinosaurs' },
  { re: /OCEAN|MARINE|SEA LIFE|UNDER THE SEA|\bFISH\b|SHARK|WHALE|CORAL/i, cat: 'ocean' },
  { re: /ANIMAL|MAMMAL|BIRDS?\b|\bDOGS?\b|\bCATS?\b|ZOOLOG|THE ZOO|INSECT|REPTILE|CREATURE|PETS?\b/i, cat: 'animals' },
  { re: /WEATHER|CLIMATE|STORM|HURRICANE|METEOROLOG/i, cat: 'weather' },
  { re: /SPACE|ASTRONOM|ASTRONAUT|PLANET|NASA|THE MOON|GALAX|SOLAR SYSTEM|CONSTELLATION/i, cat: 'space' },
  { re: /CHEMISTRY|ELEMENTS?\b|PERIODIC TABLE|CHEMICAL/i, cat: 'chemistry' },
  { re: /ANATOMY|THE BODY|HUMAN BODY|MEDICINE|MEDICAL|DISEASE|BONES|ORGANS|PHYSIOLOG/i, cat: 'human-body' },
  { re: /HEALTH|FITNESS|EXERCISE|NUTRITION|VITAMIN/i, cat: 'health-fitness' },
  { re: /MATH|NUMBERS?\b|GEOMETRY|ALGEBRA|CALCUL/i, cat: 'math' },
  { re: /INVENTION|INVENTORS?/i, cat: 'inventions' },
  { re: /SOCIAL MEDIA|TWITTER|FACEBOOK|INSTAGRAM|TIKTOK|YOUTUBE/i, cat: 'social-media' },
  { re: /INTERNET|WEBSITES?|\.COM|ONLINE|E-MAIL|EMAIL/i, cat: 'internet' },
  { re: /COMPUTER|TECHNOLOG|SOFTWARE|GADGET|\bAPPS?\b|ROBOTS?/i, cat: 'tech' },
  { re: /SCIENCE|PHYSICS|BIOLOG|BOTAN|GEOLOG|SCIENTISTS/i, cat: 'science' },
  { re: /CAPITALS?\b/i, cat: 'capital-cities' },
  { re: /FLAGS?\b/i, cat: 'flags-countries' },
  { re: /RIVERS?|LAKES?\b|MOUNTAINS?|DESERTS?\b|VOLCANO|WATERFALL/i, cat: 'mountains-rivers' },
  { re: /U\.?S\.? STATES?|50 STATES|STATE NICKNAME|STATE OF THE STATE|STATELY/i, cat: 'us-states' },
  { re: /LANDMARK|MONUMENT|BRIDGES|TOWERS|CATHEDRAL|CASTLES|MUSEUMS/i, cat: 'landmarks' },
  { re: /OLYMPI/i, cat: 'olympics' },
  { re: /BASKETBALL|\bNBA\b/i, cat: 'basketball' },
  { re: /FOOTBALL|\bNFL\b|SUPER BOWL/i, cat: 'american-football' },
  { re: /SOCCER|WORLD CUP/i, cat: 'soccer' },
  { re: /BASEBALL|HOCKEY|GOLF|TENNIS|SPORTS?\b|ATHLETES?|BOXING|NASCAR|WRESTL/i, cat: 'sports' },
  { re: /PRESIDENTS?|PRESIDENTIAL|WHITE HOUSE/i, cat: 'presidents' },
  { re: /ROYALS?\b|ROYALTY|KINGS?\b|QUEENS?\b|MONARCH|CROWN/i, cat: 'royals' },
  { re: /ANCIENT|ROMAN EMPIRE|ANCIENT ROME|EGYPT|ANCIENT GREECE|MESOPOTAMIA|AZTEC|MAYA\b|INCA\b/i, cat: 'ancient-civilizations' },
  { re: /WORLD LEADERS|POLITIC|GOVERNMENT|CONGRESS|SENATE|ELECTION|PRIME MINISTER|DICTATOR/i, cat: 'world-leaders' },
  { re: /\bWARS?\b|HISTOR|CENTURY|REVOLUTION|WWII|WORLD WAR|EXPLORERS|COLONIAL|MIDDLE AGES|RENAISSANCE/i, cat: 'history' },
  { re: /SHAKESPEARE|POET|LITERA|AUTHORS?|NOVELS?|BOOKS?\b|FICTION|WRITERS?|LIBRAR/i, cat: 'books-authors' },
  { re: /\bART\b|PAINTING|PAINTERS|SCULPT|ARTISTS?/i, cat: 'art-literature' },
  { re: /FAIRY TALES|FANTASY|TOLKIEN|DRAGONS|WIZARDS|LORD OF THE RINGS/i, cat: 'fantasy' },
  { re: /SHERLOCK|DETECTIVE|MYSTERY WRITERS|WHODUNIT|AGATHA CHRISTIE|TRUE CRIME|OUTLAWS|GANGSTER|\bFBI\b|CRIME\b/i, cat: 'crime-detectives' },
  { re: /UNSOLVED|UFO|PARANORMAL|GHOST|SUPERSTITION|CONSPIRACY/i, cat: 'mysteries' },
  { re: /COOKING|CHEFS?\b|CULINARY|KITCHEN|RECIPE|BAKING/i, cat: 'cooking-kitchen' },
  { re: /DESSERT|CANDY|CHOCOLATE|SWEETS|ICE CREAM|COOKIES|CAKES/i, cat: 'desserts' },
  { re: /SNACK|FAST FOOD|SODA|PIZZA|JUNK FOOD/i, cat: 'junk-food' },
  { re: /FOOD|CUISINE|EDIBLE|FRUITS?|VEGETABLES?|CHEESE|DRINKS?|COCKTAIL|WINE|BEER|BEVERAGE|COFFEE|\bTEA\b/i, cat: 'food' },
  { re: /FASHION|CLOTHES|CLOTHING|DESIGNERS|WARDROBE|SHOES|HATS\b/i, cat: 'fashion' },
  { re: /BRANDS?\b|LOGOS?\b|SLOGAN|ADVERTIS|MASCOT/i, cat: 'brands' },
  { re: /MONEY|BUSINESS|ECONOM|COMPANIES|CORPORAT|STOCK MARKET|CURRENC|BANKING|CEOS?\b/i, cat: 'money-business' },
  { re: /CELEBRIT|GOSSIP|HOLLYWOOD|TABLOID/i, cat: 'celebrities' },
  { re: /QUOTES?|QUOTATIONS?|FAMOUS WORDS|LAST WORDS|SAID IT/i, cat: 'famous-quotes' },
  { re: /SLANG|ABBREVIATION|ACRONYM|TEXTING/i, cat: 'slang-texting' },
  { re: /FAMOUS|NOTABLE NAMES|PEOPLE\b|BIOGRAPH|WHO AM I|NAMES IN THE NEWS/i, cat: 'famous-people' },
  { re: /WORDS?\b|LANGUAGE|VOCABULARY|GRAMMAR|LATIN|PHRASES?|IDIOM|DEFINITIONS|DICTIONAR|ETYMOLOG/i, cat: 'words' },
  { re: /HOLIDAYS?|CHRISTMAS|HALLOWEEN|THANKSGIVING|EASTER|NEW YEAR/i, cat: 'holidays' },
  { re: /HOBBIES|CRAFTS|COLLECTORS|GARDENING|KNITTING|PHOTOGRAPHY/i, cat: 'hobbies-crafts' },
  { re: /\bCARS?\b|AUTOMOBILE|MOTORCYCLE|AUTO RACING/i, cat: 'cars' },
  { re: /THE '80S|THE 80S|1980S/i, cat: '80s-throwback' },
  { re: /THE '90S|THE 90S|1990S/i, cat: '90s-throwback' },
  { re: /THE 2000S|Y2K|21ST CENTURY/i, cat: '2000s-throwback' },
  { re: /WORLD CULTURE|CUSTOMS|TRADITIONS|LANGUAGES OF|TRIBES|NATIVE AMERICAN/i, cat: 'world-cultures' },
  { re: /RIDDLE|BRAIN ?TEASER|PUZZLE|LOGIC/i, cat: 'riddles' },
  { re: /WEIRD|STRANGE|ODDITIES|BIZARRE|BELIEVE IT/i, cat: 'weird-facts' },
  { re: /GEOGRAPHY|COUNTRIES|NATIONS|AROUND THE WORLD|WORLD CITIES|EUROPE|AFRICA|\bASIA\b|CITIES|ISLANDS?|CONTINENT|BODIES OF WATER|MAPS\b/i, cat: 'geography' },
]

// Fallback: matched against the clue text itself when the category title
// didn't route anywhere.
export const TEXT_RULES: Rule[] = [
  { re: /capital (city )?of/i, cat: 'capital-cities' },
  { re: /\bflag\b/i, cat: 'flags-countries' },
  { re: /chemical (symbol|element)|atomic number|periodic table/i, cat: 'chemistry' },
  { re: /planet|galaxy|astronaut|NASA|solar system|constellation/i, cat: 'space' },
  { re: /U\.?S\.? president|president of the United States/i, cat: 'presidents' },
  { re: /Shakespeare|novelist|this author|this poet/i, cat: 'books-authors' },
  { re: /this painter|painted this|masterpiece/i, cat: 'art-literature' },
  { re: /dinosaur/i, cat: 'dinosaurs' },
  { re: /Olympic/i, cat: 'olympics' },
  { re: /Super Bowl|NFL/i, cat: 'american-football' },
  { re: /\bNBA\b/i, cat: 'basketball' },
  { re: /World Cup|soccer/i, cat: 'soccer' },
  { re: /this actor|this actress|this film|this movie|this director/i, cat: 'movies' },
  { re: /this song|this singer|this band|this album/i, cat: 'pop-music' },
  { re: /this king|this queen|this monarch/i, cat: 'royals' },
  { re: /this country|this continent|this city|this island/i, cat: 'geography' },
  { re: /this state\b/i, cat: 'us-states' },
  { re: /this river|this lake|this mountain/i, cat: 'mountains-rivers' },
  { re: /this animal|this bird|this mammal|this insect/i, cat: 'animals' },
  { re: /this god|this goddess|mythology/i, cat: 'mythology' },
  { re: /video game|Nintendo|PlayStation|Xbox|Pok[eé]mon|Mario|Zelda/i, cat: 'video-games' },
  { re: /\banime\b|\bmanga\b/i, cat: 'anime-manga' },
  { re: /Harry Potter|Hogwarts|Dumbledore|Voldemort/i, cat: 'wizarding-world' },
  { re: /Star Wars|Jedi|Skywalker|Darth/i, cat: 'star-wars' },
  // Dated clues make great throwback material; keep these rules last so
  // more specific routes win first.
  { re: /\b199\d\b/, cat: '90s-throwback' },
  { re: /\b200\d\b/, cat: '2000s-throwback' },
]

export function clean(text: string): string {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"')
    .replace(/\\/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function difficulty(round: string, value: number, airDate: string): Difficulty {
  if (round === '3') return 'hard'
  // Dollar values doubled on 2001-11-26; normalize old shows to the new scale.
  const doubled = airDate < '2001-11-26' ? value * 2 : value
  if (doubled <= 400) return 'easy'
  if (doubled <= 1200) return 'medium'
  return 'hard'
}

export function route(category: string, clue: string): string {
  for (const rule of CATEGORY_RULES) {
    if (rule.re.test(category)) return rule.cat
  }
  for (const rule of TEXT_RULES) {
    if (rule.re.test(clue)) return rule.cat
  }
  return 'general-knowledge'
}

/** Deterministic shuffle so re-runs produce the same candidate file. */
function seededShuffle<T>(arr: T[]): T[] {
  let s = 0x2f6e2b1
  const rand = () => {
    s = Math.imul(48271, s) % 0x7fffffff
    return (s & 0x7fffffff) / 0x7fffffff
  }
  const out = [...arr]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

function main() {
  const bank = JSON.parse(readFileSync(BANK, 'utf8')) as {
    categories: { id: string; questions: { q: string }[] }[]
  }
  const caps = new Map<string, number>(Object.entries(GAP_TARGETS))
  const existingNorms = new Set<string>()
  for (const cat of bank.categories) {
    for (const q of cat.questions) existingNorms.add(normalizeText(q.q))
  }

  const lines = readFileSync(TSV, 'utf8').split('\n')
  const header = lines[0].split('\t')
  const col = (name: string) => header.indexOf(name)
  const iRound = col('round')
  const iValue = col('clue_value')
  const iDD = col('daily_double_value')
  const iCat = col('category')
  const iClue = col('answer') // dataset uses Jeopardy terminology
  const iResp = col('question')
  const iDate = col('air_date')

  interface Parsed {
    q: string
    a: string
    d: Difficulty
    cat: string
  }
  const parsed: Parsed[] = []
  let denied = 0
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split('\t')
    if (cells.length < 8) continue
    const jCategory = cells[iCat]
    if (DENY_CATEGORY.test(jCategory)) {
      denied++
      continue
    }
    const clue = clean(cells[iClue])
    const resp = clean(cells[iResp])
    if (DENY_CLUE.test(clue)) {
      denied++
      continue
    }
    if (clue.length < 25 || clue.length > 200) continue
    if (resp.length < 1 || resp.length > 60) continue
    // Clues that lean on the category title don't work standalone.
    if (/^(these|this|it|its|it's|one of)\s*$/i.test(clue)) continue

    const value = Number(cells[iValue]) || Number(cells[iDD]) || 0
    parsed.push({
      q: clue,
      a: resp,
      d: difficulty(cells[iRound], value, cells[iDate]),
      cat: route(jCategory, clue),
    })
  }

  const counts = new Map<string, number>()
  const seen = new Set<string>()
  const out: Record<string, RawQuestion[]> = {}
  let kept = 0
  let skippedExisting = 0

  for (const p of seededShuffle(parsed)) {
    const cap = caps.get(p.cat) ?? 0
    if ((counts.get(p.cat) ?? 0) >= cap) continue
    const norm = normalizeText(p.q)
    if (existingNorms.has(norm)) {
      skippedExisting++
      continue
    }
    if (seen.has(norm)) continue
    seen.add(norm)
    if (!out[p.cat]) out[p.cat] = []
    out[p.cat].push({ q: p.q, a: p.a, d: p.d })
    counts.set(p.cat, (counts.get(p.cat) ?? 0) + 1)
    kept++
  }

  writeFileSync(OUT, JSON.stringify(out, null, 1))
  console.log(`Parsed ${parsed.length} usable clues (${denied} denied by filters)`)
  console.log(`Kept ${kept} after caps + exact pre-dedup (${skippedExisting} already in bank)`)
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1])
  for (const [cat, n] of sorted) console.log(`  ${cat}: ${n}`)
}

// Only runs when invoked directly, so other scripts can import the routing
// rules without kicking off a harvest.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
