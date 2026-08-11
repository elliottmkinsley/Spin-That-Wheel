import type { Difficulty, Question, WheelSlice } from '../types'
import { localCategories } from '../data'
import { tracker } from './tracker'
import { hashText } from './hash'

const MIN_QUESTIONS = 12

export function shuffle<T>(arr: T[]): T[] {
  const out = [...arr]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const FALLBACK_ORDER: Record<Difficulty, Difficulty[]> = {
  easy: ['easy', 'medium', 'hard'],
  medium: ['medium', 'easy', 'hard'],
  hard: ['hard', 'medium', 'easy'],
}

function categoryQuestions(categoryId: string, difficulty: Difficulty): Question[] {
  const cat = localCategories.find((c) => c.id === categoryId)
  if (!cat) return []

  const build = (): Question[] => {
    const out: Question[] = []
    for (const d of FALLBACK_ORDER[difficulty]) {
      const batch = cat.questions
        .filter((raw) => raw.d === d)
        .map((raw) => ({ id: `local:${cat.id}:${hashText(raw.q)}`, text: raw.q, answer: raw.a }))
        .filter((q) => !tracker.isUsed(q.id))
      out.push(...shuffle(batch))
    }
    return out
  }

  let questions = build()
  if (questions.length < MIN_QUESTIONS) {
    // Category nearly exhausted across past games: recycle its history.
    // Session-used questions stay filtered, so no repeats within this match.
    tracker.clearCategoryPersistent(`local:${cat.id}:`)
    questions = build()
  }
  return questions
}

/** Unused questions pulled from every local category, for emergency top-ups. */
export function grabBagQuestions(difficulty: Difficulty, limit: number): Question[] {
  const out: Question[] = []
  for (const d of FALLBACK_ORDER[difficulty]) {
    const batch: Question[] = []
    for (const cat of localCategories) {
      for (const raw of cat.questions) {
        if (raw.d !== d) continue
        const id = `local:${cat.id}:${hashText(raw.q)}`
        if (!tracker.isUsed(id)) batch.push({ id, text: raw.q, answer: raw.a })
      }
    }
    out.push(...shuffle(batch))
    if (out.length >= limit) break
  }
  return out.slice(0, limit)
}

/**
 * A queue of questions for one trivia round. Every question served is marked
 * used (in-memory and localStorage) so it never repeats. If the primary
 * source runs low the queue tops itself up so the timer never stalls.
 */
export class QuestionQueue {
  private queue: Question[] = []
  private slice: WheelSlice
  private difficulty: Difficulty

  constructor(slice: WheelSlice, difficulty: Difficulty) {
    this.slice = slice
    this.difficulty = difficulty
  }

  async init(): Promise<void> {
    this.append(categoryQuestions(this.slice.categoryId, this.difficulty))
    if (this.queue.length < MIN_QUESTIONS) {
      this.append(grabBagQuestions(this.difficulty, 40))
    }
  }

  private append(questions: Question[]): void {
    const have = new Set(this.queue.map((q) => q.id))
    for (const q of questions) {
      if (!have.has(q.id) && !tracker.isUsed(q.id)) {
        this.queue.push(q)
        have.add(q.id)
      }
    }
  }

  next(): Question | null {
    const q = this.queue.shift() ?? null
    if (q) tracker.markUsed(q.id)
    return q
  }

  /** Return an unjudged question to the front of the line, for undo. */
  pushFront(question: Question): void {
    this.queue.unshift(question)
  }

  topUpFromLocal(): void {
    this.append(grabBagQuestions(this.difficulty, 30))
  }

  get size(): number {
    return this.queue.length
  }
}
