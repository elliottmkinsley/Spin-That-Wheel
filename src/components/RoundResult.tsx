import { useEffect, useState } from 'react'
import Confetti from './Confetti'
import type { RoundEntry, Verdict } from '../types'

interface Props {
  playerName: string
  points: number
  total: number
  log: RoundEntry[]
  isGameOver: boolean
  nextPlayerName: string
  onNext: () => void
}

const MARK: Record<Verdict, { icon: string; word: string }> = {
  right: { icon: '✓', word: 'Right' },
  wrong: { icon: '✗', word: 'Wrong' },
  skip: { icon: '→', word: 'Skipped' },
}

export default function RoundResult({
  playerName,
  points,
  total,
  log,
  isGameOver,
  nextPlayerName,
  onNext,
}: Props) {
  const [shown, setShown] = useState(0)
  const [burst, setBurst] = useState(0)
  // Open on arrival: seeing what you missed is the point of the screen, and it
  // still leaves the next-player button in reach on a phone.
  const [open, setOpen] = useState(true)

  // Count the score up one by one for a little drama.
  useEffect(() => {
    if (points === 0) return
    let n = 0
    const timer = setInterval(() => {
      n += 1
      setShown(n)
      if (n >= points) {
        clearInterval(timer)
        if (points >= 5) setBurst(1)
      }
    }, 220)
    return () => clearInterval(timer)
  }, [points])

  const emoji = points >= 8 ? '🤯' : points >= 5 ? '🔥' : points > 0 ? '🎉' : '😅'
  const missed = log.filter((e) => e.verdict !== 'right').length

  return (
    <div className="screen center-screen result-screen">
      <Confetti burst={burst} count={110} />
      <div className="pass-icon pop">{emoji}</div>
      <h2>
        <span className="accent">{playerName}</span> scored{' '}
        <span className="score-big" key={shown}>{shown}</span>{' '}
        {points === 1 ? 'point' : 'points'}!
      </h2>
      <p className="big-sub">Total: {total} points</p>

      {log.length > 0 && (
        <div className={`recap ${open ? 'open' : ''}`}>
          <button
            type="button"
            className="recap-toggle"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
          >
            <span>
              📋 Review {log.length} {log.length === 1 ? 'question' : 'questions'}
              <span className="recap-tally">
                {points} right · {missed} missed
              </span>
            </span>
            <span className={`recap-chevron ${open ? 'up' : ''}`}>▾</span>
          </button>

          {open && (
            <ol className="recap-list">
              {log.map((entry, i) => (
                <li key={entry.question.id} className={`recap-item ${entry.verdict}`}>
                  <span className="recap-mark" aria-label={MARK[entry.verdict].word}>
                    {MARK[entry.verdict].icon}
                  </span>
                  <div className="recap-body">
                    <p className="recap-q">
                      <span className="recap-n">{i + 1}.</span> {entry.question.text}
                    </p>
                    <p className="recap-a">{entry.question.answer}</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      <button type="button" className="btn btn-primary btn-big" onClick={onNext}>
        {isGameOver ? 'See final scores 🏆' : `Next up: ${nextPlayerName}`}
      </button>
    </div>
  )
}
