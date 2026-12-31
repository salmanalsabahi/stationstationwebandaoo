import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, X } from 'lucide-react';

interface QrCameraScannerProps {
  onDetected: (result: { code: string; plate?: string }) => void;
  onClose: () => void;
}

export function QrCameraScanner({ onDetected, onClose }: QrCameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let rafId = 0;
    let active = true;

    const decodeFn =
      typeof jsQR === 'function'
        ? jsQR
        : ((jsQR as unknown as { default?: typeof jsQR }).default ?? jsQR);

    const startCamera = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setError('المتصفح الحالي لا يدعم تشغيل الكاميرا، يمكنك إدخال الرمز يدوياً.');
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        setReady(true);

        const scanFrame = () => {
          if (!active) return;
          const v = videoRef.current;
          const c = canvasRef.current;
          if (v && c && v.readyState === v.HAVE_ENOUGH_DATA && typeof decodeFn === 'function') {
            c.width = v.videoWidth;
            c.height = v.videoHeight;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, c.width, c.height);
              const imgData = ctx.getImageData(0, 0, c.width, c.height);
              const decoded = decodeFn(imgData.data, imgData.width, imgData.height, {
                inversionAttempts: 'dontInvert',
              });
              if (decoded && decoded.data) {
                let code = decoded.data.trim();
                let plate: string | undefined;
                if (code.startsWith('{')) {
                  try {
                    const parsed = JSON.parse(code) as { t?: string; m?: string; p?: string };
                    if (parsed.t) code = parsed.t;
                    else if (parsed.m) code = parsed.m;
                    if (parsed.p) plate = parsed.p;
                  } catch {
                    // keep raw
                  }
                }
                active = false;
                onDetectedRef.current({ code, plate });
                return;
              }
            }
          }
          rafId = requestAnimationFrame(scanFrame);
        };

        rafId = requestAnimationFrame(scanFrame);
      } catch {
        setError('تعذر الوصول إلى الكاميرا. تأكد من منح إذن الكاميرا في المتصفح.');
      }
    };

    startCamera();

    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  return (
    <div className="rounded-2xl border border-slate-300 dark:border-slate-700 bg-slate-950 text-white p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Camera className="h-4 w-4 text-[#E5A93C]" />
          <span>وجّه الكاميرا نحو رمز QR الخاص بالسائق</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
          aria-label="إغلاق الكاميرا"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {error ? (
        <div className="rounded-xl bg-red-900/60 border border-red-500/40 p-3 text-xs text-red-100">{error}</div>
      ) : (
        <div className="relative overflow-hidden rounded-xl bg-black aspect-video flex items-center justify-center">
          <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
          <canvas ref={canvasRef} className="hidden" />
          {!ready && (
            <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-300">
              جاري تشغيل الكاميرا...
            </div>
          )}
          <div className="pointer-events-none absolute inset-6 rounded-xl border-2 border-[#E5A93C]/70" />
        </div>
      )}
    </div>
  );
}
