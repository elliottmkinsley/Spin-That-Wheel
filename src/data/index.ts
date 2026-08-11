import type { LocalCategory } from '../types'

/** Populated by loadQuestionBank(); empty until the lazy chunk arrives. */
export let localCategories: LocalCategory[] = []

let loadPromise: Promise<void> | null = null

/**
 * The question bank is ~90k questions (several MB), so it ships as a separate
 * lazy chunk instead of blocking the initial page load. Call this early (App
 * mount) and await it before building the wheel.
 */
export function loadQuestionBank(): Promise<void> {
  loadPromise ??= import('./questions.json')
    .then((mod) => {
      localCategories = (mod.default as { categories: LocalCategory[] }).categories
    })
    .catch((err: unknown) => {
      loadPromise = null // allow retry on flaky connections
      throw err
    })
  return loadPromise
}
