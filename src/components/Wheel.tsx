import { useEffect, useMemo, useRef, useState } from 'react'
import type { WheelSlice } from '../types'
import { sfx, haptic } from '../sfx'

interface Props {
  slices: WheelSlice[]
  onLanded: (slice: WheelSlice) => void
}

/* Geometry, in viewBox units. The SVG scales to whatever size the wheel gets. */
const R = 150 // slice radius
const RIM_OUTER = 170 // outside edge of the bezel
const PEG_R = 157 // pegs sit in the bezel, between slices and rim
const TEXT_INNER = 42 // labels start clear of the hub
const TEXT_OUTER = 125 // ...and stop before the emoji
const EMOJI_R = 139 // emoji rides near the rim, above the text

/* Rough metrics for the bold label font, used to fit text without measuring. */
const CHAR_WIDTH = 0.55
const LINE_HEIGHT = 1.1
const MIN_FONT = 6.5
const MAX_FONT = 15

function polar(angleDeg: number, r: number): [number, number] {
  const rad = (angleDeg * Math.PI) / 180
  // 0 degrees = straight up (where the pointer is), increasing clockwise
  return [Math.sin(rad) * r, -Math.cos(rad) * r]
}

function slicePath(startAngle: number, endAngle: number, radius: number): string {
  const [x1, y1] = polar(startAngle, radius)
  const [x2, y2] = polar(endAngle, radius)
  const largeArc = endAngle - startAngle > 180 ? 1 : 0
  return `M 0 0 L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} Z`
}

/** Splits a label into `count` lines, keeping them as even as possible. */
function wrapLines(label: string, count: number): string[] {
  const words = label.split(' ')
  if (count === 1) return [label]
  if (words.length < count) return []

  const target = label.length / count
  const lines: string[] = []
  let current = ''
  for (let i = 0; i < words.length; i++) {
    const remainingLines = count - lines.length
    const remainingWords = words.length - i
    const next = current ? `${current} ${words[i]}` : words[i]
    // Leave at least one word for each line still to come.
    const mustBreak = remainingWords < remainingLines
    if (current && (mustBreak || next.length > target * 1.35)) {
      lines.push(current)
      current = words[i]
    } else {
      current = next
    }
    if (lines.length === count - 1) {
      current = words.slice(i + 1).reduce((acc, w) => `${acc} ${w}`, current)
      break
    }
  }
  if (current) lines.push(current)
  return lines.length === count ? lines : []
}

interface Label {
  lines: string[]
  fontSize: number
}

/**
 * Fits a category name inside its slice. Text runs along the radius, so the
 * radial gap limits how long each line can be, while the arc width limits how
 * many lines stack. We try 1-3 lines and keep whichever reads biggest.
 */
function layoutLabel(label: string, step: number): Label {
  const radial = TEXT_OUTER - TEXT_INNER
  const midRadius = (TEXT_INNER + TEXT_OUTER) / 2
  const arc = 2 * midRadius * Math.sin((step * Math.PI) / 360)

  let best: Label = { lines: [label], fontSize: 0 }
  for (let count = 1; count <= 3; count++) {
    const lines = wrapLines(label, count)
    if (!lines.length) continue
    const longest = Math.max(...lines.map((l) => l.length))
    const byLength = radial / (longest * CHAR_WIDTH)
    const byArc = arc / (count * LINE_HEIGHT)
    const fontSize = Math.min(byLength, byArc, MAX_FONT)
    if (fontSize > best.fontSize) best = { lines, fontSize }
  }

  // Too cramped to shrink further — trim the text instead of going unreadable.
  if (best.fontSize < MIN_FONT) {
    const maxChars = Math.max(4, Math.floor(radial / (MIN_FONT * CHAR_WIDTH)))
    return {
      fontSize: MIN_FONT,
      lines: best.lines.map((l) => (l.length > maxChars ? `${l.slice(0, maxChars - 1)}…` : l)),
    }
  }
  return best
}

/** Deceleration curve — fast launch, long satisfying slowdown. */
function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 4)
}

export default function Wheel({ slices, onLanded }: Props) {
  const [spinning, setSpinning] = useState(false)
  const [winnerIndex, setWinnerIndex] = useState<number | null>(null)

  const discRef = useRef<HTMLDivElement>(null)
  const flapperRef = useRef<SVGGElement>(null)
  const rafRef = useRef(0)
  const rotationRef = useRef(0)

  const n = slices.length
  const step = 360 / n

  const labels = useMemo(
    () => slices.map((s) => layoutLabel(s.label, step)),
    [slices, step],
  )
  const emojiSize = useMemo(() => {
    const arc = 2 * EMOJI_R * Math.sin((step * Math.PI) / 360)
    // Keep the icon in proportion with the labels; on a crowded wheel an
    // emoji sized purely by the arc dwarfs the text next to it.
    const smallestLabel = Math.min(...labels.map((l) => l.fontSize))
    return Math.max(7, Math.min(arc * 0.8, smallestLabel * 1.9, 21))
  }, [step, labels])

  useEffect(() => () => cancelAnimationFrame(rafRef.current), [])

  const spin = () => {
    if (spinning || winnerIndex !== null) return
    setSpinning(true)

    const winner = Math.floor(Math.random() * n)
    const center = winner * step + step / 2
    const jitter = (Math.random() - 0.5) * step * 0.6
    const turns = 5 + Math.floor(Math.random() * 3)
    const from = rotationRef.current
    const target = turns * 360 + (360 - center) + jitter
    const total = target - (from % 360)
    const duration = 4200 + Math.random() * 800

    const start = performance.now()
    // Pegs sit on the slice boundaries, so a peg meets the flapper every time
    // the rotation crosses a multiple of the slice angle.
    let lastPeg = Math.floor(from / step)

    const frame = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      const rotation = from + total * easeOut(t)
      rotationRef.current = rotation
      if (discRef.current) discRef.current.style.transform = `rotate(${rotation}deg)`

      const peg = Math.floor(rotation / step)
      if (peg !== lastPeg) {
        // Remaining travel per frame approximates speed; the sound and the
        // flapper's kick both ease off as the wheel slows.
        const speed = Math.min(1, (1 - t) ** 1.5 + 0.08)
        lastPeg = peg
        sfx.tick(speed)
        const flapper = flapperRef.current
        if (flapper) {
          flapper.classList.remove('kick')
          void flapper.getBoundingClientRect() // restart the animation
          flapper.classList.add('kick')
        }
      }

      if (t < 1) {
        rafRef.current = requestAnimationFrame(frame)
      } else {
        setSpinning(false)
        setWinnerIndex(winner)
        sfx.land()
        haptic([20, 60, 30])
        onLanded(slices[winner])
      }
    }
    rafRef.current = requestAnimationFrame(frame)
  }

  const done = winnerIndex !== null

  return (
    <div className="wheel-area">
      <div
        className={`wheel-disc ${spinning ? 'is-spinning' : ''}`}
        ref={discRef}
        onClick={spin}
        role="button"
        aria-label="Spin the wheel"
      >
        <svg viewBox="-182 -182 364 364">
          <defs>
            <linearGradient id="bezel" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#5b4aa8" />
              <stop offset="45%" stopColor="#2a1f57" />
              <stop offset="100%" stopColor="#150f33" />
            </linearGradient>
            <radialGradient id="shade" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="rgba(255,255,255,0.16)" />
              <stop offset="55%" stopColor="rgba(255,255,255,0)" />
              <stop offset="93%" stopColor="rgba(0,0,0,0.16)" />
              <stop offset="100%" stopColor="rgba(0,0,0,0.34)" />
            </radialGradient>
            <linearGradient id="gloss" x1="0" y1="0" x2="0.3" y2="1">
              <stop offset="0%" stopColor="rgba(255,255,255,0.30)" />
              <stop offset="42%" stopColor="rgba(255,255,255,0.05)" />
              <stop offset="60%" stopColor="rgba(255,255,255,0)" />
            </linearGradient>
          </defs>

          <circle cx="0" cy="0" r={RIM_OUTER} fill="url(#bezel)" />
          <circle
            cx="0"
            cy="0"
            r={RIM_OUTER - 1}
            fill="none"
            stroke="rgba(255,255,255,0.22)"
            strokeWidth="1.5"
          />

          {n === 1 ? (
            <circle cx="0" cy="0" r={R} fill={slices[0].color} />
          ) : (
            slices.map((slice, i) => (
              <path
                key={slice.id}
                className={done && i !== winnerIndex ? 'slice-dim' : 'slice'}
                d={slicePath(i * step, (i + 1) * step, R)}
                fill={slice.color}
                stroke="rgba(21,15,51,0.85)"
                strokeWidth="1.5"
              />
            ))
          )}

          <circle cx="0" cy="0" r={R} fill="url(#shade)" pointerEvents="none" />

          {slices.map((slice, i) => {
            const mid = i * step + step / 2
            const [ex, ey] = polar(mid, EMOJI_R)
            const [tx, ty] = polar(mid, (TEXT_INNER + TEXT_OUTER) / 2)
            const flip = mid > 180
            const rot = flip ? mid + 90 : mid - 90
            const { lines, fontSize } = labels[i]
            const lineGap = fontSize * LINE_HEIGHT
            return (
              <g
                key={slice.id}
                className={done && i !== winnerIndex ? 'slice-dim' : undefined}
                pointerEvents="none"
              >
                <text
                  x={ex}
                  y={ey}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={emojiSize}
                  transform={`rotate(${mid} ${ex} ${ey})`}
                >
                  {slice.emoji}
                </text>
                <text
                  x={tx}
                  y={ty}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={fontSize}
                  fontWeight="800"
                  fill="#1a1535"
                  transform={`rotate(${rot} ${tx} ${ty})`}
                >
                  {lines.map((line, li) => (
                    <tspan
                      key={li}
                      x={tx}
                      dy={li === 0 ? (-(lines.length - 1) * lineGap) / 2 : lineGap}
                    >
                      {line}
                    </tspan>
                  ))}
                </text>
              </g>
            )
          })}

          {/* Pegs: one per slice boundary, and what the flapper strikes. */}
          {slices.map((slice, i) => {
            const [px, py] = polar(i * step, PEG_R)
            return (
              <g key={`peg-${slice.id}`} pointerEvents="none">
                <circle cx={px} cy={py} r="3.6" fill="rgba(0,0,0,0.35)" />
                <circle cx={px - 0.5} cy={py - 0.7} r="3" fill="#f3efff" />
              </g>
            )
          })}

          {/* Gloss sweep sits above everything for a glassy finish. */}
          <circle cx="0" cy="0" r={RIM_OUTER - 2} fill="url(#gloss)" pointerEvents="none" />
        </svg>
      </div>

      {/* Flapper and hub stay upright, so they live outside the rotating disc. */}
      <svg className="wheel-overlay" viewBox="-182 -182 364 364" aria-hidden="true">
        <g ref={flapperRef} className="flapper">
          <path
            d="M 0 -140 L 16 -182 L -16 -182 Z"
            fill="var(--accent)"
            stroke="rgba(0,0,0,0.45)"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <path d="M -2 -147 L 7 -176 L -3 -176 Z" fill="rgba(255,255,255,0.5)" />
        </g>
      </svg>

      <button
        type="button"
        className={`wheel-hub ${spinning ? 'is-spinning' : ''}`}
        onClick={spin}
        disabled={spinning || done}
        aria-label="Spin the wheel"
      >
        {done ? '🎉' : spinning ? '···' : 'SPIN'}
      </button>
    </div>
  )
}
