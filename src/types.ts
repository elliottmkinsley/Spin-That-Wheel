export type Difficulty = 'easy' | 'medium' | 'hard'

export interface Question {
  id: string
  text: string
  answer: string
}

export interface RawQuestion {
  q: string
  a: string
  d: Difficulty
}

export interface LocalCategory {
  id: string
  name: string
  emoji: string
  questions: RawQuestion[]
}

export interface WheelSlice {
  id: string
  label: string
  emoji: string
  source: 'local' | 'api'
  categoryId: string
  color: string
}

export interface Player {
  name: string
  score: number
}

export type Verdict = 'right' | 'wrong' | 'skip'

/** One judged question, kept so the round can be replayed on the recap screen. */
export interface RoundEntry {
  question: Question
  verdict: Verdict
}

export type TimerOption = 60 | 90 | 120

export interface GameSettings {
  playerNames: string[]
  rounds: number
  timerSeconds: TimerOption
  difficulty: Difficulty
}

export type Phase =
  | 'setup'
  | 'passToSpinner'
  | 'spin'
  | 'passToReader'
  | 'trivia'
  | 'roundResult'
  | 'scoreboard'
