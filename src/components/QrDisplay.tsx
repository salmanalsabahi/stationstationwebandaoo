import { useEffect, useRef } from 'react';
import QRCode from 'qrcode';

interface QrDisplayProps {
  qrToken: string;
  manualCode: string;
  plateNumber: string;
  signature: string;
}

export function QrDisplay({ qrToken, manualCode, plateNumber, signature }: QrDisplayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const payload = JSON.stringify({
      t: qrToken,
      m: manualCode,
      p: plateNumber,
      s: signature,
    });
    QRCode.toCanvas(canvas, payload, {
      width: 176,
      margin: 2,
      color: {
        dark: '#0F242D',
        light: '#FFFFFF',
      },
    }).catch(() => {
      // ignore render error
    });
  }, [qrToken, manualCode, plateNumber, signature]);

  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4">
      <canvas ref={canvasRef} className="rounded-lg" aria-label="رمز التحقق QR" />
      <div className="w-full border-t border-slate-100 pt-3 text-center">
        <div className="text-xs text-slate-500">الرمز اليدوي البديل</div>
        <div className="font-mono-code mt-1 text-2xl font-semibold tracking-widest text-[#0F242D]" dir="ltr">
          {manualCode}
        </div>
        <div className="font-mono-code mt-1 text-[11px] text-slate-400" dir="ltr">
          {qrToken}
        </div>
      </div>
    </div>
  );
}
