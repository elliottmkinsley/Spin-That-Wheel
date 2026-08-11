/**
 * Duplicate detection for trivia questions.
 *
 * A candidate is a duplicate of an existing question when:
 *  1. the normalized question text matches exactly, or
 *  2. the token sets are nearly identical (Jaccard >= 0.8), or
 *  3. the answers match and the questions are moderately similar
 *     (Jaccard >= 0.3) — catches rewordings of the same fact.
 *
 * Wording similarity alone requires a very high bar because short trivia
 * questions share many tokens ("largest planet" vs "how many planets").
 *
 * QuestionIndex uses an exact-text map, a token inverted index, and
 * answer-group buckets so lookups stay fast at 10,000+ questions.
 */

const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'in', 'on', 'at', 'is', 'are', 'was', 'were', 'be',
  'what', 'whats', 'which', 'who', 'whos', 'whose', 'how', 'why', 'when', 'where',
  'do', 'does', 'did', 'done', 'can', 'could', 'would', 'should', 'will',
  'to', 'for', 'and', 'or', 'not', 'no', 'it', 'its', 'this', 'that', 'these',
  'you', 'your', 'yours', 'we', 'our', 'they', 'their', 'he', 'his', 'she', 'her',
  'with', 'from', 'by', 'as', 'but', 'if', 'than', 'then', 'so', 'up', 'out',
  'name', 'named', 'called', 'call', 'famous', 'famously', 'known', 'world',
  'true', 'false', 'most', 'more', 'many', 'much',
])

function stem(token: string): string {
  if (token.length > 5 && token.endsWith('ing')) return token.slice(0, -3)
  if (token.length > 4 && token.endsWith('ed')) return token.slice(0, -2)
  if (token.length > 3 && token.endsWith('es')) return token.slice(0, -2)
  if (token.length > 3 && token.endsWith('s')) return token.slice(0, -1)
  return token
}

export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function tokenize(s: string): Set<string> {
  const tokens = new Set<string>()
  for (const raw of normalizeText(s).split(' ')) {
    if (!raw || STOPWORDS.has(raw)) continue
    tokens.add(stem(raw))
  }
  return tokens
}

export interface IndexedQuestion {
  q: string
  a: string
  categoryId: string
  norm: string
  tokens: Set<string>
  normAnswer: string
}

export function indexQuestion(q: string, a: string, categoryId: string): IndexedQuestion {
  return {
    q,
    a,
    categoryId,
    norm: normalizeText(q),
    tokens: tokenize(q),
    normAnswer: normalizeText(a),
  }
}

export interface DuplicateMatch {
  existing: IndexedQuestion
  reason: string
}

export class QuestionIndex {
  private byNorm = new Map<string, IndexedQuestion>()
  private byToken = new Map<string, IndexedQuestion[]>()
  private byAnswer = new Map<string, IndexedQuestion[]>()

  add(q: IndexedQuestion): void {
    if (!this.byNorm.has(q.norm)) this.byNorm.set(q.norm, q)
    for (const t of q.tokens) {
      const list = this.byToken.get(t)
      if (list) list.push(q)
      else this.byToken.set(t, [q])
    }
    const answerList = this.byAnswer.get(q.normAnswer)
    if (answerList) answerList.push(q)
    else this.byAnswer.set(q.normAnswer, [q])
  }

  findDuplicate(candidate: IndexedQuestion): DuplicateMatch | null {
    const exact = this.byNorm.get(candidate.norm)
    if (exact) return { existing: exact, reason: 'identical text' }

    // Count shared tokens per existing question via the inverted index.
    // Very common tokens (huge posting lists) are skipped for speed at
    // 50k+ scale; true near-duplicates always share rarer tokens too.
    const shared = new Map<IndexedQuestion, number>()
    for (const t of candidate.tokens) {
      const list = this.byToken.get(t)
      if (!list || list.length > 400) continue
      for (const e of list) shared.set(e, (shared.get(e) ?? 0) + 1)
    }

    for (const [existing, intersection] of shared) {
      const union = candidate.tokens.size + existing.tokens.size - intersection
      if (union > 0 && intersection / union >= 0.8) {
        return {
          existing,
          reason: `near-identical wording (similarity ${(intersection / union).toFixed(2)})`,
        }
      }
    }

    // Same-answer rule: compute exact Jaccard within the answer bucket so
    // the common-token skip above can't weaken this check.
    for (const existing of this.byAnswer.get(candidate.normAnswer) ?? []) {
      let intersection = 0
      for (const t of candidate.tokens) if (existing.tokens.has(t)) intersection++
      const union = candidate.tokens.size + existing.tokens.size - intersection
      const sim = union > 0 ? intersection / union : 0
      if (sim >= 0.3) {
        return { existing, reason: `same answer, similar question (similarity ${sim.toFixed(2)})` }
      }
    }

    return null
  }
}
