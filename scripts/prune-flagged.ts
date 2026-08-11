/**
 * Removes every question the auditor flags. A handful always slip past the
 * rewrite pass — usually raw clues that were never converted — and at well
 * under one percent of the bank they are not worth saving individually.
 *
 *   npm run questions:prune -- --dry
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import type { LocalCategory } from '../src/types'
import { RULES } from './audit-questions'

const HERE = dirname(fileURLToPath(import.meta.url))
const BANK = join(HERE, '..', 'src', 'data', 'questions.json')
const DRY = process.argv.includes('--dry')

const bank = JSON.parse(readFileSync(BANK, 'utf8')) as { categories: LocalCategory[] }
const before = bank.categories.reduce((n, c) => n + c.questions.length, 0)
const byRule = new Map<string, number>()

for (const cat of bank.categories) {
  cat.questions = cat.questions.filter((q) => {
    const hit = RULES.find((r) => r.test(q.q, q.a))
    if (!hit) return true
    byRule.set(hit.id, (byRule.get(hit.id) ?? 0) + 1)
    return false
  })
}

const after = bank.categories.reduce((n, c) => n + c.questions.length, 0)
console.log(`pruned ${before - after}, bank ${before} -> ${after}`)
for (const [id, n] of [...byRule].sort((a, b) => b[1] - a[1])) console.log(`  ${id.padEnd(20)} ${n}`)

const thin = bank.categories
  .map((c) => ({ id: c.id, n: c.questions.length }))
  .sort((a, b) => a.n - b.n)
  .slice(0, 5)
console.log(`thinnest: ${thin.map((t) => `${t.id} ${t.n}`).join(', ')}`)

if (DRY) console.log('(--dry: nothing written)')
else {
  // Written minified: this is the last step before the build, and indenting a
  // bank this size costs megabytes on a phone for a diff nobody can read.
  writeFileSync(BANK, JSON.stringify(bank))
  console.log(`wrote the bank (${(JSON.stringify(bank).length / 1024 / 1024).toFixed(1)} MB)`)
}
