interface Props {
  playerName: string
  spinsLeft: number
  totalSpins: number
  onReady: () => void
}

export default function PassPhone({ playerName, spinsLeft, totalSpins, onReady }: Props) {
  const current = totalSpins - spinsLeft + 1
  return (
    <div className="screen center-screen">
      <div className="progress-dots" aria-label={`Spin ${current} of ${totalSpins}`}>
        {Array.from({ length: totalSpins }, (_, i) => (
          <span key={i} className={`dot ${i < current ? 'filled' : ''} ${i === current - 1 ? 'now' : ''}`} />
        ))}
      </div>
      <div className="pass-icon wiggle">📱</div>
      <p className="turn-counter">Spin {current} of {totalSpins}</p>
      <h2>
        Pass the phone to <span className="accent">{playerName}</span>
      </h2>
      <p className="big-sub">It's time to spin that wheel!</p>
      <button type="button" className="btn btn-primary btn-big" onClick={onReady}>
        I've got it — let's spin!
      </button>
    </div>
  )
}
