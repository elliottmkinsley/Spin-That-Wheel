import { useEffect, useState } from 'react'
import type { Player } from '../types'
import Confetti from './Confetti'
import { sfx } from '../sfx'

interface Props {
  players: Player[]
  onPlayAgain: () => void
}

const MEDALS = ['🥇', '🥈', '🥉']

export default function Scoreboard({ players, onPlayAgain }: Props) {
  const [burst, setBurst] = useState(0)

  const ranked = [...players].sort((a, b) => b.score - a.score)
  const topScore = ranked[0]?.score ?? 0
  const winners = ranked.filter((p) => p.score === topScore)

  useEffect(() => {
    sfx.fanfare()
    setBurst(1)
    const again = setTimeout(() => setBurst(2), 1400)
    return () => clearTimeout(again)
  }, [])

  return (
    <div className="screen center-screen scoreboard-screen">
      <Confetti burst={burst} count={130} originY={0.2} />
      <div className="pass-icon trophy-drop">🏆</div>
      <h2>
        {winners.length > 1 ? (
          <>It's a tie!</>
        ) : (
          <>
            <span className="accent">{winners[0].name}</span> wins!
          </>
        )}
      </h2>
      <ul className="score-list">
        {ranked.map((p, i) => {
          const rank = ranked.findIndex((r) => r.score === p.score)
          return (
            <li
              key={`${p.name}-${i}`}
              className={rank === 0 ? 'winner-row' : ''}
              style={{ animationDelay: `${0.15 + i * 0.12}s` }}
            >
              <span className="score-medal">{MEDALS[rank] ?? `${rank + 1}.`}</span>
              <span className="score-name">{p.name}</span>
              <span className="score-points">{p.score}</span>
            </li>
          )
        })}
      </ul>
      <button type="button" className="btn btn-primary btn-big" onClick={onPlayAgain}>
        Play Again 🎡
      </button>
    </div>
  )
}
