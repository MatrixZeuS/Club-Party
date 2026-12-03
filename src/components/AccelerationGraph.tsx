// Real-time canvas line graph plotting acceleration magnitude (m/s^2) over the last ~3 seconds.
// Uses a mutable buffer ref and requestAnimationFrame so 60 Hz updates stay smooth with zero DOM churn.

import { useEffect, useRef } from 'react';

interface AccelerationGraphProps {
  samplesRef: React.RefObject<number[]>;
  colorHex: string;
  isConnected: boolean;
  playerNumber: number;
}

const MAX_SAMPLES = 180; // ~3 seconds at 60 Hz
const MIN_CEILING = 15; // m/s^2 floor so idle sensor noise stays calm

export function AccelerationGraph({
  samplesRef,
  colorHex,
  isConnected,
  playerNumber,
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

          if (visible.length > 1) {
            let peak = MIN_CEILING;
            for (let i = 0; i < visible.length; i++) {
              if (visible[i] > peak) peak = visible[i];
            }
            const ceiling = Math.ceil(peak / 5) * 5;

            const padY = 6;
            const plotHeight = Math.max(1, height - padY * 2);
            const stepX = width / (MAX_SAMPLES - 1);
            const startX = (MAX_SAMPLES - visible.length) * stepX;

            // Subtle area fill under the magnitude trace
            ctx.beginPath();
            for (let i = 0; i < visible.length; i++) {
              const x = startX + i * stepX;
              const norm = Math.min(1, Math.max(0, visible[i] / ceiling));
              const y = height - padY - norm * plotHeight;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.lineTo(startX + (visible.length - 1) * stepX, height);
            ctx.lineTo(startX, height);
            ctx.closePath();
            ctx.fillStyle = isConnected ? `${colorHex}18` : '#94A3B818';
            ctx.fill();

            // Crisp line trace
            ctx.beginPath();
            for (let i = 0; i < visible.length; i++) {
              const x = startX + i * stepX;
              const norm = Math.min(1, Math.max(0, visible[i] / ceiling));
              const y = height - padY - norm * plotHeight;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = isConnected ? colorHex : '#94A3B8';
            ctx.lineWidth = 2;
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            ctx.stroke();

            // Scale label in top-right corner
            ctx.fillStyle = '#64748B';
            ctx.font = '500 11px "JetBrains Mono", monospace';
            ctx.textAlign = 'right';
            ctx.fillText(`0–${ceiling} m/s²`, width - 6, 14);
          } else {
            ctx.fillStyle = '#94A3B8';
            ctx.font = '500 11px "JetBrains Mono", monospace';
            ctx.textAlign = 'right';
            ctx.fillText(`0–${MIN_CEILING} m/s²`, width - 6, 14);
          }

          ctx.restore();
        }
      }

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [samplesRef, colorHex, isConnected]);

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
