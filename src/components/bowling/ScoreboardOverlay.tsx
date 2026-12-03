// Bowling 10-frame scoreboard overlay showing all players' frame rolls, cumulative scores,
// and highlighting the active player and active frame. Uses solid rgba surfaces (zero backdrop-blur).

import type { BowlingMatchState } from '../../game/types';

export interface ScoreboardOverlayProps {
  match: BowlingMatchState;
}

export function ScoreboardOverlay({ match }: ScoreboardOverlayProps) {
  return (
    <div
      data-testid="bowling-scoreboard"
      className="pointer-events-auto w-full max-w-5xl overflow-x-auto rounded-xl border border-slate-700/80 bg-slate-950/90 p-2.5 text-slate-100 shadow-lg"
    >
      <table className="w-full min-w-[680px] border-collapse text-xs">
        <thead>
          <tr className="border-b border-slate-800 text-[11px] font-semibold text-slate-400">
            <th className="w-36 py-1 pl-2 text-left">Player</th>
            {Array.from({ length: 10 }, (_, idx) => (
              <th
                key={idx}
                className={`py-1 text-center font-mono tabular-nums ${
                  idx === match.currentFrameIndex && !match.isGameOver
                    ? 'text-amber-400'
                    : 'text-slate-400'
                }`}
              >
                {idx + 1}
              </th>
            ))}
            <th className="w-16 py-1 pr-2 text-right font-semibold text-slate-300">Total</th>
          </tr>
        </thead>
        <tbody>
          {match.sheets.map((sheet, pIdx) => {
            const isActive = pIdx === match.activePlayerIndex && !match.isGameOver;
            return (
              <tr
                key={sheet.player.playerId}
                data-active-player={isActive ? 'true' : 'false'}
                className={`border-b border-slate-800/70 last:border-b-0 ${
                  isActive ? 'bg-slate-800/80' : 'bg-transparent'
                }`}
              >
                <td className="py-1.5 pl-2 pr-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-3 w-3 shrink-0 rounded-sm border border-white/25"
                      style={{ backgroundColor: sheet.player.colorHex }}
                      aria-hidden="true"
                    />
                    <span className="truncate font-semibold text-slate-100">
                      {sheet.player.name}
                    </span>
                  </div>
                </td>

                {sheet.frames.map((frame, fIdx) => {
                  const isCurrentFrame = isActive && fIdx === match.currentFrameIndex;
                  const isTenth = fIdx === 9;
                  const slotCount = isTenth ? 3 : 2;
                  return (
                    <td
                      key={frame.frameNumber}
                      className={`border-l border-slate-800 px-1 py-1 align-top ${
                        isCurrentFrame ? 'bg-slate-700/60 ring-1 ring-inset ring-amber-400/70' : ''
                      }`}
                    >
                      <div className="flex justify-end gap-0.5 font-mono text-[11px] leading-none tabular-nums">
                        {Array.from({ length: slotCount }, (_, rIdx) => {
                          const sym = frame.symbols[rIdx] ?? '';
                          const highlight =
                            sym === 'X'
                              ? 'text-amber-400 font-bold'
                              : sym === '/'
                              ? 'text-emerald-400 font-bold'
                              : 'text-slate-300';
                          return (
                            <span
                              key={rIdx}
                              className={`inline-flex h-4 w-3.5 items-center justify-center rounded-[2px] bg-slate-900/90 ${highlight}`}
                            >
                              {sym}
                            </span>
                          );
                        })}
                      </div>
                      <div className="mt-1 text-center font-mono text-xs font-bold tabular-nums text-white">
                        {frame.cumulativeScore !== null ? frame.cumulativeScore : '·'}
                      </div>
                    </td>
                  );
                })}

                <td
                  data-testid={`player-total-${sheet.player.playerNumber}`}
                  className="border-l border-slate-800 py-1.5 pl-2 pr-2 text-right font-mono text-base font-bold tabular-nums text-white"
                >
                  {sheet.totalScore}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
