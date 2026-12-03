// Pure 10-pin bowling rules and scoring engine (10 frames, strikes, spares, 10th frame bonuses).
// Completely decoupled from React, Three.js, and Rapier so every rule is fast-unit-tested.

import type {
  BowlingFrame,
  BowlingMatchState,
  BowlingPlayerSheet,
  BowlingThrowOutcome,
  GamePlayer,
  PlayerScoreSummary,
} from './types';

export const TOTAL_FRAMES = 10;
export const TOTAL_PINS = 10;

export function createInitialPins(): boolean[] {
  return Array.from({ length: TOTAL_PINS }, () => true);
}

function createEmptyFrames(): BowlingFrame[] {
  return Array.from({ length: TOTAL_FRAMES }, (_, index) => ({
    frameNumber: index + 1,
    rolls: [],
    symbols: [],
    cumulativeScore: null,
    isComplete: false,
  }));
}

export function createBowlingMatch(players: GamePlayer[]): BowlingMatchState {
  if (players.length === 0) {
    throw new Error('Cannot start a bowling match with zero players.');
  }

  const sheets: BowlingPlayerSheet[] = players.map((player) => ({
    player,
    frames: createEmptyFrames(),
    totalScore: 0,
    strikes: 0,
    spares: 0,
    gutters: 0,
    finished: false,
  }));

  return {
    sheets,
    activePlayerIndex: 0,
    currentFrameIndex: 0,
    currentBallIndex: 0,
    standingPins: createInitialPins(),
    isGameOver: false,
    lastOutcome: null,
  };
}

/**
 * Formats display symbols ('X', '/', '-', '1'..'9') for a single frame's rolls.
 */
export function formatFrameSymbols(frameIndex: number, rolls: number[]): string[] {
  if (frameIndex < 9) {
    const symbols: string[] = [];
    if (rolls.length >= 1) {
      if (rolls[0] === 10) {
        symbols.push('X');
        return symbols;
      }
      symbols.push(rolls[0] === 0 ? '-' : String(rolls[0]));
    }
    if (rolls.length >= 2) {
      if (rolls[0] + rolls[1] === 10) {
        symbols.push('/');
      } else {
        symbols.push(rolls[1] === 0 ? '-' : String(rolls[1]));
      }
    }
    return symbols;
  }

  // 10th frame formatting
  const symbols: string[] = [];
  if (rolls.length >= 1) {
    symbols.push(rolls[0] === 10 ? 'X' : rolls[0] === 0 ? '-' : String(rolls[0]));
  }
  if (rolls.length >= 2) {
    if (rolls[0] === 10) {
      symbols.push(rolls[1] === 10 ? 'X' : rolls[1] === 0 ? '-' : String(rolls[1]));
    } else if (rolls[0] + rolls[1] === 10) {
      symbols.push('/');
    } else {
      symbols.push(rolls[1] === 0 ? '-' : String(rolls[1]));
    }
  }
  if (rolls.length >= 3) {
    if (rolls[0] === 10) {
      // If ball 2 was strike, ball 3 is on a fresh rack; otherwise ball 2 + 3 can make a spare
      if (rolls[1] === 10) {
        symbols.push(rolls[2] === 10 ? 'X' : rolls[2] === 0 ? '-' : String(rolls[2]));
      } else if (rolls[1] + rolls[2] === 10) {
        symbols.push('/');
      } else {
        symbols.push(rolls[2] === 0 ? '-' : String(rolls[2]));
      }
    } else {
      // Ball 1 + 2 was a spare, so ball 3 is on a fresh rack
      symbols.push(rolls[2] === 10 ? 'X' : rolls[2] === 0 ? '-' : String(rolls[2]));
    }
  }
  return symbols;
}

/**
 * Checks whether a frame has completed all its allowed throws.
 */
export function isFrameComplete(frameIndex: number, rolls: number[]): boolean {
  if (frameIndex < 9) {
    if (rolls.length === 0) return false;
    if (rolls[0] === 10) return true; // Strike ends frames 1-9 immediately
    return rolls.length >= 2;
  }

  // 10th frame allows 3 balls only on strike or spare
  if (rolls.length < 2) return false;
  if (rolls.length >= 3) return true;
  const hasBonus = rolls[0] === 10 || rolls[0] + rolls[1] === 10;
  return !hasBonus;
}

/**
 * Recomputes cumulative scores for all 10 frames using official strike and spare bonuses.
 */
export function recalculateFrames(frames: BowlingFrame[]): {
  frames: BowlingFrame[];
  totalScore: number;
} {
  // Flatten all rolls along with their frame index so bonus lookups work across frames
  const allRolls: number[] = [];
  const frameStartRollIndex: number[] = [];

  for (let f = 0; f < TOTAL_FRAMES; f++) {
    frameStartRollIndex.push(allRolls.length);
    for (const r of frames[f].rolls) {
      allRolls.push(r);
    }
  }

  let runningTotal = 0;
  const updated: BowlingFrame[] = frames.map((frame, f) => {
    const rolls = frame.rolls;
    const symbols = formatFrameSymbols(f, rolls);
    const complete = isFrameComplete(f, rolls);
    let cumulativeScore: number | null = null;

    const startIdx = frameStartRollIndex[f];

    if (f < 9) {
      if (rolls.length >= 1 && rolls[0] === 10) {
        // Strike: 10 + next 2 rolls
        const next1 = allRolls[startIdx + 1];
        const next2 = allRolls[startIdx + 2];
        if (next1 !== undefined && next2 !== undefined) {
          runningTotal += 10 + next1 + next2;
          cumulativeScore = runningTotal;
        }
      } else if (rolls.length >= 2 && rolls[0] + rolls[1] === 10) {
        // Spare: 10 + next 1 roll
        const next1 = allRolls[startIdx + 2];
        if (next1 !== undefined) {
          runningTotal += 10 + next1;
          cumulativeScore = runningTotal;
        }
      } else if (rolls.length >= 2) {
        // Open frame
        runningTotal += rolls[0] + rolls[1];
        cumulativeScore = runningTotal;
      }
    } else if (complete) {
      // 10th frame: sum of all rolls in frame 10 once finished
      const frame10Sum = rolls.reduce((sum, r) => sum + r, 0);
      runningTotal += frame10Sum;
      cumulativeScore = runningTotal;
    }

    return {
      ...frame,
      symbols,
      isComplete: complete,
      cumulativeScore,
    };
  });

  // Total score is the highest resolved cumulative score
  let totalScore = 0;
  for (const frame of updated) {
    if (frame.cumulativeScore !== null) {
      totalScore = frame.cumulativeScore;
    }
  }

  return { frames: updated, totalScore };
}

/**
 * Determines whether the current throw starts on a fresh 10-pin rack or a partial spare rack.
 */
function isFreshRackThrow(frameIndex: number, rolls: number[]): boolean {
  if (rolls.length === 0) return true;
  if (frameIndex < 9) return false;
  // In the 10th frame, ball 2 after a strike is fresh; ball 3 after two strikes or a spare is fresh
  if (rolls.length === 1) return rolls[0] === 10;
  if (rolls.length === 2) {
    return (rolls[0] === 10 && rolls[1] === 10) || rolls[0] + rolls[1] === 10;
  }
  return false;
}

/**
 * Records a throw for the active player, updates scores, and returns the next match state
 * along with whether the physical pin deck should do a full 10-pin reset or just clear fallen pins.
 */
export function recordThrow(
  state: BowlingMatchState,
  nextStandingPins: boolean[]
): {
  nextState: BowlingMatchState;
  resetAllPinsForNextBall: boolean;
} {
  if (state.isGameOver) {
    return { nextState: state, resetAllPinsForNextBall: false };
  }

  const sheet = state.sheets[state.activePlayerIndex];
  const frameIndex = state.currentFrameIndex;
  const frame = sheet.frames[frameIndex];

  // Count how many pins that were standing before this throw are now knocked down
  let standingBefore = 0;
  let knockedNow = 0;
  for (let i = 0; i < TOTAL_PINS; i++) {
    if (state.standingPins[i]) {
      standingBefore++;
      if (!nextStandingPins[i]) {
        knockedNow++;
      }
    }
  }

  const freshRack = isFreshRackThrow(frameIndex, frame.rolls);
  const clampedKnocked = Math.max(0, Math.min(standingBefore, knockedNow));

  // Classify throw outcome for on-screen callout & phone haptics
  let outcome: BowlingThrowOutcome = 'pins';
  let label = `${clampedKnocked} ${clampedKnocked === 1 ? 'Pin' : 'Pins'}`;

  if (freshRack && clampedKnocked === 10) {
    outcome = 'strike';
    label = 'Strike!';
  } else if (!freshRack && clampedKnocked === standingBefore && standingBefore > 0) {
    outcome = 'spare';
    label = 'Spare!';
  } else if (clampedKnocked === 0) {
    outcome = 'gutter';
    label = 'Gutter!';
  }

  const nextRolls = [...frame.rolls, clampedKnocked];
  const nextFramesInput = sheet.frames.map((f, idx) =>
    idx === frameIndex ? { ...f, rolls: nextRolls } : f
  );
  const { frames: recalculated, totalScore } = recalculateFrames(nextFramesInput);
  const updatedFrame = recalculated[frameIndex];

  const updatedSheet: BowlingPlayerSheet = {
    ...sheet,
    frames: recalculated,
    totalScore,
    strikes: sheet.strikes + (outcome === 'strike' ? 1 : 0),
    spares: sheet.spares + (outcome === 'spare' ? 1 : 0),
    gutters: sheet.gutters + (outcome === 'gutter' ? 1 : 0),
    finished: frameIndex === 9 && updatedFrame.isComplete,
  };

  const nextSheets = state.sheets.map((s, idx) =>
    idx === state.activePlayerIndex ? updatedSheet : s
  );

  // Determine next player / frame / pin deck state
  let nextPlayerIndex = state.activePlayerIndex;
  let nextFrameIndex = state.currentFrameIndex;
  let nextBallIndex = nextRolls.length;
  let nextPins = nextStandingPins.slice();
  let resetAllPinsForNextBall = false;
  let isGameOver = false;

  if (!updatedFrame.isComplete) {
    // Same player continues this frame
    if (frameIndex === 9 && isFreshRackThrow(9, nextRolls)) {
      // 10th frame bonus fresh rack (after strike or spare)
      nextPins = createInitialPins();
      resetAllPinsForNextBall = true;
    }
  } else {
    // Current player finished this frame; move to next player or next frame
    resetAllPinsForNextBall = true;
    nextPins = createInitialPins();
    nextBallIndex = 0;

    if (state.activePlayerIndex + 1 < nextSheets.length) {
      nextPlayerIndex = state.activePlayerIndex + 1;
    } else if (frameIndex + 1 < TOTAL_FRAMES) {
      nextPlayerIndex = 0;
      nextFrameIndex = frameIndex + 1;
    } else {
      // Last player completed frame 10 -> match is finished
      isGameOver = true;
      resetAllPinsForNextBall = false;
    }
  }

  return {
    nextState: {
      sheets: nextSheets,
      activePlayerIndex: nextPlayerIndex,
      currentFrameIndex: nextFrameIndex,
      currentBallIndex: nextBallIndex,
      standingPins: nextPins,
      isGameOver,
      lastOutcome: {
        playerId: sheet.player.playerId,
        playerName: sheet.player.name,
        colorHex: sheet.player.colorHex,
        outcome,
        pinsKnocked: clampedKnocked,
        label,
      },
    },
    resetAllPinsForNextBall,
  };
}

/**
 * Convenience helper for recording a throw simply by pin count (useful for unit tests).
 */
export function recordThrowPinCount(
  state: BowlingMatchState,
  pinsKnocked: number
): BowlingMatchState {
  const nextPins = state.standingPins.slice();
  let remainingToKnock = Math.max(0, Math.min(TOTAL_PINS, pinsKnocked));
  for (let i = 0; i < nextPins.length && remainingToKnock > 0; i++) {
    if (nextPins[i]) {
      nextPins[i] = false;
      remainingToKnock--;
    }
  }
  return recordThrow(state, nextPins).nextState;
}

/**
 * Builds ranked scoreboard summaries ordered from highest score to lowest.
 */
export function rankBowlingScores(sheets: BowlingPlayerSheet[]): PlayerScoreSummary[] {
  const sorted = [...sheets].sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    if (b.strikes !== a.strikes) return b.strikes - a.strikes;
    return a.player.playerNumber - b.player.playerNumber;
  });

  let currentRank = 1;
  return sorted.map((sheet, index) => {
    if (index > 0 && sheet.totalScore < sorted[index - 1].totalScore) {
      currentRank = index + 1;
    }
    return {
      playerId: sheet.player.playerId,
      playerNumber: sheet.player.playerNumber,
      name: sheet.player.name,
      colorName: sheet.player.colorName,
      colorHex: sheet.player.colorHex,
      score: sheet.totalScore,
      strikes: sheet.strikes,
      spares: sheet.spares,
      gutters: sheet.gutters,
      rank: currentRank,
    };
  });
}
