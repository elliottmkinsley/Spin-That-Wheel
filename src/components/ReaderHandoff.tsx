import type { WheelSlice } from '../types'

interface Props {
  playerName: string
  slice: WheelSlice
  timerSeconds: number
  onStart: () => void
}

export default function ReaderHandoff({ playerName, slice, timerSeconds, onStart }: Props) {
  const minutes = timerSeconds / 60
  return (
    <div className="screen center-screen">
      <div className="pass-icon">🎤</div>
      <h2>You're the reader!</h2>
      <p className="landed-category" style={{ color: slice.color }}>
        {slice.emoji} {slice.label}
      </p>
      <div className="reader-rules">
        <p>
          Read each question out loud to <strong>{playerName}</strong>. The answer is shown
          just for you.
        </p>
        <p>
          Tap <strong>Right</strong> when they nail it (+1 point), <strong>Wrong</strong> or{' '}
          <strong>Skip</strong> to move on (no points).
        </p>
        <p>
          You have <strong>{minutes === 1.5 ? '1.5 minutes' : `${minutes} minute${minutes > 1 ? 's' : ''}`}</strong>{' '}
          — answer as many as you can!
        </p>
      </div>
      <button type="button" className="btn btn-primary btn-big" onClick={onStart}>
        Start Trivia
      </button>
    </div>
  )
}
