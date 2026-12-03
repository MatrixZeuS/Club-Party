// Ranked Table Tennis match results modal with winner announcement and Play again CTA.

import { Trophy } from 'lucide-react';
import type { PlayerScoreSummary } from '../../game/types';

export interface TableTennisResultsScreenProps {
  results: PlayerScoreSummary[];
  onPlayAgain: () => void;
  onBackToLobby: () => void;
}

export function TableTennisResultsScreen({
  results,
  onPlayAgain,
  onBackToLobby,
}: TableTennisResultsScreenProps) {
  const winner = results[0];

  return (
    <div
      data-testid="tt-results-screen"
      className="fixed inset-0 z-20 flex items-center justify-center bg-slate-950/92 p-6 text-slate-100"
    >
      <div className="w-full max-w-xl rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl sm:p-8">
        <div className="flex items-center gap-3 text-amber-400">
          <Trophy className="h-7 w-7" aria-hidden="true" />
          <span className="text-xs font-bold tracking-widest uppercase">Match Complete</span>
        </div>

        <h2 className="mt-2 font-display text-4xl font-bold tracking-tight text-white sm:text-5xl">
          {winner ? `${winner.name} Wins!` : 'Match Complete'}
        </h2>

        <div className="mt-6 space-y-2.5">
          {results.map((entry) => (
            <div
              key={entry.playerId}
              className="flex items-center justify-between rounded-xl border border-slate-700/80 bg-slate-950/75 px-4 py-3"
            >
              <div className="flex items-center gap-3.5">
                <span className="w-7 font-display text-2xl font-bold tabular-nums text-slate-400">
                  #{entry.rank}
                </span>
                <span
                  className="h-4 w-4 rounded-sm border border-white/20"
                  style={{ backgroundColor: entry.colorHex }}
                  aria-hidden="true"
                />
                <div>
                  <div className="text-sm font-bold text-white">{entry.name}</div>
                  <div className="font-mono text-xs text-slate-400 tabular-nums">
                    {entry.strikes} Perfect Hits · {entry.spares} Returns
                  </div>
                </div>
              </div>

              <div className="font-display text-3xl font-bold tabular-nums text-white">
                {entry.score}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-7 flex flex-wrap items-center justify-end gap-3">
          <button
            type="button"
            onClick={onBackToLobby}
            className="min-h-[44px] rounded-xl border border-slate-600 px-5 py-2.5 text-sm font-semibold text-slate-200 transition-colors hover:bg-slate-800"
          >
            Back to Lobby
          </button>
          <button
            type="button"
            data-start="true"
            onClick={onPlayAgain}
            className="min-h-[44px] rounded-xl bg-blue-600 px-6 py-2.5 text-sm font-bold text-white transition-colors hover:bg-blue-500"
          >
            Play again
          </button>
        </div>
      </div>
    </div>
  );
}
