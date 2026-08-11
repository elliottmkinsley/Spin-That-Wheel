/**
 * Tiny WebAudio sound effects — no audio files needed. Every sound is
 * synthesized on the fly. All calls are safe no-ops if audio is unavailable
 * or muted.
 */

const MUTE_KEY = 'stw-muted'
let muted = false
try {
  muted = localStorage.getItem(MUTE_KEY) === '1'
} catch {
  /* storage unavailable */
}

let ctx: AudioContext | null = null

function audio(): AudioContext | null {
  if (muted) return null
  try {
    ctx ??= new AudioContext()
    if (ctx.state === 'suspended') void ctx.resume()
    return ctx
  } catch {
    return null
  }
}

interface ToneOpts {
  freq: number
  duration: number
  type?: OscillatorType
  volume?: number
  delay?: number
  /** Slide the pitch to this frequency over the duration. */
  glide?: number
}

function tone({ freq, duration, type = 'sine', volume = 0.05, delay = 0, glide }: ToneOpts) {
  const ac = audio()
  if (!ac) return
  const t0 = ac.currentTime + delay
  const osc = ac.createOscillator()
  const gain = ac.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, t0)
  if (glide) osc.frequency.exponentialRampToValueAtTime(glide, t0 + duration)
  gain.gain.setValueAtTime(volume, t0)
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration)
  osc.connect(gain)
  gain.connect(ac.destination)
  osc.start(t0)
  osc.stop(t0 + duration + 0.02)
}

/** White noise, generated once and reused for every click transient. */
let noiseBuffer: AudioBuffer | null = null

function noise(ac: AudioContext): AudioBuffer {
  if (!noiseBuffer) {
    const length = Math.floor(ac.sampleRate * 0.2)
    noiseBuffer = ac.createBuffer(1, length, ac.sampleRate)
    const data = noiseBuffer.getChannelData(0)
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
  }
  return noiseBuffer
}

let lastTickAt = 0

export const sfx = {
  isMuted: () => muted,

  setMuted(value: boolean) {
    muted = value
    try {
      localStorage.setItem(MUTE_KEY, value ? '1' : '0')
    } catch {
      /* ignore */
    }
  },

  /**
   * The flapper striking a peg. Two layers make it sound physical rather than
   * like a beep: a filtered noise transient for the "tick" of contact, and a
   * short pitched thud for the body of the peg.
   *
   * @param intensity 0-1, how fast the wheel is moving. Faster hits are
   *   brighter and louder, so the wheel audibly winds down.
   */
  tick(intensity = 1) {
    const ac = audio()
    if (!ac) return
    // At full speed pegs fly by faster than the ear resolves; skipping the
    // overlap keeps it crisp instead of turning into a buzz.
    const now = ac.currentTime
    if (now - lastTickAt < 0.018) return
    lastTickAt = now

    const level = 0.03 + 0.05 * intensity

    const click = ac.createBufferSource()
    click.buffer = noise(ac)
    click.playbackRate.value = 0.85 + Math.random() * 0.3
    const band = ac.createBiquadFilter()
    band.type = 'bandpass'
    band.frequency.value = 1900 + intensity * 900 + Math.random() * 300
    band.Q.value = 7
    const clickGain = ac.createGain()
    clickGain.gain.setValueAtTime(level, now)
    clickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.035)
    click.connect(band)
    band.connect(clickGain)
    clickGain.connect(ac.destination)
    click.start(now)
    click.stop(now + 0.06)

    const body = ac.createOscillator()
    body.type = 'triangle'
    body.frequency.setValueAtTime(200 + Math.random() * 45, now)
    body.frequency.exponentialRampToValueAtTime(110, now + 0.035)
    const bodyGain = ac.createGain()
    bodyGain.gain.setValueAtTime(level * 0.55, now)
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05)
    body.connect(bodyGain)
    bodyGain.connect(ac.destination)
    body.start(now)
    body.stop(now + 0.07)
  },

  /** Wheel settled on a category. */
  land() {
    tone({ freq: 523, duration: 0.14, type: 'triangle', volume: 0.07 })
    tone({ freq: 784, duration: 0.22, type: 'triangle', volume: 0.07, delay: 0.11 })
  },

  /** Correct answer. */
  right() {
    tone({ freq: 660, duration: 0.09, type: 'triangle', volume: 0.06 })
    tone({ freq: 990, duration: 0.14, type: 'triangle', volume: 0.06, delay: 0.07 })
  },

  /** Wrong answer / skip. */
  wrong() {
    tone({ freq: 220, duration: 0.16, type: 'sawtooth', volume: 0.035, glide: 150 })
  },

  /** Taking back a mis-tapped verdict: the "right" chime played backwards. */
  undo() {
    tone({ freq: 660, duration: 0.1, type: 'triangle', volume: 0.05, glide: 440 })
  },

  /** Time is up. */
  timeUp() {
    tone({ freq: 440, duration: 0.18, type: 'square', volume: 0.05 })
    tone({ freq: 330, duration: 0.18, type: 'square', volume: 0.05, delay: 0.18 })
    tone({ freq: 262, duration: 0.32, type: 'square', volume: 0.05, delay: 0.36 })
  },

  /** Final scoreboard fanfare. */
  fanfare() {
    const notes = [523, 659, 784, 1047]
    notes.forEach((freq, i) =>
      tone({ freq, duration: 0.18, type: 'triangle', volume: 0.07, delay: i * 0.12 }),
    )
    tone({ freq: 1319, duration: 0.4, type: 'triangle', volume: 0.06, delay: 0.5 })
  },
}

/** Haptic tap on supporting devices (Android Chrome; iOS ignores it). */
export function haptic(pattern: number | number[] = 15) {
  try {
    navigator.vibrate?.(pattern)
  } catch {
    /* unsupported */
  }
}

let lastBuzzAt = 0

/**
 * One buzz per peg as the wheel turns. Each vibrate() call cancels the one
 * before it, so requests are spaced out — below about 25ms the motor can't
 * restart in time and the run of clicks collapses into silence instead of
 * building into a rumble.
 */
export function hapticTick(intensity = 1) {
  const now = performance.now()
  if (now - lastBuzzAt < 25) return
  lastBuzzAt = now
  try {
    navigator.vibrate?.(Math.round(7 + intensity * 11))
  } catch {
    /* unsupported */
  }
}
