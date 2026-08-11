/**
 * Shared client for the question-processing scripts: provider settings, a chat
 * call that survives rate limits, a resumable decision cache and a small worker
 * pool. Every endpoint here speaks the OpenAI chat format.
 */

import { readFileSync, existsSync, mkdirSync, appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

export interface Provider {
  url: string
  model: string
  keyEnv: string
  rpm: number
  concurrency: number
}

export const PROVIDERS: Record<string, Provider> = {
  ollama: {
    url: 'http://127.0.0.1:11434/v1/chat/completions',
    model: 'llama3.1:8b',
    keyEnv: 'OLLAMA_KEY',
    rpm: 100000,
    concurrency: 4,
  },
  gemini: {
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    model: 'gemini-2.5-flash-lite',
    keyEnv: 'GEMINI_API_KEY',
    rpm: 15,
    concurrency: 1,
  },
  groq: {
    url: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'llama-3.3-70b-versatile',
    keyEnv: 'GROQ_API_KEY',
    rpm: 25,
    concurrency: 2,
  },
  openrouter: {
    url: 'https://openrouter.ai/api/v1/chat/completions',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    keyEnv: 'OPENROUTER_API_KEY',
    rpm: 15,
    concurrency: 1,
  },
}

export const arg = (name: string, fallback?: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')
    ? process.argv[i + 1]
    : fallback
}

export const flag = (name: string): boolean => process.argv.includes(`--${name}`)

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export function loadEnv(): void {
  for (const file of ['.env.local', '.env']) {
    const path = join(ROOT, file)
    if (!existsSync(path)) continue
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
  }
}

export class Client {
  private readonly provider: Provider
  private readonly key: string
  private readonly model: string

  constructor(provider: Provider, model: string, key: string) {
    this.provider = provider
    this.model = model
    this.key = key
  }

  async chat(messages: { role: string; content: string }[]): Promise<string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (this.key) headers.Authorization = `Bearer ${this.key}`

    for (let attempt = 0; attempt < 5; attempt++) {
      let res: Response
      try {
        res = await fetch(this.provider.url, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: this.model,
            messages,
            temperature: 0,
            response_format: { type: 'json_object' },
          }),
        })
      } catch (err) {
        if (attempt === 4) throw err
        await sleep(2000 * 2 ** attempt)
        continue
      }

      if (res.status === 429 || res.status >= 500) {
        const body = await res.text()
        const wait = Number(res.headers.get('retry-after')) * 1000 || 2000 * 2 ** attempt
        if (res.status === 429 && /quota|per day|daily/i.test(body) && wait > 60_000) {
          throw new Error(`DAILY_QUOTA ${body.slice(0, 160)}`)
        }
        await sleep(wait)
        continue
      }
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`)

      const json = (await res.json()) as { choices?: { message?: { content?: string } }[] }
      return json.choices?.[0]?.message?.content ?? ''
    }
    throw new Error('gave up after 5 attempts')
  }
}

/** Pulls the JSON array out of a reply, fence or wrapper object and all. */
export function parseReply<T extends { id: number }>(raw: string): Map<number, T> {
  const out = new Map<number, T>()
  const text = raw.replace(/```(?:json)?/g, '').trim()
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start < 0 || end < 0) return out
  try {
    for (const row of JSON.parse(text.slice(start, end + 1)) as T[]) {
      if (row && typeof row.id === 'number') out.set(row.id, row)
    }
  } catch {
    /* a malformed batch yields nothing and gets retried on the next run */
  }
  return out
}

/** Append-only decision log, so an interrupted run resumes where it stopped. */
export class JsonlCache<T extends { key: string }> {
  private readonly path: string
  readonly rows = new Map<string, T>()

  constructor(name: string) {
    this.path = join(ROOT, '.cache', name)
    if (!existsSync(this.path)) return
    for (const line of readFileSync(this.path, 'utf8').split('\n')) {
      if (!line.trim()) continue
      try {
        const row = JSON.parse(line) as T
        this.rows.set(row.key, row)
      } catch {
        /* a torn line from an interrupted write */
      }
    }
  }

  get = (key: string): T | undefined => this.rows.get(key)
  has = (key: string): boolean => this.rows.has(key)

  remember(row: T): void {
    this.rows.set(row.key, row)
    const dir = dirname(this.path)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    appendFileSync(this.path, `${JSON.stringify(row)}\n`)
  }
}

/** Runs jobs through a fixed number of workers, respecting a request budget. */
export async function runPool<T>(
  items: T[],
  concurrency: number,
  rpm: number,
  work: (item: T) => Promise<void>,
  stop: () => boolean = () => false,
): Promise<void> {
  const interval = 60_000 / rpm
  let nextSlot = Date.now()
  let cursor = 0

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (cursor < items.length && !stop()) {
        const item = items[cursor++]
        const wait = nextSlot - Date.now()
        nextSlot = Math.max(Date.now(), nextSlot) + interval
        if (wait > 0) await sleep(wait)
        await work(item)
      }
    }),
  )
}
