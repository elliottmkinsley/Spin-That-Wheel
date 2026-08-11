import { useState } from 'react'
import type { WheelSlice } from '../types'
import Wheel from './Wheel'
import Confetti from './Confetti'

interface Props {
  slices: WheelSlice[]
  playerName: string
  onSliceLanded: (slice: WheelSlice) => void
  onContinue: () => void
}

export default function WheelScreen({ slices, playerName, onSliceLanded, onContinue }: Props) {
  const [landed, setLanded] = useState<WheelSlice | null>(null)
  const [burst, setBurst] = useState(0)

  const handleLanded = (slice: WheelSlice) => {
    setLanded(slice)
    setBurst((b) => b + 1)
    onSliceLanded(slice)
  }

  return (
    <div className="screen wheel-screen">
      <Confetti burst={burst} count={70} originY={0.35} />

      <header className="wheel-heading">
        <h2>
          <span className="accent">{playerName}</span>, spin that wheel!
        </h2>
        {!landed && <p className="hint">Tap the wheel or hit SPIN</p>}
      </header>

      <div className="wheel-stage">
        <Wheel slices={slices} onLanded={handleLanded} />
      </div>

      {landed && (
        <div className="landed-sheet">
          <p className="landed-label">You landed on</p>
          <p className="landed-category" style={{ color: landed.color }}>
            {landed.emoji} {landed.label}
          </p>
          <p className="big-sub">
            Pass the phone to the person across from {playerName} — they'll read the questions.
          </p>
          <button type="button" className="btn btn-primary btn-big" onClick={onContinue}>
            Phone passed — continue
          </button>
        </div>
      )}
    </div>
  )
}
