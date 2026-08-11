const STORAGE_KEY = 'stw-used-questions-v1'
const MAX_STORED = 150000
const TRIM_TO = 120000

/**
 * Tracks which questions have been served. The session set guarantees no
 * repeats within a match; the persistent set (localStorage) avoids repeats
 * across game nights until a category is exhausted and gets recycled.
 */
class UsedTracker {
  private persistent = new Set<string>()
  private session = new Set<string>()

  constructor() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const ids: unknown = JSON.parse(raw)
        if (Array.isArray(ids)) {
          for (const id of ids) if (typeof id === 'string') this.persistent.add(id)
        }
      }
    } catch {
      // corrupted or unavailable storage: start fresh
    }
  }

  isUsed(id: string): boolean {
    return this.session.has(id) || this.persistent.has(id)
  }

  markUsed(id: string): void {
    this.session.add(id)
    this.persistent.add(id)
    this.save()
  }

  /** Recycle a category's persistent history (session history is kept). */
  clearCategoryPersistent(prefix: string): void {
    for (const id of [...this.persistent]) {
      if (id.startsWith(prefix)) this.persistent.delete(id)
    }
    this.save()
  }

  private save(): void {
    try {
      let ids = [...this.persistent]
      if (ids.length > MAX_STORED) {
        ids = ids.slice(ids.length - TRIM_TO)
        this.persistent = new Set(ids)
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(ids))
    } catch {
      // storage full or unavailable: in-memory tracking still works
    }
  }
}

export const tracker = new UsedTracker()
