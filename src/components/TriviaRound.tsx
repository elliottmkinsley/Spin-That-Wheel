import { useEffect, useRef, useState } from 'react'
import type { Question, RoundEntry, Verdict, WheelSlice } from '../types'
import type { QuestionQueue } from '../questions/provider'
import { sfx, haptic } from '../sfx'

interface Props {
  queue: QuestionQueue | null
  playerName: string
  slice: WheelSlice
  seconds: number
  onEnd: (points: number, log: RoundEntry[]) => void
}

interface FloatMarker {
  id: number
  kind: Verdict
}

export default function TriviaRound({ queue, playerName, slice, seconds, onEnd }: Props) {
  const [current, setCurrent] = useState<Question | null>(null)
  const [points, setPoints] = useState(0)
  const [remaining, setRemaining] = useState(seconds)
  const [floats, setFloats] = useState<FloatMarker[]>([])
  const [timeUp, setTimeUp] = useState(false)
  const [log, setLog] = useState<RoundEntry[]>([])

  const pointsRef = useRef(0)
  const logRef = useRef<RoundEntry[]>([])
  const endedRef = useRef(false)
  const startedRef = useRef(false)
  const floatIdRef = useRef(0)

  const finish = () => {
    if (endedRef.current) return
    endedRef.current = true
    onEnd(pointsRef.current, logRef.current)
  }
  const finishRef = useRef(finish)
  finishRef.current = finish

  // Kick off the first question and the countdown once the queue is loaded.
  useEffect(() => {
    if (!queue || startedRef.current) return
    startedRef.current = true
    setCurrent(queue.next())

    const deadline = Date.now() + seconds * 1000
    const timer = setInterval(() => {
      const left = Math.max(0, (deadline - Date.now()) / 1000)
      setRemaining(left)
      if (left <= 0) {
        clearInterval(timer)
        setTimeUp(true)
        sfx.timeUp()
        haptic([60, 60, 120])
        // Brief "time's up" beat before the score screen.
        setTimeout(() => finishRef.current(), 900)
      }
    }, 200)
    return () => clearInterval(timer)
  }, [queue, seconds])

  const advance = (verdict: Verdict) => {
    if (!queue || !current || endedRef.current || timeUp) return

    if (verdict === 'right') {
      pointsRef.current += 1
      setPoints(pointsRef.current)
      sfx.right()
      haptic(20)
    } else if (verdict === 'wrong') {
      sfx.wrong()
      haptic(40)
    }

    logRef.current = [...logRef.current, { question: current, verdict }]
    setLog(logRef.current)

    if (verdict !== 'skip') {
      const id = ++floatIdRef.current
      setFloats((f) => [...f, { id, kind: verdict }])
      setTimeout(() => setFloats((f) => f.filter((m) => m.id !== id)), 900)
    }

    if (queue.size < 5) queue.topUpFromLocal()
    const next = queue.next()
    if (next) {
      setCurrent(next)
    } else {
      finish()
    }
  }

  const undo = () => {
    if (!queue || endedRef.current || timeUp) return
    const last = logRef.current[logRef.current.length - 1]
    if (!last) return

    // The question on screen was never judged, so it goes back to the front of
    // the line and gets asked again after the correction.
    if (current) queue.pushFront(current)

    if (last.verdict === 'right') {
      pointsRef.current -= 1
      setPoints(pointsRef.current)
    }
    logRef.current = logRef.current.slice(0, -1)
    setLog(logRef.current)
    setCurrent(last.question)
    setFloats([])
    sfx.undo()
    haptic(30)
  }

  if (!queue) {
    return (
      <div className="screen center-screen">
        <div className="pass-icon spin-emoji">🎡</div>
        <h2>Loading questions…</h2>
      </div>
    )
  }

  const pct = Math.max(0, Math.min(100, (remaining / seconds) * 100))
  const urgent = remaining <= 10 && !timeUp
  const qLen = current?.text.length ?? 0
  const qSize = qLen > 150 ? 'q-small' : qLen > 90 ? 'q-medium' : ''
  const canUndo = log.length > 0 && !timeUp

  return (
    <div className="screen trivia-screen">
      <div className="trivia-header">
        <div className="trivia-meta">
          <span className="trivia-player">{playerName}</span>
          <span className="trivia-category" style={{ color: slice.color }}>
            {slice.emoji} {slice.label}
          </span>
        </div>
        <div className={`trivia-clock ${urgent ? 'urgent' : ''}`}>{Math.ceil(remaining)}s</div>
      </div>
      <div className="timer-bar">
        <div className={`timer-fill ${urgent ? 'urgent' : ''}`} style={{ width: `${pct}%` }} />
      </div>

      <div className="trivia-score">
        <span>
          Score this round: <strong key={points} className="score-bump">{points}</strong>
        </span>
        {floats.map((f) => (
          <span key={f.id} className={`float-marker ${f.kind}`}>
            {f.kind === 'right' ? '+1' : '✗'}
          </span>
        ))}
        <button
          type="button"
          className="undo-btn"
          onClick={undo}
          disabled={!canUndo}
          aria-label="Undo last answer"
        >
          ↩ Undo
        </button>
      </div>

      {current && (
        <div className={`question-card ${qSize}`} key={current.id}>
          <p className="question-text">{current.text}</p>
          <div className="answer-box">
            <span className="answer-label">Answer</span>
            <p className="answer-text">{current.answer}</p>
          </div>
        </div>
      )}

      {timeUp && (
        <div className="timeup-overlay">
          <span>⏰ Time's up!</span>
        </div>
      )}

      <div className="judge-buttons">
        <button type="button" className="btn judge-right" onClick={() => advance('right')}>
          ✓ Right
        </button>
        <button type="button" className="btn judge-wrong" onClick={() => advance('wrong')}>
          ✗ Wrong
        </button>
        <button type="button" className="btn judge-skip" onClick={() => advance('skip')}>
          → Skip
        </button>
      </div>
    </div>
  )
}
