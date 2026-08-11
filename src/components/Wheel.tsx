import { useEffect, useMemo, useRef, useState } from 'react'
import type { WheelSlice } from '../types'
import { sfx, haptic, hapticTick } from '../sfx'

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

/* --- Spin curve --------------------------------------------------------- */

const SPIN_SAMPLES = 900
/** Fraction of the spin spent winding up to full speed. */
const LAUNCH = 0.08
/** How hard drag bleeds the speed away. Higher stops sooner but feels deader. */
const FRICTION = 1.85
/** A short back-swing before the throw, the way you'd load up a real wheel. */
const WINDUP_MS = 240
const WINDUP_DEG = 12

/**
 * Position over time, integrated from a velocity profile rather than picked
 * from a stock easing curve: the wheel is thrown up to speed, then friction
 * eats it away, leaving the last few pegs to crawl past one at a time.
 */
const SPIN_CURVE = (() => {
  const pos = new Float64Array(SPIN_SAMPLES + 1)
  let travelled = 0
  for (let i = 0; i <= SPIN_SAMPLES; i++) {
    const t = i / SPIN_SAMPLES
    const s = Math.min(1, t / LAUNCH)
    const throwSpeed = s * s * (3 - 2 * s)
    travelled += throwSpeed * Math.pow(1 - t, FRICTION)
    pos[i] = travelled
  }
  for (let i = 0; i <= SPIN_SAMPLES; i++) pos[i] /= travelled
  return pos
})()

function spinCurve(t: number): number {
  const x = Math.max(0, Math.min(1, t)) * SPIN_SAMPLES
  const i = Math.floor(x)
  if (i >= SPIN_SAMPLES) return 1
  return SPIN_CURVE[i] + (SPIN_CURVE[i + 1] - SPIN_CURVE[i]) * (x - i)
}

/* --- Flapper physics ---------------------------------------------------- */

const PIVOT_Y = -177 // the flapper swings from a boss just outside the rim
const FLAP_MAX = 17 // how far a peg can shove it, in degrees
const FLAP_K = 1150 // spring pulling it back to rest
const FLAP_DAMP = 27 // ...and the damping on that spring
/** Fraction of the gap between pegs that the flapper spends riding up one. */
const CONTACT = 0.42
/** How long the wheel rocks into its detent once the spin proper is over. */
const SETTLE_MS = 620

/**
 * A tapered blade hanging from the pivot boss. It reaches past the peg ring at
 * PEG_R, the way a real prize wheel's flapper lies over the pegs rather than
 * stopping short of them, so pegs pass underneath and shove it aside.
 */
const BLADE = 'M -7.6 -178 L 7.6 -178 L 3.4 -143 A 3.4 3.4 0 0 1 -3.4 -143 Z'

export default function Wheel({ slices, onLanded }: Props) {
  const [spinning, setSpinning] = useState(false)
  const [winnerIndex, setWinnerIndex] = useState<number | null>(null)

  const discRef = useRef<HTMLDivElement>(null)
  const flapperRef = useRef<SVGGElement>(null)
  const rafRef = useRef(0)
  const rotationRef = useRef(0)
  const flapAngle = useRef(0)
  const flapVel = useRef(0)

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
    const jitter = (Math.random() - 0.5) * step * 0.5
    const turns = 6 + Math.floor(Math.random() * 4)
    const from = rotationRef.current
    const total = turns * 360 + (360 - center) + jitter - (from % 360)
    const end = from + total
    const launchFrom = from - WINDUP_DEG
    // The wheel rolls a touch past its detent and rocks back into it.
    const overshoot = step * 0.16
    const duration = 5400 + Math.random() * 1200

    const start = performance.now()
    let prevTime = start
    let prevRotation = from
    // Pegs sit on the slice boundaries, so a peg meets the flapper every time
    // the rotation crosses a multiple of the slice angle.
    let lastPeg = Math.floor(from / step)

    /** Spring-damper step for the flapper, shared by the spin and the wind-down. */
    const relaxFlapper = (dt: number) => {
      let angle = flapAngle.current
      let vel = flapVel.current
      vel += (-FLAP_K * angle - FLAP_DAMP * vel) * dt
      angle += vel * dt
      if (angle < 0) {
        angle = 0
        vel *= -0.25 // it bounces off the rim stop
      }
      flapAngle.current = angle
      flapVel.current = vel
    }

    /* The simulation tracks deflection as a positive magnitude. On screen the
       wheel turns clockwise, which carries pegs at the top to the right, and a
       downward-hanging blade has to rotate negative to be pushed that way. */
    const drawFlapper = () => {
      flapperRef.current?.setAttribute(
        'transform',
        `rotate(${(-flapAngle.current).toFixed(2)} 0 ${PIVOT_Y})`,
      )
    }

    /* After the wheel stops the flapper is still leaning on a peg, so let its
       spring play out instead of freezing it mid-swing. */
    const windDown = (now: number) => {
      const dt = Math.min(0.05, (now - prevTime) / 1000)
      prevTime = now
      relaxFlapper(dt)
      drawFlapper()
      if (flapAngle.current > 0.05 || Math.abs(flapVel.current) > 0.5) {
        rafRef.current = requestAnimationFrame(windDown)
      }
    }

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - prevTime) / 1000)
      prevTime = now
      const elapsed = now - start

      let rotation: number
      let finished = false
      if (elapsed < WINDUP_MS) {
        // Load up: a small back-swing before the throw.
        const s = elapsed / WINDUP_MS
        rotation = from - WINDUP_DEG * (s * s * (3 - 2 * s))
      } else if (elapsed < WINDUP_MS + duration) {
        const t = (elapsed - WINDUP_MS) / duration
        rotation = launchFrom + (total + WINDUP_DEG + overshoot) * spinCurve(t)
      } else {
        const s = Math.min(1, (elapsed - WINDUP_MS - duration) / SETTLE_MS)
        rotation = end + overshoot * Math.exp(-4.6 * s) * Math.cos(3.2 * Math.PI * s)
        if (s >= 1) {
          rotation = end
          finished = true
        }
      }

      rotationRef.current = rotation
      if (discRef.current) discRef.current.style.transform = `rotate(${rotation}deg)`

      // Actual travel this frame is the wheel's real speed, so the click and
      // the buzz track momentum instead of guessing from the clock.
      const pegsThisFrame = Math.abs(rotation - prevRotation) / step
      prevRotation = rotation

      const peg = Math.floor(rotation / step)
      if (peg !== lastPeg) {
        lastPeg = peg
        const speed = Math.max(0.14, Math.min(1, pegsThisFrame / 1.1))
        sfx.tick(speed)
        hapticTick(speed)
      }

      if (pegsThisFrame >= 1) {
        // Pegs arrive faster than we can draw them, so the flapper never makes
        // it back to rest — it rides along the tops in a blur.
        const held = FLAP_MAX * 0.72
        flapAngle.current += (held - flapAngle.current) * Math.min(1, dt * 26)
        flapVel.current = 0
      } else {
        const phase = (((rotation / step) % 1) + 1) % 1
        if (phase < CONTACT) {
          // Riding up the face of a peg: the peg dictates where the tip is.
          // The release speed is capped, or a single long frame can fling the
          // blade far past anything a peg could actually do to it.
          const target = FLAP_MAX * (phase / CONTACT)
          const v = dt > 0 ? (target - flapAngle.current) / dt : 0
          flapVel.current = Math.max(-1400, Math.min(1400, v))
          flapAngle.current = target
        } else {
          relaxFlapper(dt) // slipped off the peg, snapping back
        }
      }
      drawFlapper()

      if (!finished) {
        rafRef.current = requestAnimationFrame(frame)
      } else {
        setSpinning(false)
        setWinnerIndex(winner)
        sfx.land()
        haptic([20, 60, 30])
        onLanded(slices[winner])
        rafRef.current = requestAnimationFrame(windDown)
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
        <defs>
          <linearGradient id="flapperMetal" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#b98705" />
            <stop offset="22%" stopColor="#ffe9a8" />
            <stop offset="52%" stopColor="#ffc93c" />
            <stop offset="100%" stopColor="#a86f04" />
          </linearGradient>
          <radialGradient id="boss" cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#fdfcff" />
            <stop offset="55%" stopColor="#c3bcd8" />
            <stop offset="100%" stopColor="#6a6187" />
          </radialGradient>
        </defs>

        {/* The blade swings; only this group is rotated by the physics loop. */}
        <g ref={flapperRef} className="flapper">
          <path d={BLADE} transform="translate(1.8 2.6)" fill="rgba(0,0,0,0.42)" />
          <path
            d={BLADE}
            fill="url(#flapperMetal)"
            stroke="rgba(52,28,0,0.62)"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          {/* Specular streak down the blade so it reads as polished metal. */}
          <path d="M -3.4 -176 L -0.4 -176 L -1.3 -146 L -3.4 -146 Z" fill="rgba(255,255,255,0.5)" />
        </g>

        {/* The pivot it hangs from stays put. */}
        <circle
          cx="0"
          cy={PIVOT_Y}
          r="9"
          fill="url(#boss)"
          stroke="rgba(0,0,0,0.5)"
          strokeWidth="1.8"
        />
        <circle cx="0" cy={PIVOT_Y} r="3" fill="rgba(26,21,53,0.75)" />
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
