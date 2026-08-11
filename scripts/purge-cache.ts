/**
 * Drops rewrite decisions whose key matches a question already sitting in the
 * bank. Those only ever appear when a pass has rewritten already-rewritten
 * text, and applying them would push good questions through a second rewrite.
 *
 *   npm run questions:purge
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import type { LocalCategory } from '../src/types'

const HERE = dirname(fileURLToPath(import.meta.url))
const BANK = join(HERE, '..', 'src', 'data', 'questions.json')
const CACHE = join(HERE, '..', '.cache', 'rewrites.jsonl')

if (!existsSync(CACHE)) {
  console.log('no cache to purge')
  process.exit(0)
}

const bank = JSON.parse(readFileSync(BANK, 'utf8')) as { categories: LocalCategory[] }
const live = new Set<string>()
for (const cat of bank.categories) {
  for (const q of cat.questions) {
    live.add(createHash('sha1').update(`${q.q}|${q.a}`).digest('hex').slice(0, 16))
  }
}

const lines = readFileSync(CACHE, 'utf8').split('\n').filter((l) => l.trim())
const keep = lines.filter((line) => {
  try {
    return !live.has((JSON.parse(line) as { key: string }).key)
  } catch {
    return false
  }
})

writeFileSync(CACHE, `${keep.join('\n')}\n`)
console.log(`cache ${lines.length} -> ${keep.length} (dropped ${lines.length - keep.length} double-rewrites)`)
