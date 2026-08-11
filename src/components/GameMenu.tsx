import { useState } from 'react'
import { sfx } from '../sfx'

interface Props {
  onRestart: () => void
  onExit: () => void
}

/**
 * Floating pause button shown during a match. Opens an overlay with
 * restart / exit options so a stray tap can't nuke the game.
 */
export default function GameMenu({ onRestart, onExit }: Props) {
  const [open, setOpen] = useState(false)
  const [muted, setMuted] = useState(sfx.isMuted())

  const toggleMute = () => {
    sfx.setMuted(!muted)
    setMuted(!muted)
  }

  return (
    <>
      <button
        type="button"
        className="menu-fab"
        aria-label="Game menu"
        onClick={() => setOpen(true)}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
          <line x1="4" y1="7" x2="20" y2="7" />
          <line x1="4" y1="12" x2="20" y2="12" />
          <line x1="4" y1="17" x2="20" y2="17" />
        </svg>
      </button>

      {open && (
        <div className="menu-overlay" onClick={() => setOpen(false)}>
          <div className="menu-card" onClick={(e) => e.stopPropagation()}>
            <h3>Paused</h3>
            <button type="button" className="btn btn-primary btn-big" onClick={() => setOpen(false)}>
              Keep Playing
            </button>
            <button type="button" className="btn btn-ghost btn-big" onClick={toggleMute}>
              {muted ? '🔇 Sound Off' : '🔊 Sound On'}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-big"
              onClick={() => {
                setOpen(false)
                onRestart()
              }}
            >
              🔄 Restart Match
            </button>
            <button
              type="button"
              className="btn btn-danger-ghost btn-big"
              onClick={() => {
                setOpen(false)
                onExit()
              }}
            >
              🏠 Quit to Menu
            </button>
            <p className="menu-warning">Restarting or quitting loses the current scores.</p>
          </div>
        </div>
      )}
    </>
  )
}
