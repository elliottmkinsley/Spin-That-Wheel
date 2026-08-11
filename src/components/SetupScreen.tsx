import { useState } from 'react'
import type { Difficulty, GameSettings, TimerOption } from '../types'

const MIN_PLAYERS = 2
const MAX_PLAYERS = 8
const MIN_ROUNDS = 1
const MAX_ROUNDS = 5

const TIMER_OPTIONS: { value: TimerOption; label: string }[] = [
  { value: 60, label: '1 min' },
  { value: 90, label: '1.5 min' },
  { value: 120, label: '2 min' },
]

const DIFFICULTY_OPTIONS: { value: Difficulty; label: string }[] = [
  { value: 'easy', label: '🌱 Easy' },
  { value: 'medium', label: '😎 Medium' },
  { value: 'hard', label: '🔥 Hard' },
]

const PLAYER_COLORS = ['#ffd43b', '#4dabf7', '#3ddc74', '#ff5d6c', '#b34ce0', '#ffa94d', '#63e6be', '#f783ac']

interface Props {
  defaults: GameSettings | null
  onStart: (settings: GameSettings) => void
}

export default function SetupScreen({ defaults, onStart }: Props) {
  const [playerCount, setPlayerCount] = useState(
    defaults && defaults.playerNames.length >= MIN_PLAYERS ? defaults.playerNames.length : 4,
  )
  const [names, setNames] = useState<string[]>(() => {
    const base = Array.from({ length: MAX_PLAYERS }, () => '')
    defaults?.playerNames.forEach((n, i) => {
      if (i < MAX_PLAYERS) base[i] = n
    })
    return base
  })
  const [rounds, setRounds] = useState(defaults?.rounds ?? 3)
  const [timer, setTimer] = useState<TimerOption>(defaults?.timerSeconds ?? 60)
  const [difficulty, setDifficulty] = useState<Difficulty>(defaults?.difficulty ?? 'medium')

  const setName = (index: number, value: string) => {
    setNames((prev) => prev.map((n, i) => (i === index ? value : n)))
  }

  const start = () => {
    onStart({
      playerNames: names
        .slice(0, playerCount)
        .map((n, i) => n.trim() || `Player ${i + 1}`),
      rounds,
      timerSeconds: timer,
      difficulty,
    })
  }

  return (
    <div className="screen setup-screen">
      <header className="app-title">
        <div className="title-wheel">🎡</div>
        <h1>
          Spin That <span className="accent">Wheel</span>
        </h1>
        <p className="tagline">Pass-the-phone party trivia</p>
      </header>

      <section className="setup-section">
        <div className="stepper-row">
          <span className="setup-label">Players</span>
          <div className="stepper">
            <button
              type="button"
              onClick={() => setPlayerCount((c) => Math.max(MIN_PLAYERS, c - 1))}
              disabled={playerCount <= MIN_PLAYERS}
            >
              −
            </button>
            <span className="stepper-value">{playerCount}</span>
            <button
              type="button"
              onClick={() => setPlayerCount((c) => Math.min(MAX_PLAYERS, c + 1))}
              disabled={playerCount >= MAX_PLAYERS}
            >
              +
            </button>
          </div>
        </div>

        <div className="name-list">
          {Array.from({ length: playerCount }, (_, i) => (
            <div className="name-row" key={i}>
              <span
                className="name-number"
                style={{ background: PLAYER_COLORS[i], color: '#1a1535' }}
              >
                {i + 1}
              </span>
              <input
                type="text"
                value={names[i]}
                maxLength={16}
                placeholder={`Player ${i + 1}`}
                onChange={(e) => setName(i, e.target.value)}
              />
            </div>
          ))}
        </div>
        <p className="hint">Names are in turn order — player 1 spins first.</p>
      </section>

      <section className="setup-section">
        <div className="stepper-row">
          <span className="setup-label">Rounds each</span>
          <div className="stepper">
            <button
              type="button"
              onClick={() => setRounds((r) => Math.max(MIN_ROUNDS, r - 1))}
              disabled={rounds <= MIN_ROUNDS}
            >
              −
            </button>
            <span className="stepper-value">{rounds}</span>
            <button
              type="button"
              onClick={() => setRounds((r) => Math.min(MAX_ROUNDS, r + 1))}
              disabled={rounds >= MAX_ROUNDS}
            >
              +
            </button>
          </div>
        </div>
        <p className="hint">
          The wheel will have {playerCount * rounds} categories — one per spin.
        </p>
      </section>

      <section className="setup-section">
        <span className="setup-label">Trivia timer</span>
        <div className="segmented">
          {TIMER_OPTIONS.map((opt) => (
            <button
              type="button"
              key={opt.value}
              className={timer === opt.value ? 'active' : ''}
              onClick={() => setTimer(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      <section className="setup-section">
        <span className="setup-label">Difficulty</span>
        <div className="segmented">
          {DIFFICULTY_OPTIONS.map((opt) => (
            <button
              type="button"
              key={opt.value}
              className={difficulty === opt.value ? 'active' : ''}
              onClick={() => setDifficulty(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      <button type="button" className="btn btn-primary btn-big btn-glow" onClick={start}>
        Start Game 🎉
      </button>
    </div>
  )
}
