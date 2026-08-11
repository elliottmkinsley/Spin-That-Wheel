/**
 * Generates questions from curated fact tables into
 * scripts/candidates/generated.json. Every answer is either computed (math)
 * or a well-established fact, so accuracy holds at scale.
 *
 * Run with: npx tsx scripts/generate-questions.ts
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

const out: Record<string, RawQuestion[]> = {}
function add(cat: string, q: string, a: string, d: Difficulty) {
  ;(out[cat] ??= []).push({ q, a, d })
}

// Deterministic RNG so re-runs produce the same questions.
let seed = 42
function rand(): number {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff
  return seed / 0x7fffffff
}

/* ---------------- US states: [state, capital, postal, big city] ---------------- */
const STATES: [string, string, string, string | null][] = [
  ['Alabama', 'Montgomery', 'AL', 'Birmingham'],
  ['Alaska', 'Juneau', 'AK', 'Anchorage'],
  ['Arizona', 'Phoenix', 'AZ', 'Tucson'],
  ['Arkansas', 'Little Rock', 'AR', null],
  ['California', 'Sacramento', 'CA', 'Los Angeles'],
  ['Colorado', 'Denver', 'CO', 'Colorado Springs'],
  ['Connecticut', 'Hartford', 'CT', 'New Haven'],
  ['Delaware', 'Dover', 'DE', 'Wilmington'],
  ['Florida', 'Tallahassee', 'FL', 'Miami'],
  ['Georgia', 'Atlanta', 'GA', 'Savannah'],
  ['Hawaii', 'Honolulu', 'HI', null],
  ['Idaho', 'Boise', 'ID', null],
  ['Illinois', 'Springfield', 'IL', 'Chicago'],
  ['Indiana', 'Indianapolis', 'IN', 'Fort Wayne'],
  ['Iowa', 'Des Moines', 'IA', null],
  ['Kansas', 'Topeka', 'KS', 'Wichita'],
  ['Kentucky', 'Frankfort', 'KY', 'Louisville'],
  ['Louisiana', 'Baton Rouge', 'LA', 'New Orleans'],
  ['Maine', 'Augusta', 'ME', 'Portland'],
  ['Maryland', 'Annapolis', 'MD', 'Baltimore'],
  ['Massachusetts', 'Boston', 'MA', 'Worcester'],
  ['Michigan', 'Lansing', 'MI', 'Detroit'],
  ['Minnesota', 'St. Paul', 'MN', 'Minneapolis'],
  ['Mississippi', 'Jackson', 'MS', null],
  ['Missouri', 'Jefferson City', 'MO', 'Kansas City'],
  ['Montana', 'Helena', 'MT', 'Billings'],
  ['Nebraska', 'Lincoln', 'NE', 'Omaha'],
  ['Nevada', 'Carson City', 'NV', 'Las Vegas'],
  ['New Hampshire', 'Concord', 'NH', 'Manchester'],
  ['New Jersey', 'Trenton', 'NJ', 'Newark'],
  ['New Mexico', 'Santa Fe', 'NM', 'Albuquerque'],
  ['New York', 'Albany', 'NY', 'New York City'],
  ['North Carolina', 'Raleigh', 'NC', 'Charlotte'],
  ['North Dakota', 'Bismarck', 'ND', 'Fargo'],
  ['Ohio', 'Columbus', 'OH', 'Cleveland'],
  ['Oklahoma', 'Oklahoma City', 'OK', 'Tulsa'],
  ['Oregon', 'Salem', 'OR', 'Portland'],
  ['Pennsylvania', 'Harrisburg', 'PA', 'Philadelphia'],
  ['Rhode Island', 'Providence', 'RI', null],
  ['South Carolina', 'Columbia', 'SC', 'Charleston'],
  ['South Dakota', 'Pierre', 'SD', 'Sioux Falls'],
  ['Tennessee', 'Nashville', 'TN', 'Memphis'],
  ['Texas', 'Austin', 'TX', 'Houston'],
  ['Utah', 'Salt Lake City', 'UT', null],
  ['Vermont', 'Montpelier', 'VT', 'Burlington'],
  ['Virginia', 'Richmond', 'VA', 'Virginia Beach'],
  ['Washington', 'Olympia', 'WA', 'Seattle'],
  ['West Virginia', 'Charleston', 'WV', null],
  ['Wisconsin', 'Madison', 'WI', 'Milwaukee'],
  ['Wyoming', 'Cheyenne', 'WY', null],
]
const STATE_NICKNAMES: [string, string][] = [
  ['Alaska', 'The Last Frontier'],
  ['Arizona', 'The Grand Canyon State'],
  ['California', 'The Golden State'],
  ['Colorado', 'The Centennial State'],
  ['Florida', 'The Sunshine State'],
  ['Georgia', 'The Peach State'],
  ['Hawaii', 'The Aloha State'],
  ['Illinois', 'The Prairie State'],
  ['Kansas', 'The Sunflower State'],
  ['Kentucky', 'The Bluegrass State'],
  ['Louisiana', 'The Pelican State'],
  ['Michigan', 'The Wolverine State'],
  ['Missouri', 'The Show-Me State'],
  ['Montana', 'Big Sky Country'],
  ['Nevada', 'The Silver State'],
  ['New Hampshire', 'The Granite State'],
  ['New Jersey', 'The Garden State'],
  ['New Mexico', 'The Land of Enchantment'],
  ['New York', 'The Empire State'],
  ['North Carolina', 'The Tar Heel State'],
  ['Ohio', 'The Buckeye State'],
  ['Pennsylvania', 'The Keystone State'],
  ['Texas', 'The Lone Star State'],
  ['Utah', 'The Beehive State'],
  ['Wisconsin', "America's Dairyland"],
]
for (const [state, capital, postal, city] of STATES) {
  add('us-states', `What is the capital of ${state}?`, capital, 'medium')
  add('us-states', `What US state uses the postal abbreviation ${postal}?`, state, 'easy')
  if (city) add('us-states', `${city} is a major city in which US state?`, state, 'easy')
}
for (const [state, nickname] of STATE_NICKNAMES) {
  add('us-states', `Which US state is nicknamed "${nickname}"?`, state, 'medium')
}

/* ---------------- Capital cities: [country, capital, difficulty] ---------------- */
const CAPITALS: [string, string, Difficulty][] = [
  ['France', 'Paris', 'easy'], ['Japan', 'Tokyo', 'easy'], ['Italy', 'Rome', 'easy'],
  ['Spain', 'Madrid', 'easy'], ['Germany', 'Berlin', 'easy'], ['Russia', 'Moscow', 'easy'],
  ['China', 'Beijing', 'easy'], ['Egypt', 'Cairo', 'easy'], ['Greece', 'Athens', 'easy'],
  ['Mexico', 'Mexico City', 'easy'], ['England', 'London', 'easy'], ['Ireland', 'Dublin', 'easy'],
  ['Portugal', 'Lisbon', 'medium'], ['Austria', 'Vienna', 'medium'], ['Poland', 'Warsaw', 'medium'],
  ['Norway', 'Oslo', 'medium'], ['Sweden', 'Stockholm', 'medium'], ['Finland', 'Helsinki', 'medium'],
  ['Denmark', 'Copenhagen', 'medium'], ['Netherlands', 'Amsterdam', 'medium'],
  ['Belgium', 'Brussels', 'medium'], ['Switzerland', 'Bern', 'hard'],
  ['Canada', 'Ottawa', 'medium'], ['Australia', 'Canberra', 'medium'],
  ['New Zealand', 'Wellington', 'medium'], ['Brazil', 'Brasília', 'medium'],
  ['Argentina', 'Buenos Aires', 'medium'], ['Chile', 'Santiago', 'medium'],
  ['Peru', 'Lima', 'medium'], ['Colombia', 'Bogotá', 'medium'],
  ['Cuba', 'Havana', 'medium'], ['Jamaica', 'Kingston', 'medium'],
  ['India', 'New Delhi', 'easy'], ['South Korea', 'Seoul', 'easy'],
  ['Thailand', 'Bangkok', 'medium'], ['Vietnam', 'Hanoi', 'medium'],
  ['Philippines', 'Manila', 'medium'], ['Indonesia', 'Jakarta', 'medium'],
  ['Malaysia', 'Kuala Lumpur', 'medium'], ['Turkey', 'Ankara', 'hard'],
  ['Iran', 'Tehran', 'medium'], ['Iraq', 'Baghdad', 'medium'],
  ['Israel', 'Jerusalem', 'medium'], ['Saudi Arabia', 'Riyadh', 'medium'],
  ['United Arab Emirates', 'Abu Dhabi', 'hard'], ['Qatar', 'Doha', 'hard'],
  ['South Africa', 'Pretoria', 'hard'], ['Kenya', 'Nairobi', 'medium'],
  ['Nigeria', 'Abuja', 'hard'], ['Ethiopia', 'Addis Ababa', 'hard'],
  ['Morocco', 'Rabat', 'hard'], ['Ghana', 'Accra', 'hard'],
  ['Ukraine', 'Kyiv', 'medium'], ['Czech Republic', 'Prague', 'medium'],
  ['Hungary', 'Budapest', 'medium'], ['Romania', 'Bucharest', 'hard'],
  ['Croatia', 'Zagreb', 'hard'], ['Serbia', 'Belgrade', 'hard'],
  ['Iceland', 'Reykjavík', 'medium'], ['Scotland', 'Edinburgh', 'medium'],
  ['Wales', 'Cardiff', 'medium'], ['Mongolia', 'Ulaanbaatar', 'hard'],
  ['Nepal', 'Kathmandu', 'medium'], ['Pakistan', 'Islamabad', 'hard'],
  ['Bangladesh', 'Dhaka', 'hard'], ['Afghanistan', 'Kabul', 'medium'],
  ['Venezuela', 'Caracas', 'hard'], ['Ecuador', 'Quito', 'hard'],
  ['Bolivia', 'La Paz', 'hard'], ['Uruguay', 'Montevideo', 'hard'],
  ['Panama', 'Panama City', 'easy'], ['Costa Rica', 'San José', 'hard'],
  ['Singapore', 'Singapore', 'easy'], ['Cambodia', 'Phnom Penh', 'hard'],
  ['Myanmar', 'Naypyidaw', 'hard'], ['Sri Lanka', 'Sri Jayawardenepura Kotte', 'hard'],
  ['Kazakhstan', 'Astana', 'hard'], ['Uzbekistan', 'Tashkent', 'hard'],
  ['Algeria', 'Algiers', 'hard'], ['Tunisia', 'Tunis', 'hard'],
  ['Libya', 'Tripoli', 'hard'], ['Sudan', 'Khartoum', 'hard'],
  ['Tanzania', 'Dodoma', 'hard'], ['Uganda', 'Kampala', 'hard'],
  ['Zimbabwe', 'Harare', 'hard'], ['Zambia', 'Lusaka', 'hard'],
  ['Senegal', 'Dakar', 'hard'], ['Ivory Coast', 'Yamoussoukro', 'hard'],
  ['Cameroon', 'Yaoundé', 'hard'], ['Angola', 'Luanda', 'hard'],
  ['Bulgaria', 'Sofia', 'hard'], ['Slovakia', 'Bratislava', 'hard'],
  ['Slovenia', 'Ljubljana', 'hard'], ['Lithuania', 'Vilnius', 'hard'],
  ['Latvia', 'Riga', 'hard'], ['Estonia', 'Tallinn', 'hard'],
  ['Belarus', 'Minsk', 'hard'], ['Georgia (the country)', 'Tbilisi', 'hard'],
  ['Armenia', 'Yerevan', 'hard'], ['Azerbaijan', 'Baku', 'hard'],
  ['Jordan', 'Amman', 'hard'], ['Lebanon', 'Beirut', 'medium'],
  ['Kuwait', 'Kuwait City', 'medium'], ['Oman', 'Muscat', 'hard'],
  ['Fiji', 'Suva', 'hard'], ['Madagascar', 'Antananarivo', 'hard'],
]
for (const [country, capital, d] of CAPITALS) {
  add('capital-cities', `What is the capital of ${country}?`, capital, d)
  if (rand() < 0.45) {
    add('capital-cities', `${capital} is the capital of which country?`, country.replace(' (the country)', ''), d)
  }
}

/* ---------------- Flags ---------------- */
const FLAG_FACTS: [string, string, Difficulty][] = [
  ['Which country\'s flag is a red circle on a white background?', 'Japan', 'easy'],
  ['Which country\'s flag features a red maple leaf?', 'Canada', 'easy'],
  ['Which country\'s flag has stars and stripes?', 'The United States', 'easy'],
  ['How many stars are on the US flag?', '50', 'easy'],
  ['How many stripes are on the US flag?', '13', 'medium'],
  ['Which country\'s flag is the only non-rectangular national flag?', 'Nepal', 'hard'],
  ['Which two countries have square national flags?', 'Switzerland and Vatican City', 'hard'],
  ['What three colors make up the French flag?', 'Blue, white, and red', 'easy'],
  ['What three colors make up the Italian flag?', 'Green, white, and red', 'easy'],
  ['What three colors make up the German flag?', 'Black, red, and gold', 'medium'],
  ['Which country\'s flag shows the Southern Cross as four red stars alongside a Union Jack?', 'New Zealand', 'hard'],
  ['What is the flag of the United Kingdom commonly called?', 'The Union Jack', 'easy'],
  ['Which country\'s flag says "Ordem e Progresso"?', 'Brazil', 'medium'],
  ['Which country\'s flag features a golden eagle eating a snake on a cactus?', 'Mexico', 'medium'],
  ['Which country\'s flag features a cedar tree?', 'Lebanon', 'medium'],
  ['Which country\'s flag features a dragon?', 'Bhutan', 'hard'],
  ['Which country\'s flag features an AK-47 rifle?', 'Mozambique', 'hard'],
  ['Which country\'s flag features a two-headed eagle on a red background?', 'Albania', 'hard'],
  ['What color is the cross on the Swiss flag?', 'White (on red)', 'easy'],
  ['What color is the cross on the Swedish flag?', 'Yellow (on blue)', 'medium'],
  ['Which Scandinavian country\'s flag is red with a white cross?', 'Denmark', 'medium'],
  ['What is the study of flags called?', 'Vexillology', 'hard'],
  ['Which country\'s flag features a white star and crescent on red?', 'Turkey', 'medium'],
  ['Which country\'s flag is plain green with no other design (until 2011)?', 'Libya', 'hard'],
  ['How many stars are on the flag of China?', 'Five', 'medium'],
  ['How many stars are on the European Union flag?', '12', 'medium'],
  ['Which country\'s flag features the Star of David?', 'Israel', 'easy'],
  ['What shape is on the flag of India\'s center?', 'A wheel (the Ashoka Chakra)', 'medium'],
  ['Which country\'s flag features a trident?', 'Barbados', 'hard'],
  ['What bird appears on the flag of Uganda?', 'The grey crowned crane', 'hard'],
  ['Which country\'s flag has the most colors, featuring an emblem with a quetzal bird?', 'Guatemala', 'hard'],
  ['What color are the stars on the Australian flag?', 'White', 'medium'],
  ['Which country flies a flag with a yin-yang style red and blue circle?', 'South Korea', 'medium'],
  ['Which country\'s flag shows a map of the island in gold?', 'Cyprus', 'hard'],
  ['What do the 27 stars on Brazil\'s flag represent?', 'Its states (and federal district)', 'hard'],
  ['Which African country\'s flag features a black star in the center?', 'Ghana', 'hard'],
  ['Which pirate flag shows a skull and crossbones?', 'The Jolly Roger', 'easy'],
  ['What does a white flag traditionally signal?', 'Surrender (truce)', 'easy'],
  ['What does a checkered flag mean in racing?', 'The race is finished', 'easy'],
  ['Which country\'s flag features a white crescent and star on a green field?', 'Pakistan', 'hard'],
]
for (const [q, a, d] of FLAG_FACTS) add('flags-countries', q, a, d)

/* ---------------- Chemistry: [element, symbol, atomic number] ---------------- */
const ELEMENTS: [string, string, number][] = [
  ['Hydrogen', 'H', 1], ['Helium', 'He', 2], ['Lithium', 'Li', 3], ['Beryllium', 'Be', 4],
  ['Boron', 'B', 5], ['Carbon', 'C', 6], ['Nitrogen', 'N', 7], ['Oxygen', 'O', 8],
  ['Fluorine', 'F', 9], ['Neon', 'Ne', 10], ['Sodium', 'Na', 11], ['Magnesium', 'Mg', 12],
  ['Aluminum', 'Al', 13], ['Silicon', 'Si', 14], ['Phosphorus', 'P', 15], ['Sulfur', 'S', 16],
  ['Chlorine', 'Cl', 17], ['Argon', 'Ar', 18], ['Potassium', 'K', 19], ['Calcium', 'Ca', 20],
  ['Titanium', 'Ti', 22], ['Chromium', 'Cr', 24], ['Manganese', 'Mn', 25], ['Iron', 'Fe', 26],
  ['Cobalt', 'Co', 27], ['Nickel', 'Ni', 28], ['Copper', 'Cu', 29], ['Zinc', 'Zn', 30],
  ['Arsenic', 'As', 33], ['Bromine', 'Br', 35], ['Krypton', 'Kr', 36], ['Silver', 'Ag', 47],
  ['Tin', 'Sn', 50], ['Iodine', 'I', 53], ['Xenon', 'Xe', 54], ['Barium', 'Ba', 56],
  ['Tungsten', 'W', 74], ['Platinum', 'Pt', 78], ['Gold', 'Au', 79], ['Mercury', 'Hg', 80],
  ['Lead', 'Pb', 82], ['Radon', 'Rn', 86], ['Radium', 'Ra', 88], ['Uranium', 'U', 92],
  ['Plutonium', 'Pu', 94],
]
const TRICKY_SYMBOLS = new Set(['Na', 'K', 'Fe', 'Cu', 'Ag', 'Sn', 'W', 'Au', 'Hg', 'Pb', 'Sb'])
for (const [name, symbol, num] of ELEMENTS) {
  const d: Difficulty = TRICKY_SYMBOLS.has(symbol) ? 'medium' : num <= 20 ? 'easy' : 'medium'
  add('chemistry', `What element has the chemical symbol ${symbol}?`, name, d)
  if (rand() < 0.6) add('chemistry', `What is the chemical symbol for ${name.toLowerCase()}?`, symbol, d)
  if (num <= 20 || rand() < 0.3) {
    add('chemistry', `What is the atomic number of ${name.toLowerCase()}?`, String(num), num <= 10 ? 'medium' : 'hard')
  }
}

/* ---------------- Math (computed) ---------------- */
const seen = new Set<string>()
let made = 0
while (made < 55) {
  const a = 6 + Math.floor(rand() * 14)
  const b = 6 + Math.floor(rand() * 14)
  const key = [Math.min(a, b), Math.max(a, b)].join('x')
  if (seen.has(key)) continue
  seen.add(key)
  add('math', `What is ${a} × ${b}?`, String(a * b), a * b > 150 ? 'medium' : 'easy')
  made++
}
made = 0
while (made < 30) {
  const a = 100 + Math.floor(rand() * 800)
  const b = 100 + Math.floor(rand() * 800)
  const key = `${a}+${b}`
  if (seen.has(key)) continue
  seen.add(key)
  add('math', `What is ${a} + ${b}?`, String(a + b), 'easy')
  made++
}
for (let n = 11; n <= 25; n++) {
  add('math', `What is ${n} squared?`, String(n * n), n <= 15 ? 'easy' : 'medium')
}
function toRoman(num: number): string {
  const table: [number, string][] = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
    [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ]
  let result = ''
  for (const [value, numeral] of table) {
    while (num >= value) {
      result += numeral
      num -= value
    }
  }
  return result
}
const ROMAN_NUMBERS = [4, 9, 14, 19, 24, 40, 44, 49, 90, 99, 400, 444, 500, 888, 900, 1000, 1492, 1776, 1969, 2024]
for (const n of ROMAN_NUMBERS) {
  add('math', `What is ${n} in Roman numerals?`, toRoman(n), n < 50 ? 'easy' : n < 500 ? 'medium' : 'hard')
  add('math', `What number is the Roman numeral ${toRoman(n)}?`, String(n), n < 50 ? 'easy' : n < 500 ? 'medium' : 'hard')
}
const PCT: [number, number][] = [
  [10, 50], [10, 250], [20, 45], [25, 80], [25, 200], [50, 68], [50, 320], [75, 40],
  [75, 200], [20, 300], [30, 90], [40, 150], [60, 50], [80, 25], [90, 200], [15, 200],
  [5, 400], [35, 200], [45, 200], [70, 300],
]
for (const [pct, of_] of PCT) {
  add('math', `What is ${pct}% of ${of_}?`, String((pct * of_) / 100), 'medium')
}
const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47]
for (let i = 0; i < PRIMES.length - 1; i++) {
  if (rand() < 0.6) add('math', `What is the next prime number after ${PRIMES[i]}?`, String(PRIMES[i + 1]), 'medium')
}
const CUBES = [2, 3, 4, 5, 6, 10]
for (const n of CUBES) add('math', `What is ${n} cubed?`, String(n * n * n), n <= 4 ? 'easy' : 'medium')

/* ---------------- Slang & texting ---------------- */
const ABBREVIATIONS: [string, string, Difficulty][] = [
  ['LOL', 'Laugh out loud', 'easy'], ['BRB', 'Be right back', 'easy'],
  ['OMG', 'Oh my god', 'easy'], ['IDK', "I don't know", 'easy'],
  ['TBH', 'To be honest', 'easy'], ['FYI', 'For your information', 'easy'],
  ['ASAP', 'As soon as possible', 'easy'], ['DIY', 'Do it yourself', 'easy'],
  ['BFF', 'Best friends forever', 'easy'], ['JK', 'Just kidding', 'easy'],
  ['TTYL', 'Talk to you later', 'easy'], ['SMH', 'Shaking my head', 'medium'],
  ['FOMO', 'Fear of missing out', 'medium'], ['GOAT', 'Greatest of all time', 'easy'],
  ['IMO', 'In my opinion', 'medium'], ['NVM', 'Never mind', 'easy'],
  ['IRL', 'In real life', 'medium'], ['DM', 'Direct message', 'easy'],
  ['AKA', 'Also known as', 'easy'], ['ETA', 'Estimated time of arrival', 'medium'],
  ['TLDR', "Too long; didn't read", 'medium'], ['YOLO', 'You only live once', 'easy'],
  ['ICYMI', 'In case you missed it', 'hard'], ['HMU', 'Hit me up', 'medium'],
  ['WYD', 'What you doing?', 'medium'], ['ILY', 'I love you', 'easy'],
  ['IYKYK', 'If you know, you know', 'hard'], ['NGL', 'Not gonna lie', 'medium'],
  ['IKR', 'I know, right?', 'medium'], ['OFC', 'Of course', 'medium'],
  ['POV', 'Point of view', 'medium'], ['FR', 'For real', 'medium'],
  ['OOTD', 'Outfit of the day', 'hard'], ['TBT', 'Throwback Thursday', 'medium'],
  ['FTW', 'For the win', 'medium'], ['GG', 'Good game', 'easy'],
  ['AFK', 'Away from keyboard', 'medium'], ['LMK', 'Let me know', 'medium'],
  ['BTW', 'By the way', 'easy'], ['OTP', 'One true pairing', 'hard'],
  ['RSVP', "Répondez s'il vous plaît (please respond)", 'medium'],
  ['PS', 'Postscript', 'medium'], ['VIP', 'Very important person', 'easy'],
  ['FAQ', 'Frequently asked questions', 'easy'], ['CC', 'Carbon copy', 'hard'],
]
for (const [abbr, meaning, d] of ABBREVIATIONS) {
  add('slang-texting', `What does "${abbr}" stand for?`, meaning, d)
}
const SLANG: [string, string, Difficulty][] = [
  ['ghosting', 'Suddenly cutting off all communication with someone', 'easy'],
  ['salty', 'Being bitter or upset about something', 'easy'],
  ['flex', 'To show off', 'easy'],
  ['cap', 'A lie (saying "no cap" means no lie)', 'medium'],
  ['sus', 'Suspicious', 'easy'],
  ['stan', 'An obsessive fan', 'medium'],
  ['tea', 'Gossip', 'easy'],
  ['throwing shade', 'Subtly insulting someone', 'medium'],
  ['slay', 'To do something exceptionally well', 'easy'],
  ['bet', 'Okay / agreed', 'medium'],
  ['mid', 'Mediocre or average', 'medium'],
  ['rizz', 'Charisma, especially in flirting', 'medium'],
  ['simp', 'Someone who does way too much for a person they like', 'medium'],
  ['vibe check', 'Assessing someone\'s mood or energy', 'medium'],
  ['touch grass', 'Go outside and get off the internet', 'medium'],
  ['ratio', 'When a reply gets more likes than the original post', 'hard'],
  ['NPC', 'Someone who acts like they have no independent thoughts', 'hard'],
  ['main character energy', 'Acting like the star of your own story', 'medium'],
  ['gaslighting', 'Manipulating someone into doubting their own reality', 'medium'],
  ['cheugy', 'Out of date or trying too hard', 'hard'],
  ['bussin', 'Extremely good (usually food)', 'medium'],
  ['drip', 'A stylish outfit', 'medium'],
  ['glow up', 'A dramatic improvement in appearance or confidence', 'easy'],
  ['lowkey', 'Slightly or secretly', 'easy'],
  ['highkey', 'Openly or very much', 'medium'],
  ['snack', 'An attractive person', 'medium'],
  ['karen', 'An entitled, demanding middle-aged woman', 'easy'],
  ['boomer', 'An out-of-touch older person', 'easy'],
  ['clout', 'Fame or influence, especially online', 'medium'],
  ['finsta', 'A fake or secret Instagram account', 'hard'],
  ['doomscrolling', 'Endlessly scrolling through negative news', 'medium'],
  ['catfish', 'Someone pretending to be a different person online', 'easy'],
  ['thirst trap', 'A photo posted to attract attention', 'medium'],
  ['dogwater', 'Really bad (gaming slang)', 'hard'],
  ['sweat', 'An overly competitive gamer', 'hard'],
  ['smurf', 'An experienced gamer playing on a beginner account', 'hard'],
]
for (const [term, meaning, d] of SLANG) {
  add('slang-texting', `In slang, what does "${term}" mean?`, meaning, d)
}

/* ---------------- Famous quotes ---------------- */
const QUOTES: [string, string, Difficulty][] = [
  ['I have a dream', 'Martin Luther King Jr.', 'easy'],
  ["That's one small step for man, one giant leap for mankind", 'Neil Armstrong', 'easy'],
  ['I think, therefore I am', 'René Descartes', 'medium'],
  ['Ask not what your country can do for you — ask what you can do for your country', 'John F. Kennedy', 'medium'],
  ['The only thing we have to fear is fear itself', 'Franklin D. Roosevelt', 'medium'],
  ['Float like a butterfly, sting like a bee', 'Muhammad Ali', 'easy'],
  ['Genius is one percent inspiration and ninety-nine percent perspiration', 'Thomas Edison', 'medium'],
  ['Knowledge is power', 'Francis Bacon', 'hard'],
  ['I came, I saw, I conquered', 'Julius Caesar', 'medium'],
  ['Give me liberty, or give me death', 'Patrick Henry', 'hard'],
  ['Speak softly and carry a big stick', 'Theodore Roosevelt', 'hard'],
  ['The ballot is stronger than the bullet', 'Abraham Lincoln', 'hard'],
  ['Imagination is more important than knowledge', 'Albert Einstein', 'medium'],
  ['Be the change you wish to see in the world', 'Mahatma Gandhi (attributed)', 'medium'],
  ['If they don\'t give you a seat at the table, bring a folding chair', 'Shirley Chisholm', 'hard'],
]
for (const [quote, who, d] of QUOTES) {
  add('famous-quotes', `Who said: "${quote}"?`, who, d)
}
const MOVIE_QUOTES: [string, string, Difficulty][] = [
  ['May the Force be with you', 'Star Wars', 'easy'],
  ["I'll be back", 'The Terminator', 'easy'],
  ["Here's looking at you, kid", 'Casablanca', 'medium'],
  ["You can't handle the truth!", 'A Few Good Men', 'medium'],
  ['Life is like a box of chocolates', 'Forrest Gump', 'easy'],
  ["I'm the king of the world!", 'Titanic', 'easy'],
  ['Why so serious?', 'The Dark Knight', 'medium'],
  ['To infinity and beyond!', 'Toy Story', 'easy'],
  ["Houston, we have a problem", 'Apollo 13', 'medium'],
  ['I see dead people', 'The Sixth Sense', 'easy'],
  ["You're gonna need a bigger boat", 'Jaws', 'medium'],
  ['Say hello to my little friend!', 'Scarface', 'medium'],
  ['E.T. phone home', 'E.T. the Extra-Terrestrial', 'easy'],
  ["There's no place like home", 'The Wizard of Oz', 'easy'],
  ['My precious', 'The Lord of the Rings', 'easy'],
  ['Just keep swimming', 'Finding Nemo', 'easy'],
  ['Hakuna matata', 'The Lion King', 'easy'],
  ["I am your father", 'Star Wars: The Empire Strikes Back', 'easy'],
  ['Bond. James Bond', 'James Bond (Dr. No)', 'easy'],
  ["Frankly, my dear, I don't give a damn", 'Gone with the Wind', 'medium'],
  ['Nobody puts Baby in a corner', 'Dirty Dancing', 'medium'],
  ["You talkin' to me?", 'Taxi Driver', 'medium'],
  ['I feel the need — the need for speed!', 'Top Gun', 'medium'],
  ["Keep your friends close, but your enemies closer", 'The Godfather Part II', 'medium'],
  ['Wax on, wax off', 'The Karate Kid', 'medium'],
  ["They may take our lives, but they'll never take our freedom!", 'Braveheart', 'medium'],
  ['I volunteer as tribute!', 'The Hunger Games', 'easy'],
  ["Why don't you make like a tree and get out of here?", 'Back to the Future', 'hard'],
  ['Inconceivable!', 'The Princess Bride', 'medium'],
  ['You shall not pass!', 'The Lord of the Rings', 'easy'],
  ["Toto, I've a feeling we're not in Kansas anymore", 'The Wizard of Oz', 'medium'],
  ['Yippee-ki-yay', 'Die Hard', 'medium'],
  ["Here's Johnny!", 'The Shining', 'medium'],
  ['Run, Forrest, run!', 'Forrest Gump', 'easy'],
  ['Great Scott!', 'Back to the Future', 'medium'],
  ["It's alive! It's alive!", 'Frankenstein', 'medium'],
  ['I am Groot', 'Guardians of the Galaxy', 'easy'],
  ['Avengers, assemble!', 'Avengers: Endgame', 'easy'],
  ['This is Sparta!', '300', 'medium'],
  ["I'm walking here!", 'Midnight Cowboy', 'hard'],
  ['You had me at hello', 'Jerry Maguire', 'medium'],
  ['I drink your milkshake!', 'There Will Be Blood', 'hard'],
  ["Nobody's perfect", 'Some Like It Hot', 'hard'],
  ['I love the smell of napalm in the morning', 'Apocalypse Now', 'hard'],
  ['Shaken, not stirred', 'James Bond (Goldfinger)', 'easy'],
]
for (const [quote, movie, d] of MOVIE_QUOTES) {
  add('famous-quotes', `Which movie features the line: "${quote}"?`, movie, d)
}

/* ---------------- Landmarks ---------------- */
const LANDMARKS: [string, string, Difficulty][] = [
  ['the Eiffel Tower', 'Paris, France', 'easy'], ['Big Ben', 'London, England', 'easy'],
  ['the Colosseum', 'Rome, Italy', 'easy'], ['the Taj Mahal', 'Agra, India', 'medium'],
  ['Machu Picchu', 'Peru', 'medium'], ['Christ the Redeemer', 'Rio de Janeiro, Brazil', 'easy'],
  ['the Golden Gate Bridge', 'San Francisco, USA', 'easy'], ['the Sydney Opera House', 'Sydney, Australia', 'easy'],
  ['the Burj Khalifa', 'Dubai, UAE', 'medium'], ['Petra', 'Jordan', 'hard'],
  ['Angkor Wat', 'Cambodia', 'hard'], ['Chichén Itzá', 'Mexico', 'medium'],
  ['the Statue of Liberty', 'New York City, USA', 'easy'], ['Mount Rushmore', 'South Dakota, USA', 'medium'],
  ['Stonehenge', 'England', 'easy'], ['the Acropolis', 'Athens, Greece', 'medium'],
  ['the Sagrada Família', 'Barcelona, Spain', 'medium'], ['Neuschwanstein Castle', 'Bavaria, Germany', 'hard'],
  ['the Great Wall', 'China', 'easy'], ['the Great Pyramids', 'Giza, Egypt', 'easy'],
  ['the Leaning Tower', 'Pisa, Italy', 'easy'], ['the Kremlin', 'Moscow, Russia', 'medium'],
  ['the Brandenburg Gate', 'Berlin, Germany', 'medium'], ['the Space Needle', 'Seattle, USA', 'medium'],
  ['the Gateway Arch', 'St. Louis, USA', 'medium'], ['the CN Tower', 'Toronto, Canada', 'medium'],
  ['the Louvre', 'Paris, France', 'easy'], ['the Hagia Sophia', 'Istanbul, Turkey', 'hard'],
  ['the Blue Mosque', 'Istanbul, Turkey', 'hard'], ['the Forbidden City', 'Beijing, China', 'medium'],
  ['Table Mountain', 'Cape Town, South Africa', 'hard'], ['the Hollywood Sign', 'Los Angeles, USA', 'easy'],
  ['Buckingham Palace', 'London, England', 'easy'], ['the Palace of Versailles', 'France', 'medium'],
  ['the Trevi Fountain', 'Rome, Italy', 'medium'], ['St. Basil\'s Cathedral', 'Moscow, Russia', 'medium'],
  ['the Alhambra', 'Granada, Spain', 'hard'], ['Edinburgh Castle', 'Edinburgh, Scotland', 'medium'],
  ['the Tower Bridge', 'London, England', 'easy'], ['Wat Pho (the reclining Buddha temple)', 'Bangkok, Thailand', 'hard'],
]
for (const [landmark, place, d] of LANDMARKS) {
  add('landmarks', `In which city or country is ${landmark}?`, place, d)
}

/* ---------------- Brands: slogans and mascots ---------------- */
const SLOGANS: [string, string, Difficulty][] = [
  ['Just Do It', 'Nike', 'easy'], ["I'm Lovin' It", "McDonald's", 'easy'],
  ['Think Different', 'Apple', 'medium'], ["Because You're Worth It", "L'Oréal", 'medium'],
  ["Finger Lickin' Good", 'KFC', 'easy'], ['Red Bull Gives You Wings', 'Red Bull', 'easy'],
  ['Have a Break, Have a...', 'KitKat', 'easy'], ['Eat Fresh', 'Subway', 'medium'],
  ['Save Money. Live Better', 'Walmart', 'medium'], ['The Ultimate Driving Machine', 'BMW', 'medium'],
  ['Melts in Your Mouth, Not in Your Hands', "M&M's", 'easy'], ['Snap! Crackle! Pop!', 'Rice Krispies', 'medium'],
  ["America Runs on Dunkin'", "Dunkin' Donuts", 'medium'], ['Taste the Rainbow', 'Skittles', 'easy'],
  ['The Quicker Picker Upper', 'Bounty', 'medium'], ['Can You Hear Me Now?', 'Verizon', 'medium'],
  ["It Keeps Going and Going", 'Energizer', 'medium'], ['Open Happiness', 'Coca-Cola', 'medium'],
  ['Impossible Is Nothing', 'Adidas', 'medium'], ['Belong Anywhere', 'Airbnb', 'hard'],
  ["What's in Your Wallet?", 'Capital One', 'medium'], ['15 Minutes Could Save You 15% or More', 'GEICO', 'medium'],
  ['Think Outside the Bun', 'Taco Bell', 'medium'], ['Maybe She\'s Born With It', 'Maybelline', 'medium'],
  ['The Best a Man Can Get', 'Gillette', 'medium'], ['Breakfast of Champions', 'Wheaties', 'hard'],
  ["They're Grrreat!", 'Frosted Flakes', 'easy'], ['Once You Pop, You Can\'t Stop', 'Pringles', 'easy'],
  ['Betcha Can\'t Eat Just One', "Lay's", 'medium'], ['Where\'s the Beef?', "Wendy's", 'hard'],
]
for (const [slogan, brand, d] of SLOGANS) {
  add('brands', `Which brand uses the slogan "${slogan}"?`, brand, d)
}
const MASCOTS: [string, string, Difficulty][] = [
  ['Tony the Tiger', 'Frosted Flakes', 'easy'], ['a gecko with a British accent', 'GEICO', 'easy'],
  ['the Michelin Man', 'Michelin', 'medium'], ['Ronald McDonald', "McDonald's", 'easy'],
  ['Colonel Sanders', 'KFC', 'easy'], ['a pink drumming bunny', 'Energizer', 'medium'],
  ['Mr. Peanut', 'Planters', 'medium'], ['the Jolly Green Giant', 'Green Giant', 'medium'],
  ['Chester Cheetah', 'Cheetos', 'easy'], ['the Pillsbury Doughboy', 'Pillsbury', 'medium'],
  ['Cap\'n Crunch', 'Cap\'n Crunch cereal (Quaker Oats)', 'easy'], ['Toucan Sam', 'Froot Loops', 'medium'],
  ['the Aflac Duck', 'Aflac', 'medium'], ['Flo the saleswoman', 'Progressive', 'medium'],
  ['the Kool-Aid Man', 'Kool-Aid', 'easy'], ['Julio the dog on a red logo... a red dog silhouette', 'Red Dog? — skip', 'hard'],
]
for (const [mascot, brand, d] of MASCOTS) {
  if (brand.includes('skip')) continue
  add('brands', `${mascot[0].toUpperCase() + mascot.slice(1)} is the mascot of which brand?`, brand, d)
}

/* ---------------- Dinosaurs ---------------- */
const DINOS: [string, string, Difficulty][] = [
  ['Tyrannosaurus rex', 'tyrant lizard king', 'medium'],
  ['Triceratops', 'three-horned face', 'medium'],
  ['Velociraptor', 'swift thief', 'medium'],
  ['Stegosaurus', 'roofed lizard', 'hard'],
  ['Brachiosaurus', 'arm lizard', 'hard'],
  ['Ankylosaurus', 'fused lizard', 'hard'],
  ['Pteranodon', 'toothless wing', 'hard'],
]
for (const [dino, meaning, d] of DINOS) {
  add('dinosaurs', `What does the name ${dino} mean?`, meaning, d)
}
const DINO_FACTS: [string, string, Difficulty][] = [
  ['Which famous dinosaur had tiny arms and a massive bite?', 'Tyrannosaurus rex', 'easy'],
  ['Which dinosaur had three horns and a bony frill?', 'Triceratops', 'easy'],
  ['Which dinosaur had plates along its back and a spiked tail?', 'Stegosaurus', 'easy'],
  ['What are the spikes on a Stegosaurus tail called?', 'The thagomizer', 'hard'],
  ['Were Velociraptors actually the size shown in Jurassic Park?', 'No — they were about turkey-sized', 'medium'],
  ['Which long-necked dinosaur group includes Brontosaurus and Diplodocus?', 'Sauropods', 'medium'],
  ['What is the largest dinosaur ever discovered?', 'Argentinosaurus (or Patagotitan)', 'hard'],
  ['In which period did T. rex live: Triassic, Jurassic, or Cretaceous?', 'Cretaceous', 'medium'],
  ['What likely caused the dinosaurs\' extinction 66 million years ago?', 'An asteroid impact', 'easy'],
  ['Where did the dinosaur-killing asteroid strike?', 'The Yucatán Peninsula, Mexico (Chicxulub crater)', 'hard'],
  ['Which modern animals are dinosaurs\' closest living descendants?', 'Birds', 'medium'],
  ['Which flying reptiles lived alongside dinosaurs but weren\'t dinosaurs?', 'Pterosaurs', 'medium'],
  ['Which swimming reptiles from that era also weren\'t dinosaurs?', 'Plesiosaurs (and mosasaurs, ichthyosaurs)', 'hard'],
  ['What does the word "dinosaur" mean?', 'Terrible lizard', 'medium'],
  ['Who coined the word "dinosaur" in 1842?', 'Richard Owen', 'hard'],
  ['Which dinosaur is famous for a large sail on its back and swimming ability?', 'Spinosaurus', 'medium'],
  ['Which armored dinosaur had a club tail?', 'Ankylosaurus', 'medium'],
  ['Which dinosaur name was retired then officially brought back in 2015?', 'Brontosaurus', 'hard'],
  ['What do scientists study to learn about dinosaurs?', 'Fossils', 'easy'],
  ['What is a person who studies dinosaurs called?', 'A paleontologist', 'easy'],
  ['Which duck-billed dinosaurs could number in huge herds?', 'Hadrosaurs', 'hard'],
  ['Which small feathered dinosaur is a famous "first bird" fossil?', 'Archaeopteryx', 'hard'],
  ['Roughly how long ago did dinosaurs first appear?', 'About 230-240 million years ago', 'hard'],
  ['Which dinosaur had a thick dome skull for headbutting?', 'Pachycephalosaurus', 'hard'],
  ['Which horned dinosaur\'s name means "spiked lizard"?', 'Styracosaurus', 'hard'],
  ['What was likely the top speed advantage of Compsognathus, one of the smallest dinosaurs?', 'It was fast — about the size of a chicken', 'hard'],
  ['Which dinosaur in Jurassic Park spits venom (with no fossil evidence)?', 'Dilophosaurus', 'medium'],
  ['T. rex fossils are mostly found on which continent?', 'North America', 'medium'],
  ['What color were dinosaurs?', 'Mostly unknown — some fossils preserve pigment hints', 'hard'],
  ['Which era is called the "Age of Dinosaurs"?', 'The Mesozoic Era', 'medium'],
]
for (const [q, a, d] of DINO_FACTS) add('dinosaurs', q, a, d)

/* ---------------- Inventions ---------------- */
const INVENTIONS: [string, string, Difficulty][] = [
  ['the telephone', 'Alexander Graham Bell', 'easy'],
  ['the practical light bulb', 'Thomas Edison', 'easy'],
  ['the printing press', 'Johannes Gutenberg', 'medium'],
  ['the World Wide Web', 'Tim Berners-Lee', 'medium'],
  ['dynamite', 'Alfred Nobel', 'medium'],
  ['the first successful airplane', 'The Wright brothers', 'easy'],
  ['penicillin (discovered)', 'Alexander Fleming', 'medium'],
  ['the polio vaccine', 'Jonas Salk', 'hard'],
  ['the telegraph and its dot-dash code', 'Samuel Morse', 'medium'],
  ['the phonograph', 'Thomas Edison', 'medium'],
  ['the alternating current (AC) system', 'Nikola Tesla', 'medium'],
  ['the assembly line for cars (popularized)', 'Henry Ford', 'medium'],
  ['the theory of the telescope\'s famous improvements for astronomy', 'Galileo Galilei', 'hard'],
  ['the seed drill (agricultural revolution)', 'Jethro Tull', 'hard'],
  ['the cotton gin', 'Eli Whitney', 'hard'],
  ['the sewing machine (practical version)', 'Elias Howe / Isaac Singer', 'hard'],
  ['the safety elevator brake', 'Elisha Otis', 'hard'],
  ['Coca-Cola', 'John Pemberton', 'hard'],
  ['the Ferris wheel', 'George Ferris', 'medium'],
  ['basketball', 'James Naismith', 'medium'],
  ['the modern zipper', 'Gideon Sundback', 'hard'],
  ['the Band-Aid', 'Earle Dickson', 'hard'],
  ['the microwave oven (accidentally)', 'Percy Spencer', 'hard'],
  ['the Popsicle (accidentally, as a kid)', 'Frank Epperson', 'hard'],
  ['the Super Soaker', 'Lonnie Johnson', 'hard'],
  ['the windshield wiper', 'Mary Anderson', 'hard'],
  ['Kevlar', 'Stephanie Kwolek', 'hard'],
  ['the home security system', 'Marie Van Brittan Brown', 'hard'],
  ['the dishwasher', 'Josephine Cochrane', 'hard'],
  ['Monopoly\'s predecessor, The Landlord\'s Game', 'Elizabeth Magie', 'hard'],
  ['the Rubik\'s Cube', 'Ernő Rubik', 'medium'],
  ['the Tetris video game', 'Alexey Pajitnov', 'hard'],
  ['the diesel engine', 'Rudolf Diesel', 'medium'],
  ['the Geiger counter', 'Hans Geiger', 'hard'],
  ['the stethoscope', 'René Laennec', 'hard'],
  ['braille writing for the blind', 'Louis Braille', 'medium'],
  ['the mercury thermometer', 'Daniel Fahrenheit', 'hard'],
  ['the lightning rod', 'Benjamin Franklin', 'medium'],
  ['bifocal glasses', 'Benjamin Franklin', 'hard'],
  ['the mechanical television (first working)', 'John Logie Baird', 'hard'],
]
for (const [invention, inventor, d] of INVENTIONS) {
  add('inventions', `Who is credited with inventing ${invention}?`, inventor, d)
}

/* ---------------- Holidays ---------------- */
const HOLIDAY_FACTS: [string, string, Difficulty][] = [
  ['On what date is Valentine\'s Day?', 'February 14', 'easy'],
  ['On what date is Halloween?', 'October 31', 'easy'],
  ['On what date is Christmas?', 'December 25', 'easy'],
  ['On what date is St. Patrick\'s Day?', 'March 17', 'easy'],
  ['On what date is US Independence Day?', 'July 4', 'easy'],
  ['On what date is April Fools\' Day?', 'April 1', 'easy'],
  ['On what date is Cinco de Mayo?', 'May 5', 'easy'],
  ['What is celebrated on December 31?', 'New Year\'s Eve', 'easy'],
  ['Which country started the tradition of the Christmas tree?', 'Germany', 'medium'],
  ['What nine-branched candelabrum is lit during Hanukkah?', 'The menorah (hanukkiah)', 'medium'],
  ['What spinning top is played with during Hanukkah?', 'The dreidel', 'medium'],
  ['Which holiday is known as the Festival of Lights in India?', 'Diwali', 'medium'],
  ['Which Mexican holiday honors deceased loved ones with altars and marigolds?', 'Day of the Dead (Día de los Muertos)', 'medium'],
  ['During which month do Muslims fast from dawn to sunset?', 'Ramadan', 'medium'],
  ['What feast ends Ramadan?', 'Eid al-Fitr', 'hard'],
  ['Which holiday celebrates African-American heritage from Dec 26 to Jan 1?', 'Kwanzaa', 'medium'],
  ['Under which plant do people kiss at Christmas?', 'Mistletoe', 'easy'],
  ['What do children in the Netherlands leave out for Sinterklaas instead of stockings?', 'Shoes', 'hard'],
  ['Which country brought us the jack-o\'-lantern tradition (originally with turnips)?', 'Ireland', 'hard'],
  ['What Jewish new year features apples dipped in honey?', 'Rosh Hashanah', 'hard'],
  ['What is the day after Thanksgiving called in US shopping culture?', 'Black Friday', 'easy'],
  ['Which holiday features the colors green, red, and white and a poinsettia plant?', 'Christmas', 'easy'],
  ['In which country did Boxing Day originate?', 'The United Kingdom', 'medium'],
  ['What Chinese festival features dragon dances and red envelopes?', 'Chinese New Year (Lunar New Year)', 'easy'],
  ['What do the red envelopes given at Chinese New Year contain?', 'Money', 'easy'],
  ['Which holiday commemorates the end of slavery in the US on June 19?', 'Juneteenth', 'medium'],
  ['What vegetable was originally carved for Halloween lanterns?', 'Turnips', 'hard'],
  ['Which saint is Santa Claus based on?', 'Saint Nicholas', 'medium'],
  ['In Iceland, what do people traditionally exchange on Christmas Eve, leading to a cozy night?', 'Books (Jolabokaflod)', 'hard'],
  ['What holiday drink is made with eggs, cream, and nutmeg?', 'Eggnog', 'easy'],
]
for (const [q, a, d] of HOLIDAY_FACTS) add('holidays', q, a, d)

/* ---------------- Olympics ---------------- */
const HOSTS: [string, string, Difficulty][] = [
  ['2000 Summer', 'Sydney, Australia', 'medium'],
  ['2004 Summer', 'Athens, Greece', 'medium'],
  ['2008 Summer', 'Beijing, China', 'easy'],
  ['2012 Summer', 'London, England', 'easy'],
  ['2016 Summer', 'Rio de Janeiro, Brazil', 'easy'],
  ['2020 Summer (held 2021)', 'Tokyo, Japan', 'easy'],
  ['2024 Summer', 'Paris, France', 'easy'],
  ['1996 Summer', 'Atlanta, USA', 'medium'],
  ['1984 Summer', 'Los Angeles, USA', 'hard'],
  ['1936 Summer', 'Berlin, Germany', 'hard'],
  ['2002 Winter', 'Salt Lake City, USA', 'hard'],
  ['2010 Winter', 'Vancouver, Canada', 'medium'],
  ['2014 Winter', 'Sochi, Russia', 'medium'],
  ['2018 Winter', 'Pyeongchang, South Korea', 'medium'],
  ['2022 Winter', 'Beijing, China', 'medium'],
]
for (const [games, city, d] of HOSTS) {
  add('olympics', `Which city hosted the ${games} Olympics?`, city, d)
}

/* ---------------- Mountains & rivers ---------------- */
const GEO_FACTS: [string, string, Difficulty][] = [
  ['What is the highest mountain on Earth?', 'Mount Everest', 'easy'],
  ['What is the second-highest mountain on Earth?', 'K2', 'medium'],
  ['What is the tallest mountain in Africa?', 'Mount Kilimanjaro', 'medium'],
  ['What is the tallest mountain in North America?', 'Denali', 'hard'],
  ['What is the tallest mountain in South America?', 'Aconcagua', 'hard'],
  ['What is the tallest mountain in the European Alps?', 'Mont Blanc', 'hard'],
  ['What river is traditionally considered the longest in the world?', 'The Nile', 'medium'],
  ['What river carries the most water in the world?', 'The Amazon', 'medium'],
  ['Which river flows through London?', 'The Thames', 'easy'],
  ['Which river flows through Paris?', 'The Seine', 'medium'],
  ['Which river flows through Cairo?', 'The Nile', 'easy'],
  ['Which river flows through Rome?', 'The Tiber', 'hard'],
  ['Which river flows through Vienna and Budapest?', 'The Danube', 'medium'],
  ['Which river forms much of the US-Mexico border?', 'The Rio Grande', 'medium'],
  ['What is the longest river in the United States?', 'The Missouri', 'hard'],
  ['Which famous river flows through the Grand Canyon?', 'The Colorado', 'medium'],
  ['What is the deepest lake in the world?', 'Lake Baikal', 'hard'],
  ['What is the largest lake in the world by area?', 'The Caspian Sea', 'hard'],
  ['What are the five Great Lakes? (HOMES)', 'Huron, Ontario, Michigan, Erie, Superior', 'medium'],
  ['Which Great Lake is the largest?', 'Lake Superior', 'medium'],
  ['What is the largest hot desert in the world?', 'The Sahara', 'easy'],
  ['What is the driest desert in the world?', 'The Atacama', 'hard'],
  ['What is the largest desert in the world (including cold deserts)?', 'Antarctica', 'hard'],
  ['What mountain range separates Europe from Asia?', 'The Urals', 'medium'],
  ['What is the longest mountain range in the world (on land)?', 'The Andes', 'medium'],
  ['Which mountain range contains Mount Everest?', 'The Himalayas', 'easy'],
  ['What is the world\'s highest waterfall?', 'Angel Falls (Venezuela)', 'medium'],
  ['Which waterfall sits on the border of the US and Canada?', 'Niagara Falls', 'easy'],
  ['Which waterfall sits on the border of Zambia and Zimbabwe?', 'Victoria Falls', 'medium'],
  ['Which river is sacred in Hinduism?', 'The Ganges', 'medium'],
  ['What is the longest river in Europe?', 'The Volga', 'hard'],
  ['What is the longest river in Asia?', 'The Yangtze', 'hard'],
  ['Which African river crosses the equator twice?', 'The Congo', 'hard'],
  ['Which volcano famously erupted and buried Pompeii?', 'Mount Vesuvius', 'medium'],
  ['Which country has the most volcanoes?', 'Indonesia (the US has most total incl. Alaska — accept both)', 'hard'],
  ['What Japanese peak is that country\'s tallest and most sacred?', 'Mount Fuji', 'easy'],
  ['What is the lowest point on Earth\'s land surface?', 'The Dead Sea shore', 'hard'],
  ['What is the deepest point in the ocean?', 'The Mariana Trench (Challenger Deep)', 'medium'],
  ['Which mountain did Sir Edmund Hillary and Tenzing Norgay first summit in 1953?', 'Mount Everest', 'medium'],
  ['Which US mountain has four presidents\' faces carved into it?', 'Mount Rushmore', 'easy'],
]
for (const [q, a, d] of GEO_FACTS) add('mountains-rivers', q, a, d)

/* ---------------- Space ---------------- */
const SPACE_FACTS: [string, string, Difficulty][] = [
  ['What planet is third from the Sun?', 'Earth', 'easy'],
  ['Which planet is closest to the Sun?', 'Mercury', 'easy'],
  ['Which planet is farthest from the Sun (of the eight)?', 'Neptune', 'medium'],
  ['Which planet is famous for its prominent rings?', 'Saturn', 'easy'],
  ['Which planet rotates on its side?', 'Uranus', 'medium'],
  ['What is Saturn\'s largest moon?', 'Titan', 'hard'],
  ['What are Mars\'s two moons called?', 'Phobos and Deimos', 'hard'],
  ['Which Jupiter moon may hide an ocean under its ice?', 'Europa', 'hard'],
  ['What is the largest moon in the solar system?', 'Ganymede', 'hard'],
  ['Who was the first human in space?', 'Yuri Gagarin', 'medium'],
  ['Who was the first woman in space?', 'Valentina Tereshkova', 'hard'],
  ['Who were the three astronauts on Apollo 11?', 'Armstrong, Aldrin, and Collins', 'medium'],
  ['What year did humans first land on the Moon?', '1969', 'easy'],
  ['What was the first artificial satellite in orbit?', 'Sputnik 1', 'medium'],
  ['What space telescope launched in 1990 revolutionized astronomy?', 'The Hubble Space Telescope', 'medium'],
  ['What space telescope succeeded Hubble in 2021?', 'The James Webb Space Telescope', 'medium'],
  ['What force keeps planets orbiting the Sun?', 'Gravity', 'easy'],
  ['What is a light-year a measure of?', 'Distance', 'medium'],
  ['What galaxy do we live in?', 'The Milky Way', 'easy'],
  ['What is the nearest major galaxy to ours?', 'Andromeda', 'medium'],
  ['What is the name of the star closest to Earth?', 'The Sun', 'easy'],
  ['What is the closest star system to our Sun?', 'Alpha Centauri', 'hard'],
  ['What do we call a star that suddenly explodes?', 'A supernova', 'medium'],
  ['What is so dense that even light cannot escape it?', 'A black hole', 'easy'],
  ['What private company first landed reusable orbital rocket boosters?', 'SpaceX', 'easy'],
  ['What NASA rover landed on Mars in 2021 with a helicopter named Ingenuity?', 'Perseverance', 'medium'],
  ['Which planet has a giant storm called the Great Red Spot?', 'Jupiter', 'medium'],
  ['What was Pluto reclassified as in 2006?', 'A dwarf planet', 'easy'],
  ['What belt of rocky objects lies between Mars and Jupiter?', 'The asteroid belt', 'medium'],
  ['What is a shooting star actually?', 'A meteor burning up in the atmosphere', 'easy'],
]
for (const [q, a, d] of SPACE_FACTS) add('space', q, a, d)

/* ---------------- Weather ---------------- */
const WEATHER_FACTS: [string, string, Difficulty][] = [
  ['How many colors are in a rainbow?', 'Seven', 'easy'],
  ['What are the rainbow colors in order?', 'Red, orange, yellow, green, blue, indigo, violet', 'medium'],
  ['What scale rates hurricane strength from 1 to 5?', 'The Saffir-Simpson scale', 'hard'],
  ['What scale rates tornado strength?', 'The Enhanced Fujita (EF) scale', 'hard'],
  ['What do you call a scientist who studies weather?', 'A meteorologist', 'easy'],
  ['What instrument measures air pressure?', 'A barometer', 'medium'],
  ['What instrument measures wind speed?', 'An anemometer', 'hard'],
  ['What kind of cloud is tall, dark, and brings thunderstorms?', 'Cumulonimbus', 'medium'],
  ['What are the wispy high-altitude clouds called?', 'Cirrus', 'medium'],
  ['What type of precipitation is frozen rain pellets?', 'Sleet (or hail from storms)', 'medium'],
  ['How many sides does a snowflake have?', 'Six', 'medium'],
  ['What do you call the calm circular center of a hurricane?', 'The eye', 'easy'],
  ['What comes first: thunder or lightning?', 'They happen together — you see lightning first because light travels faster', 'medium'],
  ['What is a tornado over water called?', 'A waterspout', 'medium'],
  ['What Spanish-named climate pattern warms the Pacific?', 'El Niño', 'medium'],
  ['What is the opposite, cooling pattern called?', 'La Niña', 'hard'],
  ['What is the hottest place on Earth by recorded temperature?', 'Death Valley, California', 'medium'],
  ['What is the coldest continent?', 'Antarctica', 'easy'],
  ['What is fog essentially?', 'A cloud at ground level', 'easy'],
  ['What causes a rainbow?', 'Sunlight refracting through water droplets', 'medium'],
]
for (const [q, a, d] of WEATHER_FACTS) add('weather', q, a, d)

/* ---------------- Video games ---------------- */
// [game, year, difficulty] — original release year.
const GAME_YEARS: [string, number, Difficulty][] = [
  ['Pong', 1972, 'medium'],
  ['Space Invaders', 1978, 'medium'],
  ['Asteroids', 1979, 'hard'],
  ['Pac-Man', 1980, 'easy'],
  ['Donkey Kong', 1981, 'medium'],
  ['Galaga', 1981, 'hard'],
  ['Tetris', 1984, 'medium'],
  ['Super Mario Bros.', 1985, 'medium'],
  ['The Legend of Zelda', 1986, 'medium'],
  ['Metroid', 1986, 'hard'],
  ['Mega Man', 1987, 'hard'],
  ['Final Fantasy', 1987, 'hard'],
  ['Street Fighter II', 1991, 'medium'],
  ['Sonic the Hedgehog', 1991, 'medium'],
  ['Mortal Kombat', 1992, 'medium'],
  ['Doom', 1993, 'medium'],
  ['Super Mario 64', 1996, 'medium'],
  ['Crash Bandicoot', 1996, 'medium'],
  ['GoldenEye 007', 1997, 'medium'],
  ['Gran Turismo', 1997, 'hard'],
  ['StarCraft', 1998, 'hard'],
  ['Half-Life', 1998, 'hard'],
  ['Spyro the Dragon', 1998, 'medium'],
  ['RollerCoaster Tycoon', 1999, 'medium'],
  ['The Sims', 2000, 'easy'],
  ['Halo: Combat Evolved', 2001, 'medium'],
  ['Grand Theft Auto III', 2001, 'medium'],
  ['RuneScape', 2001, 'hard'],
  ['Kingdom Hearts', 2002, 'medium'],
  ['Call of Duty', 2003, 'medium'],
  ['World of Warcraft', 2004, 'medium'],
  ['Guitar Hero', 2005, 'medium'],
  ['Wii Sports', 2006, 'easy'],
  ['Portal', 2007, 'medium'],
  ['BioShock', 2007, 'hard'],
  ['Angry Birds', 2009, 'easy'],
  ['The Elder Scrolls V: Skyrim', 2011, 'medium'],
  ['Fortnite', 2017, 'easy'],
  ['The Legend of Zelda: Breath of the Wild', 2017, 'medium'],
  ['Among Us', 2018, 'medium'],
  ['Elden Ring', 2022, 'medium'],
]
const YEAR_TEMPLATES = [
  (g: string) => `In what year was ${g} first released?`,
  (g: string) => `${g} made its debut in what year?`,
  (g: string) => `What year did gamers first get their hands on ${g}?`,
  (g: string) => `The video game ${g} came out in which year?`,
]
GAME_YEARS.forEach(([g, y, d], i) => {
  add('video-games', YEAR_TEMPLATES[i % YEAR_TEMPLATES.length](g), String(y), d)
})

// [character, series, isVillain, difficulty]
const GAME_CHARACTERS: [string, string, boolean, Difficulty][] = [
  ['Link', 'The Legend of Zelda', false, 'easy'],
  ['Samus Aran', 'Metroid', false, 'hard'],
  ['Master Chief', 'Halo', false, 'medium'],
  ['Kratos', 'God of War', false, 'medium'],
  ['Lara Croft', 'Tomb Raider', false, 'medium'],
  ['Solid Snake', 'Metal Gear', false, 'hard'],
  ['Cloud Strife', 'Final Fantasy VII', false, 'hard'],
  ['Gordon Freeman', 'Half-Life', false, 'hard'],
  ['Nathan Drake', 'Uncharted', false, 'medium'],
  ['Geralt of Rivia', 'The Witcher', false, 'medium'],
  ['Arthur Morgan', 'Red Dead Redemption 2', false, 'medium'],
  ['Commander Shepard', 'Mass Effect', false, 'hard'],
  ['Aloy', 'Horizon Zero Dawn', false, 'medium'],
  ['Marcus Fenix', 'Gears of War', false, 'hard'],
  ['Sub-Zero', 'Mortal Kombat', false, 'medium'],
  ['Chun-Li', 'Street Fighter', false, 'medium'],
  ['Tracer', 'Overwatch', false, 'medium'],
  ['Sans', 'Undertale', false, 'medium'],
  ['Banjo the bear', 'Banjo-Kazooie', false, 'hard'],
  ['Ezio Auditore', "Assassin's Creed", false, 'medium'],
  ['Bowser', 'Super Mario', true, 'easy'],
  ['Ganondorf', 'The Legend of Zelda', true, 'medium'],
  ['Dr. Eggman (Robotnik)', 'Sonic the Hedgehog', true, 'medium'],
  ['GLaDOS', 'Portal', true, 'medium'],
  ['Sephiroth', 'Final Fantasy VII', true, 'hard'],
  ['Handsome Jack', 'Borderlands', true, 'hard'],
  ['Freddy Fazbear', "Five Nights at Freddy's", true, 'medium'],
]
const HERO_TEMPLATES = [
  (c: string) => `Which video game series stars ${c}?`,
  (c: string) => `${c} is the main character of which video game franchise?`,
  (c: string) => `In which game series would you play as ${c}?`,
]
const VILLAIN_TEMPLATES = [
  (c: string) => `${c} is the famous villain of which video game series?`,
  (c: string) => `Which game franchise features ${c} as its big bad?`,
]
let heroIdx = 0
let villainIdx = 0
for (const [c, series, isVillain, d] of GAME_CHARACTERS) {
  const t = isVillain
    ? VILLAIN_TEMPLATES[villainIdx++ % VILLAIN_TEMPLATES.length]
    : HERO_TEMPLATES[heroIdx++ % HERO_TEMPLATES.length]
  add('video-games', t(c), series, d)
}

// [franchise or product, company, difficulty]
const GAME_MAKERS: [string, string, Difficulty][] = [
  ['the Super Mario games', 'Nintendo', 'easy'],
  ['Sonic the Hedgehog', 'Sega', 'easy'],
  ['the PlayStation consoles', 'Sony', 'easy'],
  ['the Xbox consoles', 'Microsoft', 'easy'],
  ['the original Halo trilogy', 'Bungie', 'hard'],
  ['Fortnite', 'Epic Games', 'medium'],
  ['Minecraft', 'Mojang', 'medium'],
  ['Doom', 'id Software', 'hard'],
  ['World of Warcraft', 'Blizzard', 'medium'],
  ['Grand Theft Auto', 'Rockstar Games', 'medium'],
  ['the main Pokémon games', 'Game Freak', 'hard'],
  ['Candy Crush Saga', 'King', 'hard'],
  ['The Elder Scrolls and Fallout', 'Bethesda', 'medium'],
  ["Assassin's Creed", 'Ubisoft', 'medium'],
  ['the FIFA and Madden sports games', 'EA (Electronic Arts)', 'medium'],
  ['Street Fighter', 'Capcom', 'hard'],
  ['Metal Gear', 'Konami', 'hard'],
  ['Final Fantasy', 'Square Enix', 'medium'],
  ['League of Legends', 'Riot Games', 'medium'],
  ['The Witcher 3', 'CD Projekt Red', 'hard'],
]
const MAKER_TEMPLATES = [
  (x: string) => `Which company makes ${x}?`,
  (x: string) => `What company is behind ${x}?`,
  (x: string) => `${x} — which company created it?`,
]
GAME_MAKERS.forEach(([x, company, d], i) => {
  add('video-games', MAKER_TEMPLATES[i % MAKER_TEMPLATES.length](x), company, d)
})

const VG_FACTS: [string, string, Difficulty][] = [
  ["What does 'NPC' stand for in gaming?", 'Non-player character', 'easy'],
  ["What does 'RPG' stand for in gaming?", 'Role-playing game', 'easy'],
  ["What does 'MMO' stand for?", 'Massively multiplayer online', 'medium'],
  ["What does 'GG' mean in gaming chat?", 'Good game', 'easy'],
  ['Name the four ghosts that chase Pac-Man.', 'Blinky, Pinky, Inky and Clyde', 'hard'],
  ['What item do you collect 100 of for an extra life in Mario games?', 'Coins', 'easy'],
  ['What is the in-game currency of Fortnite called?', 'V-Bucks', 'easy'],
  ['In Minecraft, what green mob sneaks up and explodes?', 'The Creeper', 'easy'],
  ['What princess does Mario repeatedly rescue?', 'Princess Peach', 'easy'],
  ["What is Link's legendary blade called in the Zelda games?", 'The Master Sword', 'medium'],
  ['How many Chaos Emeralds does Sonic collect?', 'Seven', 'hard'],
  ['In Among Us, what is the secret killer role called?', 'The Impostor', 'easy'],
  ["Which game gave us the line 'The cake is a lie'?", 'Portal', 'medium'],
  ["Which shooter series had the prompt 'Press F to pay respects'?", 'Call of Duty', 'medium'],
  ['In which franchise do trainers try to catch \u2019em all?', 'Pokémon', 'easy'],
  ['What mobile game had players catching Pokémon in the real world?', 'Pokémon Go', 'easy'],
  ['What sport does Rocket League play with rocket-powered cars?', 'Soccer', 'easy'],
  ['What is the best-selling video game of all time?', 'Minecraft', 'medium'],
  ['Who is the taller, green-capped brother of Mario?', 'Luigi', 'easy'],
  ['What is the name of the kingdom in the Zelda series?', 'Hyrule', 'medium'],
  ["In Halo, what is Master Chief's AI companion called?", 'Cortana', 'medium'],
  ['In The Sims, what gibberish language do characters speak?', 'Simlish', 'medium'],
  ['What arcade classic had a carpenter dodging barrels to save Pauline?', 'Donkey Kong', 'hard'],
  ['What was the best-selling video game console of all time?', 'The PlayStation 2', 'medium'],
  ["What does 'NES' stand for?", 'Nintendo Entertainment System', 'easy'],
  ['Which console introduced motion controls with the Wiimote?', 'The Nintendo Wii', 'easy'],
  ['What handheld console did Nintendo launch in 1989?', 'The Game Boy', 'medium'],
  ['Which company made the Dreamcast console?', 'Sega', 'medium'],
  ['Which Nintendo console works both docked to a TV and as a handheld?', 'The Switch', 'easy'],
  ['Which Xbox models are named 360, One, and Series X?', 'Xbox consoles by Microsoft', 'easy'],
  ['In Tetris, what letter names the long straight piece?', 'I (the I-piece)', 'medium'],
  ['In Pokémon, which type has an advantage over Water?', 'Electric (or Grass)', 'easy'],
  ['What are the three classic starter Pokémon types?', 'Grass, Fire and Water', 'easy'],
  ['What is it called when players try to beat a game as fast as possible?', 'A speedrun', 'easy'],
  ['What PC platform run by Valve is the biggest game store?', 'Steam', 'medium'],
  ['In Fortnite, what shrinks the island as the match goes on?', 'The storm', 'easy'],
  ['What yellow power-ups let Pac-Man eat the ghosts?', 'Power pellets', 'medium'],
  ['Which battle royale rivaled Fortnite and popularized the chicken dinner?', 'PUBG', 'medium'],
  ['In Skyrim, the guard famously took an arrow to what?', 'The knee', 'medium'],
  ['What game series lets you build cities as their mayor?', 'SimCity', 'medium'],
  ['Which farming game made by one developer became an indie hit in 2016?', 'Stardew Valley', 'hard'],
  ['In Roblox, what is the in-game currency called?', 'Robux', 'easy'],
  ['What rhythm game had players stomping arrows on a dance pad?', 'Dance Dance Revolution', 'medium'],
  ['What does a red shell do in Mario Kart?', 'Homes in on the racer ahead', 'easy'],
  ['What is the blue shell in Mario Kart infamous for?', 'Striking the first-place racer', 'medium'],
  ['Which game series features the Vault Boy mascot?', 'Fallout', 'medium'],
  ['In which game do you mine and craft in a blocky world?', 'Minecraft', 'easy'],
  ['What color is the classic Game Boy cartridge for Pokémon Red?', 'Red', 'easy'],
  ["Which fighting game franchise features a fatality called 'Finish Him'?", 'Mortal Kombat', 'medium'],
  ['What is the top rank in most competitive games called (also a metal)?', 'Grandmaster or Diamond (varies)', 'hard'],
]
for (const [q, a, d] of VG_FACTS) add('video-games', q, a, d)

// [place, game or series, difficulty] — half reversed so answers vary.
const GAME_LOCATIONS: [string, string, Difficulty][] = [
  ['Rapture, an underwater city', 'BioShock', 'hard'],
  ['City 17', 'Half-Life 2', 'hard'],
  ['Vice City', 'Grand Theft Auto', 'medium'],
  ['Night City', 'Cyberpunk 2077', 'medium'],
  ['the continent of Tamriel', 'The Elder Scrolls', 'hard'],
  ['Midgar', 'Final Fantasy VII', 'hard'],
  ['Raccoon City', 'Resident Evil', 'medium'],
  ['Dream Land', 'Kirby', 'medium'],
  ['Green Hill Zone', 'Sonic the Hedgehog', 'medium'],
  ['Pallet Town', 'Pokémon', 'medium'],
  ['the city of Novigrad', 'The Witcher 3', 'hard'],
  ['the Mushroom Kingdom', 'Super Mario', 'easy'],
  ['Tilted Towers', 'Fortnite', 'easy'],
  ['the map Dust II', 'Counter-Strike', 'medium'],
  ["Summoner's Rift", 'League of Legends', 'medium'],
  ['the world of Azeroth', 'World of Warcraft', 'medium'],
  ['the island of Yara', 'Far Cry 6', 'hard'],
  ['Vault 101', 'Fallout 3', 'hard'],
]
const LOCATION_TEMPLATES = [
  (place: string) => `In which video game would you visit ${place}?`,
  (place: string) => `${place} is a setting in which video game series?`,
  (place: string) => `Which game franchise is home to ${place}?`,
]
GAME_LOCATIONS.forEach(([place, game, d], i) => {
  add('video-games', LOCATION_TEMPLATES[i % LOCATION_TEMPLATES.length](place), game, d)
})

const GAME_YEARS_2: [string, number, Difficulty][] = [
  ['Frogger', 1981, 'hard'],
  ['Dragon\u2019s Lair', 1983, 'hard'],
  ['Gauntlet', 1985, 'hard'],
  ['Contra', 1987, 'hard'],
  ['Double Dragon', 1987, 'hard'],
  ['SimCity', 1989, 'medium'],
  ['Prince of Persia', 1989, 'hard'],
  ['The Secret of Monkey Island', 1990, 'hard'],
  ['Lemmings', 1991, 'hard'],
  ['Myst', 1993, 'hard'],
  ['Tomb Raider', 1996, 'medium'],
  ['Resident Evil', 1996, 'hard'],
  ['Diablo', 1996, 'hard'],
  ['Fallout', 1997, 'hard'],
  ['Metal Gear Solid', 1998, 'medium'],
  ['The Legend of Zelda: Ocarina of Time', 1998, 'medium'],
  ['Silent Hill', 1999, 'hard'],
  ['Deus Ex', 2000, 'hard'],
  ['Max Payne', 2001, 'hard'],
  ['Battlefield 1942', 2002, 'hard'],
  ['Need for Speed: Underground', 2003, 'medium'],
  ['Far Cry', 2004, 'hard'],
  ['God of War', 2005, 'medium'],
  ['Gears of War', 2006, 'medium'],
  ["Assassin's Creed", 2007, 'medium'],
  ['Left 4 Dead', 2008, 'medium'],
  ['Plants vs. Zombies', 2009, 'easy'],
  ['Red Dead Redemption', 2010, 'medium'],
  ['Terraria', 2011, 'medium'],
  ['Journey', 2012, 'hard'],
  ['The Last of Us', 2013, 'medium'],
  ['Destiny', 2014, 'medium'],
  ['Rocket League', 2015, 'easy'],
  ['Stardew Valley', 2016, 'medium'],
  ['Cuphead', 2017, 'medium'],
  ['Sekiro: Shadows Die Twice', 2019, 'hard'],
  ['Fall Guys', 2020, 'easy'],
  ['Valheim', 2021, 'hard'],
  ['Stray', 2022, 'medium'],
  ["Baldur's Gate 3", 2023, 'medium'],
  ['Palworld', 2024, 'medium'],
]
GAME_YEARS_2.forEach(([g, y, d], i) => {
  // Offset the template rotation so same-year games use different phrasings.
  add('video-games', YEAR_TEMPLATES[(i + 2) % YEAR_TEMPLATES.length](g), String(y), d)
})

// [term, meaning, difficulty]
const GAMING_TERMS: [string, string, Difficulty][] = [
  ['RTS', 'Real-time strategy', 'medium'],
  ['MOBA', 'Multiplayer online battle arena', 'hard'],
  ['AFK', 'Away from keyboard', 'easy'],
  ['XP', 'Experience points', 'easy'],
  ['PvP', 'Player versus player', 'easy'],
  ['PvE', 'Player versus environment', 'medium'],
  ['RNG', 'Random number generation (luck)', 'medium'],
  ['OP', 'Overpowered', 'easy'],
  ['nerf', 'To weaken something with an update', 'medium'],
  ['buff', 'To strengthen something with an update', 'medium'],
  ['lag', 'Network delay', 'easy'],
  ['noob', 'An inexperienced player', 'easy'],
  ['respawn', 'Coming back to life after dying', 'easy'],
  ['Easter egg', 'A hidden secret left by developers', 'easy'],
  ['beta', 'A pre-release test version', 'medium'],
  ['mod', 'A player-made modification', 'medium'],
  ['skin', 'A cosmetic appearance item', 'easy'],
  ['loot box', 'A purchasable box with random rewards', 'medium'],
  ['grinding', 'Repeating tasks to earn rewards or levels', 'medium'],
  ['clutch', 'Winning a round against the odds, often alone', 'medium'],
]
const TERM_TEMPLATES = [
  (t: string) => `In gaming, what does '${t}' stand for or mean?`,
  (t: string) => `What does the gaming term '${t}' refer to?`,
]
GAMING_TERMS.forEach(([t, meaning, d], i) => {
  add('video-games', TERM_TEMPLATES[i % TERM_TEMPLATES.length](t), meaning, d)
})

/* ---------------- Anime & Manga ---------------- */
// [anime, protagonist, difficulty]
const ANIME_PROTAGONISTS: [string, string, Difficulty][] = [
  ['Naruto', 'Naruto Uzumaki', 'easy'],
  ['One Piece', 'Monkey D. Luffy', 'medium'],
  ['Dragon Ball', 'Goku', 'easy'],
  ['Bleach', 'Ichigo Kurosaki', 'medium'],
  ['Death Note', 'Light Yagami', 'medium'],
  ['Attack on Titan', 'Eren Yeager', 'medium'],
  ['My Hero Academia', 'Izuku Midoriya (Deku)', 'medium'],
  ['Fullmetal Alchemist', 'Edward Elric', 'medium'],
  ['Demon Slayer', 'Tanjiro Kamado', 'medium'],
  ['Jujutsu Kaisen', 'Yuji Itadori', 'medium'],
  ['Sword Art Online', 'Kirito', 'medium'],
  ['Sailor Moon', 'Usagi Tsukino', 'medium'],
  ['One-Punch Man', 'Saitama', 'medium'],
  ['Hunter x Hunter', 'Gon Freecss', 'hard'],
  ['Cowboy Bebop', 'Spike Spiegel', 'hard'],
  ['Yu-Gi-Oh!', 'Yugi Muto', 'medium'],
  ['Neon Genesis Evangelion', 'Shinji Ikari', 'hard'],
  ['Tokyo Ghoul', 'Ken Kaneki', 'hard'],
  ['Black Clover', 'Asta', 'hard'],
  ['Fairy Tail', 'Natsu Dragneel', 'hard'],
  ['Chainsaw Man', 'Denji', 'hard'],
  ['Mob Psycho 100', 'Shigeo "Mob" Kageyama', 'hard'],
  ['Code Geass', 'Lelouch Lamperouge', 'hard'],
  ['Berserk', 'Guts', 'hard'],
]
const ANIME_TEMPLATES = [
  (t: string, _p: string) => [`Who is the main character of the anime ${t}?`, false] as const,
  (_t: string, p: string) => [`${p} is the hero of which anime?`, true] as const,
  (_t: string, p: string) => [`Which anime series follows ${p}?`, true] as const,
]
ANIME_PROTAGONISTS.forEach(([t, p, d], i) => {
  const [q, answerIsTitle] = ANIME_TEMPLATES[i % ANIME_TEMPLATES.length](t, p)
  add('anime-manga', q, answerIsTitle ? t : p, d)
})

const ANIME_FACTS: [string, string, Difficulty][] = [
  ['What Studio Ghibli film features the masked spirit No-Face?', 'Spirited Away', 'medium'],
  ['Who directed Spirited Away and My Neighbor Totoro?', 'Hayao Miyazaki', 'medium'],
  ['What are Japanese comics called?', 'Manga', 'easy'],
  ['In Dragon Ball, how many Dragon Balls grant a wish when gathered?', 'Seven', 'easy'],
  ['What is the wish-granting dragon in Dragon Ball called?', 'Shenron', 'medium'],
  ['In Death Note, what kind of creature drops the deadly notebook?', 'A Shinigami (death god)', 'medium'],
  ['What is the name of the apple-loving Shinigami in Death Note?', 'Ryuk', 'medium'],
  ['In Naruto, what village does Naruto call home?', 'The Hidden Leaf Village (Konoha)', 'medium'],
  ['What beast is sealed inside Naruto?', 'The Nine-Tailed Fox', 'medium'],
  ["Who is Naruto's rival with the Sharingan eyes?", 'Sasuke Uchiha', 'medium'],
  ['In One Piece, what fruit gave Luffy his stretchy powers?', 'The Gum-Gum Fruit (a Devil Fruit)', 'medium'],
  ['What is Luffy hunting for in One Piece?', 'The One Piece treasure', 'easy'],
  ['In Attack on Titan, what keeps the Titans out of the cities?', 'Giant walls', 'easy'],
  ["In the Pokémon anime, what is Ash's very first Pokémon?", 'Pikachu', 'easy'],
  ['What celestial body powers Usagi in Sailor Moon?', 'The Moon', 'easy'],
  ['What do you call the giant-robot genre of anime?', 'Mecha', 'medium'],
  ['In My Hero Academia, what are superpowers called?', 'Quirks', 'medium'],
  ['Who is the Symbol of Peace in My Hero Academia?', 'All Might', 'medium'],
  ["In Demon Slayer, what happened to Tanjiro's sister Nezuko?", 'She was turned into a demon', 'medium'],
  ['What sport is the anime Haikyuu!! all about?', 'Volleyball', 'medium'],
  ['What sport does the classic anime Slam Dunk cover?', 'Basketball', 'medium'],
  ['What kind of being is Totoro in My Neighbor Totoro?', 'A forest spirit', 'medium'],
  ['In Yu-Gi-Oh!, what do characters battle with?', 'Trading cards (Duel Monsters)', 'easy'],
  ['How many punches does Saitama need to win a fight?', 'One', 'easy'],
  ['What studio animated Demon Slayer?', 'Ufotable', 'hard'],
  ['In Fullmetal Alchemist, what is the first law of alchemy?', 'Equivalent exchange', 'medium'],
  ["What is Spike Spiegel's job in Cowboy Bebop?", 'Bounty hunter', 'medium'],
  ['In Evangelion, what secretive organization does Shinji pilot for?', 'NERV', 'hard'],
  ['Which anime saga follows generations of the Joestar family?', "JoJo's Bizarre Adventure", 'hard'],
  ['In Jujutsu Kaisen, whose cursed finger does Yuji swallow?', "Sukuna's", 'medium'],
  ['What long-running anime stars a detective shrunk into a kid?', 'Detective Conan (Case Closed)', 'hard'],
  ['In Spy x Family, what is little Anya\u2019s secret ability?', 'Reading minds (telepathy)', 'medium'],
  ['What anime movie about a demon-slaying train broke box office records?', 'Demon Slayer: Mugen Train', 'hard'],
  ['In Hunter x Hunter, what does Gon set out to become?', 'A Hunter', 'easy'],
  ['What do you call anime and manga aimed at young boys?', 'Shonen', 'hard'],
  ['What do you call anime and manga aimed at young girls?', 'Shojo', 'hard'],
  ['In Code Geass, what commanding power does Lelouch receive?', 'The Geass', 'hard'],
  ['In Tokyo Ghoul, what must ghouls eat to survive?', 'Humans', 'medium'],
  ['What 1988 cyberpunk anime classic is set in Neo-Tokyo?', 'Akira', 'hard'],
  ['In Bleach, what are the corrupted evil spirits called?', 'Hollows', 'medium'],
  ['In Bleach, what are the sword-wielding spirit guardians called?', 'Soul Reapers (Shinigami)', 'hard'],
  ['What Ghibli film features a castle that walks on legs?', "Howl's Moving Castle", 'medium'],
  ['What black cat delivery service stars a young witch named Kiki?', "Kiki's Delivery Service", 'medium'],
  ['In Dragon Ball Z, what alien race does Goku belong to?', 'The Saiyans', 'medium'],
  ['What transformation turns Saiyan hair golden?', 'Super Saiyan', 'easy'],
  ['In Pokémon, what does Team Rocket famously blast off doing?', 'Blasting off again (after losing)', 'easy'],
  ['What is a fan-made comic based on existing manga called?', 'Doujinshi', 'hard'],
  ['What Japanese word for "cute" defines a whole aesthetic?', 'Kawaii', 'easy'],
  ['What anime features spirit-hunting brothers Yusuke and Kuwabara?', 'Yu Yu Hakusho', 'hard'],
  ['What is the annual Japanese comic mega-convention called?', 'Comiket', 'hard'],
]
for (const [q, a, d] of ANIME_FACTS) add('anime-manga', q, a, d)

/* ---------------- Write output ---------------- */
let total = 0
for (const list of Object.values(out)) total += list.length
const dir = join(dirname(fileURLToPath(import.meta.url)), 'candidates')
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, 'generated.json'), JSON.stringify(out, null, 1) + '\n', 'utf8')
console.log(`DONE: generated ${total} questions across ${Object.keys(out).length} categories`)
for (const [cat, list] of Object.entries(out)) console.log(`  ${cat}: ${list.length}`)
