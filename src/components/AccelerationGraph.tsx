// Real-time canvas line graph plotting acceleration magnitude (m/s^2) over the last ~3 seconds.
// Supports a Phase 2 debug overlay showing start/end threshold lines and swing start/end markers.

import { useEffect, useRef } from 'react';
import type { GraphSamplePoint } from '../gesture/gestureEngine';

interface AccelerationGraphProps {
  samplesRef: React.RefObject<GraphSamplePoint[]>;
  colorHex: string;
  isConnected: boolean;
  playerNumber: number;
  startThreshold: number;
  endThreshold: number;
  showDebugOverlay: boolean;
}

const MAX_SAMPLES = 180; // ~3 seconds at 60 Hz
const MIN_CEILING = 16; // m/s^2 floor so threshold lines stay clearly visible

export function AccelerationGraph({
  samplesRef,
  colorHex,
  isConnected,
  playerNumber,
  startThreshold,
  endThreshold,
  showDebugOverlay,
}: AccelerationGraphProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let rafId = 0;

    const draw = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        const targetWidth = Math.max(1, Math.floor(rect.width * dpr));
        const targetHeight = Math.max(1, Math.floor(rect.height * dpr));

        if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
          canvas.width = targetWidth;
          canvas.height = targetHeight;
        }

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);

          const width = rect.width;
          const height = rect.height;
          ctx.clearRect(0, 0, width, height);

          // Subtle horizontal reference gridlines
          ctx.strokeStyle = '#E2E8F0';
          ctx.lineWidth = 1;
          for (const ratio of [0.25, 0.5, 0.75]) {
            const y = Math.round(height * ratio) + 0.5;
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(width, y);
            ctx.stroke();
          }

          const samples = samplesRef.current ?? [];
          const visible = samples.slice(-MAX_SAMPLES);

          let peak = Math.max(MIN_CEILING, startThreshold * 1.4);
          for (let i = 0; i < visible.length; i++) {
            if (visible[i].magnitude > peak) peak = visible[i].magnitude;
            if (visible[i].smoothed > peak) peak = visible[i].smoothed;
          }
          const ceiling = Math.ceil(peak / 5) * 5;

          const padY = 8;
          const plotHeight = Math.max(1, height - padY * 2);
          const toY = (val: number) => {
            const norm = Math.min(1, Math.max(0, val / ceiling));
            return height - padY - norm * plotHeight;
          };

          // Debug threshold lines (Start & End)
          if (showDebugOverlay) {
            const yStart = Math.round(toY(startThreshold)) + 0.5;
            const yEnd = Math.round(toY(endThreshold)) + 0.5;

            ctx.save();
            ctx.setLineDash([4, 4]);
            ctx.lineWidth = 1;

            // Start threshold line
            ctx.strokeStyle = '#0F766E';
            ctx.beginPath();
            ctx.moveTo(0, yStart);
            ctx.lineTo(width, yStart);
            ctx.stroke();

            // End threshold line
            ctx.strokeStyle = '#94A3B8';
            ctx.beginPath();
            ctx.moveTo(0, yEnd);
            ctx.lineTo(width, yEnd);
            ctx.stroke();
            ctx.restore();

            ctx.fillStyle = '#0F766E';
            ctx.font = '600 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'left';
            ctx.fillText(`Start ${startThreshold.toFixed(1)}`, 6, Math.max(11, yStart - 3));
          }

          if (visible.length > 1) {
            const stepX = width / (MAX_SAMPLES - 1);
            const startX = (MAX_SAMPLES - visible.length) * stepX;

            // Shaded spans for detected swing intervals
            if (showDebugOverlay) {
              let spanStartIdx: number | null = null;
              for (let i = 0; i < visible.length; i++) {
                const pt = visible[i];
                if (pt.marker === 'start') {
                  spanStartIdx = i;
                } else if (pt.marker === 'end') {
                  const sIdx = spanStartIdx ?? 0;
                  const x0 = startX + sIdx * stepX;
                  const x1 = startX + i * stepX;
                  ctx.fillStyle = pt.accepted ? '#10B9811A' : '#94A3B818';
                  ctx.fillRect(x0, 0, Math.max(2, x1 - x0), height);
                  spanStartIdx = null;
                }
              }
              if (spanStartIdx !== null) {
                const x0 = startX + spanStartIdx * stepX;
                ctx.fillStyle = '#3B82F614';
                ctx.fillRect(x0, 0, width - x0, height);
              }
            }

            // Raw acceleration trace (faint in debug mode so smoothed curve stands out)
            if (showDebugOverlay) {
              ctx.beginPath();
              for (let i = 0; i < visible.length; i++) {
                const x = startX + i * stepX;
                const y = toY(visible[i].magnitude);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.strokeStyle = '#CBD5E1';
              ctx.lineWidth = 1.25;
              ctx.stroke();
            }

            // Primary trace (smoothed when debug overlay active, raw otherwise)
            ctx.beginPath();
            for (let i = 0; i < visible.length; i++) {
              const x = startX + i * stepX;
              const val = showDebugOverlay ? visible[i].smoothed : visible[i].magnitude;
              const y = toY(val);
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = isConnected ? colorHex : '#94A3B8';
            ctx.lineWidth = 2;
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            ctx.stroke();

            // Swing start / end markers
            if (showDebugOverlay) {
              for (let i = 0; i < visible.length; i++) {
                const pt = visible[i];
                if (!pt.marker) continue;

                const x = startX + i * stepX;
                const y = toY(pt.smoothed);
                const isStart = pt.marker === 'start';
                const markerColor = isStart
                  ? '#0F766E'
                  : pt.accepted
                  ? '#B45309'
                  : '#64748B';

                ctx.save();
                ctx.strokeStyle = markerColor;
                ctx.lineWidth = 1.25;
                ctx.beginPath();
                ctx.moveTo(x, 0);
                ctx.lineTo(x, height);
                ctx.stroke();

                ctx.fillStyle = markerColor;
                ctx.beginPath();
                ctx.arc(x, y, 3.5, 0, Math.PI * 2);
                ctx.fill();

                ctx.font = '700 10px "JetBrains Mono", monospace';
                ctx.textAlign = 'center';
                const label = isStart ? 'S' : pt.isFlick ? 'F' : pt.accepted ? 'E' : '×';
                ctx.fillText(label, x, 12);
                ctx.restore();
              }
            }
          }

          // Scale label in top-right corner
          ctx.fillStyle = '#64748B';
          ctx.font = '500 11px "JetBrains Mono", monospace';
          ctx.textAlign = 'right';
          ctx.fillText(`0–${ceiling} m/s²`, width - 6, 14);

          ctx.restore();
        }
      }

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [samplesRef, colorHex, isConnected, startThreshold, endThreshold, showDebugOverlay]);

  return (
    <div className="relative h-28 w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-50/70">
      <canvas
        ref={canvasRef}
        data-testid={`player-${playerNumber}-graph`}
        aria-label={`Player ${playerNumber} acceleration magnitude graph`}
        className="block h-full w-full"
      />
    </div>
  );
}
