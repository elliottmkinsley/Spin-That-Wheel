import { useEffect, useState } from 'react'
import Confetti from './Confetti'

interface Props {
  playerName: string
  points: number
  total: number
  isGameOver: boolean
  nextPlayerName: string
  onNext: () => void
}

export default function RoundResult({
  playerName,
  points,
  total,
  isGameOver,
  nextPlayerName,
  onNext,
}: Props) {
  const [shown, setShown] = useState(0)
  const [burst, setBurst] = useState(0)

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

  return (
    <div className="screen center-screen">
      <Confetti burst={burst} count={110} />
      <div className="pass-icon pop">{emoji}</div>
      <h2>
        <span className="accent">{playerName}</span> scored{' '}
        <span className="score-big" key={shown}>{shown}</span>{' '}
        {points === 1 ? 'point' : 'points'}!
      </h2>
      <p className="big-sub">Total: {total} points</p>
      <button type="button" className="btn btn-primary btn-big" onClick={onNext}>
        {isGameOver ? 'See final scores 🏆' : `Next up: ${nextPlayerName}`}
      </button>
    </div>
  )
}
