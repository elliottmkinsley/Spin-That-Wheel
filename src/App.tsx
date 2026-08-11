import { useEffect, useReducer, useState } from 'react'
import './App.css'
import { gameReducer, initialState } from './state/gameReducer'
import { loadQuestionBank } from './data'
import { buildWheelSlices } from './questions/pool'
import { QuestionQueue } from './questions/provider'
import type { GameSettings } from './types'
import SetupScreen from './components/SetupScreen'
import PassPhone from './components/PassPhone'
import WheelScreen from './components/WheelScreen'
import ReaderHandoff from './components/ReaderHandoff'
import TriviaRound from './components/TriviaRound'
import RoundResult from './components/RoundResult'
import Scoreboard from './components/Scoreboard'
import GameMenu from './components/GameMenu'

function App() {
  const [state, dispatch] = useReducer(gameReducer, initialState)
  const [queue, setQueue] = useState<QuestionQueue | null>(null)

  // Start fetching the question bank chunk right away; by the time the
  // players finish the setup form it's already cached.
  useEffect(() => {
    void loadQuestionBank().catch(() => {})
  }, [])

  const startGame = (settings: GameSettings) => {
    void loadQuestionBank().then(() => {
      const slices = buildWheelSlices(settings.playerNames.length * settings.rounds)
      dispatch({ type: 'START_GAME', settings, slices })
    })
  }

  const restartMatch = () => startGame(state.settings)

  // Preload the round's questions while the phone is being passed to the reader.
  useEffect(() => {
    if (state.phase === 'passToReader' && state.currentSlice) {
      setQueue(null)
      const q = new QuestionQueue(state.currentSlice, state.settings.difficulty)
      let cancelled = false
      q.init().then(() => {
        if (!cancelled) setQueue(q)
      })
      return () => {
        cancelled = true
      }
    }
  }, [state.phase, state.currentSlice, state.settings.difficulty])

  const currentPlayer = state.players[state.currentPlayerIndex]
  const nextPlayer = state.players.length
    ? state.players[(state.currentPlayerIndex + 1) % state.players.length]
    : null

  const screen = () => {
    switch (state.phase) {
      case 'setup':
        return (
          <SetupScreen
            defaults={state.settings.playerNames.length ? state.settings : null}
            onStart={startGame}
          />
        )

      case 'passToSpinner':
        return (
          <PassPhone
            playerName={currentPlayer.name}
            spinsLeft={state.slices.length}
            totalSpins={state.totalSlices}
            onReady={() => dispatch({ type: 'BEGIN_SPIN' })}
          />
        )

      case 'spin':
        return (
          <WheelScreen
            slices={state.slices}
            playerName={currentPlayer.name}
            onSliceLanded={(slice) => dispatch({ type: 'WHEEL_LANDED', slice })}
            onContinue={() => dispatch({ type: 'PASS_TO_READER' })}
          />
        )

      case 'passToReader':
        return (
          <ReaderHandoff
            playerName={currentPlayer.name}
            slice={state.currentSlice!}
            timerSeconds={state.settings.timerSeconds}
            onStart={() => dispatch({ type: 'BEGIN_TRIVIA' })}
          />
        )

      case 'trivia':
        return (
          <TriviaRound
            queue={queue}
            playerName={currentPlayer.name}
            slice={state.currentSlice!}
            seconds={state.settings.timerSeconds}
            onEnd={(points, log) => dispatch({ type: 'END_ROUND', points, log })}
          />
        )

      case 'roundResult':
        return (
          <RoundResult
            playerName={currentPlayer.name}
            points={state.lastRoundPoints}
            total={currentPlayer.score}
            log={state.lastRoundLog}
            isGameOver={state.slices.length === 0}
            nextPlayerName={nextPlayer?.name ?? ''}
            onNext={() => dispatch({ type: 'NEXT_TURN' })}
          />
        )

      case 'scoreboard':
        return (
          <Scoreboard players={state.players} onPlayAgain={() => dispatch({ type: 'PLAY_AGAIN' })} />
        )
    }
  }

  return (
    <>
      {state.phase !== 'setup' && (
        <GameMenu onRestart={restartMatch} onExit={() => dispatch({ type: 'EXIT_TO_MENU' })} />
      )}
      <div className="phase-wrap" key={state.phase}>
        {screen()}
      </div>
    </>
  )
}

export default App
