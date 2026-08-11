import type { WheelSlice } from '../types'
import { localCategories } from '../data'
import { shuffle } from './provider'

const SLICE_COLORS = [
  '#ff6b6b',
  '#ffa94d',
  '#ffd43b',
  '#69db7c',
  '#38d9a9',
  '#4dabf7',
  '#748ffc',
  '#da77f2',
  '#f783ac',
  '#63e6be',
]

interface CategoryOption {
  source: 'local'
  categoryId: string
  label: string
  emoji: string
}

function fullPool(): CategoryOption[] {
  return localCategories.map((c) => ({
    source: 'local',
    categoryId: c.id,
    label: c.name,
    emoji: c.emoji,
  }))
}

/**
 * Pick `count` random categories for the wheel. Categories are unique per
 * match as long as the pool is big enough (75 categories vs a max of 40
 * slices); otherwise the pool wraps around.
 */
export function buildWheelSlices(count: number): WheelSlice[] {
  const pool = shuffle(fullPool())
  const picked: CategoryOption[] = []
  for (let i = 0; i < count; i++) {
    picked.push(pool[i % pool.length])
  }
  return shuffle(picked).map((opt, i) => ({
    id: `slice-${i}`,
    label: opt.label,
    emoji: opt.emoji,
    source: opt.source,
    categoryId: opt.categoryId,
    color: SLICE_COLORS[i % SLICE_COLORS.length],
  }))
}
