import { useEffect, useRef } from 'react'

const COLORS = ['#ffd43b', '#ff5d6c', '#3ddc74', '#4dabf7', '#b34ce0', '#ffa94d', '#7c4dff']

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  color: string
  rotation: number
  spin: number
  shape: 'rect' | 'circle'
}

interface Props {
  /** Bump this number to fire a new burst. 0 fires nothing. */
  burst: number
  /** Particle count per burst. */
  count?: number
  /** Origin as fractions of the viewport (default: top middle-ish). */
  originX?: number
  originY?: number
}

/** Full-screen canvas confetti burst. Renders nothing when idle. */
export default function Confetti({ burst, count = 90, originX = 0.5, originY = 0.3 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const particlesRef = useRef<Particle[]>([])
  const rafRef = useRef(0)

  useEffect(() => {
    if (!burst) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = window.innerWidth * dpr
    canvas.height = window.innerHeight * dpr
    ctx.scale(dpr, dpr)

    const cx = window.innerWidth * originX
    const cy = window.innerHeight * originY
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2
      const speed = 4 + Math.random() * 9
      particlesRef.current.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 6,
        size: 5 + Math.random() * 6,
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
        rotation: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 0.3,
        shape: Math.random() < 0.6 ? 'rect' : 'circle',
      })
    }

    const startedAt = performance.now()
    cancelAnimationFrame(rafRef.current)

    const frame = (now: number) => {
      const w = window.innerWidth
      const h = window.innerHeight
      ctx.clearRect(0, 0, w, h)
      const alive: Particle[] = []
      for (const p of particlesRef.current) {
        p.vy += 0.22
        p.vx *= 0.99
        p.x += p.vx
        p.y += p.vy
        p.rotation += p.spin
        if (p.y < h + 30) alive.push(p)
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rotation)
        ctx.fillStyle = p.color
        if (p.shape === 'rect') {
          ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2)
        } else {
          ctx.beginPath()
          ctx.arc(0, 0, p.size / 2.4, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      }
      particlesRef.current = alive
      if (alive.length > 0 && now - startedAt < 4000) {
        rafRef.current = requestAnimationFrame(frame)
      } else {
        particlesRef.current = []
        ctx.clearRect(0, 0, w, h)
      }
    }
    rafRef.current = requestAnimationFrame(frame)

    return () => cancelAnimationFrame(rafRef.current)
  }, [burst, count, originX, originY])

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100dvh',
        pointerEvents: 'none',
        zIndex: 50,
      }}
    />
  )
}
