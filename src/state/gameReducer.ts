import type { GameSettings, Phase, Player, WheelSlice } from '../types'

export interface GameState {
  phase: Phase
  settings: GameSettings
  players: Player[]
  slices: WheelSlice[]
  totalSlices: number
  currentPlayerIndex: number
  currentSlice: WheelSlice | null
  lastRoundPoints: number
}

export const initialState: GameState = {
  phase: 'setup',
  settings: { playerNames: [], rounds: 3, timerSeconds: 60, difficulty: 'medium' },
  players: [],
  slices: [],
  totalSlices: 0,
  currentPlayerIndex: 0,
  currentSlice: null,
  lastRoundPoints: 0,
}

export type GameAction =
  | { type: 'START_GAME'; settings: GameSettings; slices: WheelSlice[] }
  | { type: 'BEGIN_SPIN' }
  | { type: 'WHEEL_LANDED'; slice: WheelSlice }
  | { type: 'PASS_TO_READER' }
  | { type: 'BEGIN_TRIVIA' }
  | { type: 'END_ROUND'; points: number }
  | { type: 'NEXT_TURN' }
  | { type: 'PLAY_AGAIN' }
  | { type: 'EXIT_TO_MENU' }

export function gameReducer(state: GameState, action: GameAction): GameState {
  switch (action.type) {
    case 'START_GAME':
      return {
        phase: 'passToSpinner',
        settings: action.settings,
        players: action.settings.playerNames.map((name) => ({ name, score: 0 })),
        slices: action.slices,
        totalSlices: action.slices.length,
        currentPlayerIndex: 0,
        currentSlice: null,
        lastRoundPoints: 0,
      }

    case 'BEGIN_SPIN':
      return { ...state, phase: 'spin' }

    case 'WHEEL_LANDED':
      return { ...state, currentSlice: action.slice }

    case 'PASS_TO_READER':
      return {
        ...state,
        phase: 'passToReader',
        slices: state.slices.filter((s) => s.id !== state.currentSlice?.id),
      }

    case 'BEGIN_TRIVIA':
      return { ...state, phase: 'trivia' }

    case 'END_ROUND': {
      const players = state.players.map((p, i) =>
        i === state.currentPlayerIndex ? { ...p, score: p.score + action.points } : p,
      )
      return { ...state, players, lastRoundPoints: action.points, phase: 'roundResult' }
    }

    case 'NEXT_TURN': {
      if (state.slices.length === 0) {
        return { ...state, phase: 'scoreboard', currentSlice: null }
      }
      return {
        ...state,
        phase: 'passToSpinner',
        currentSlice: null,
        currentPlayerIndex: (state.currentPlayerIndex + 1) % state.players.length,
      }
    }

    case 'PLAY_AGAIN':
    case 'EXIT_TO_MENU':
      return { ...initialState, settings: state.settings }

    default:
      return state
  }
}
