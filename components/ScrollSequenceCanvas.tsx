"use client";

import { useEffect, useRef } from "react";
import { assetUrl } from "@/lib/site-assets";

const TOTAL_FRAMES = 151;
const PRELOAD_CONCURRENCY = 6;

type FrameSource = ImageBitmap | HTMLImageElement;

function getFrameSrc(index: number): string {
  const num = String(index + 1).padStart(3, "0");
  return assetUrl(`/frames/frame_${num}.jpg`);
}

function getSourceDimensions(src: FrameSource): { w: number; h: number } {
  if ("naturalWidth" in src) {
    return { w: src.naturalWidth, h: src.naturalHeight };
  }
  return { w: src.width, h: src.height };
}

export default function ScrollSequenceCanvas({
  containerRef,
}: {
  containerRef: React.RefObject<HTMLDivElement | null>;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const framesRef = useRef<(FrameSource | null)[]>(
    Array.from({ length: TOTAL_FRAMES }, () => null)
  );
  const targetFrameRef = useRef(0);
  const currentFrameRef = useRef(0);
  const lastDrawnIndexRef = useRef(-1);
  const needsDrawRef = useRef(true);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
    if (!ctx) return;

    let isMounted = true;
    let rafId = 0;
    let isLoopRunning = false;
    const frames = framesRef.current;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let prefersReducedMotion = motionQuery.matches;

    const scheduleLoop = () => {
      if (!isMounted || isLoopRunning) return;
      isLoopRunning = true;
      rafId = window.requestAnimationFrame(tick);
    };

    const handleMotionChange = (e: MediaQueryListEvent) => {
      prefersReducedMotion = e.matches;
      needsDrawRef.current = true;
      scheduleLoop();
    };
    motionQuery.addEventListener("change", handleMotionChange);

    // Cap backing resolution to prevent multi-megapixel GPU bottlenecks on 2x/3x screens
    const updateCanvasSize = () => {
      const rect = canvas.getBoundingClientRect();
      const rawDpr = window.devicePixelRatio || 1;
      const dpr = rect.width * rawDpr > 1920 ? Math.min(rawDpr, 1.25) : Math.min(rawDpr, 1.5);
      const nextWidth = Math.max(1, Math.round(rect.width * dpr));
      const nextHeight = Math.max(1, Math.round(rect.height * dpr));

      if (canvas.width !== nextWidth || canvas.height !== nextHeight) {
        canvas.width = nextWidth;
        canvas.height = nextHeight;
        needsDrawRef.current = true;
        scheduleLoop();
      }
    };

    updateCanvasSize();
    const resizeObserver = new ResizeObserver(() => updateCanvasSize());
    resizeObserver.observe(canvas);

    // Find nearest pre-decoded frame if exact frame is still loading
    const findBestFrame = (desiredIndex: number): FrameSource | null => {
      const exact = framesRef.current[desiredIndex];
      if (exact) return exact;

      for (let offset = 1; offset < TOTAL_FRAMES; offset++) {
        const prev = desiredIndex - offset;
        if (prev >= 0 && framesRef.current[prev]) return framesRef.current[prev];
        const next = desiredIndex + offset;
        if (next < TOTAL_FRAMES && framesRef.current[next]) return framesRef.current[next];
      }
      return null;
    };

    const drawFrame = (frameIndex: number) => {
      const w = canvas.width;
      const h = canvas.height;
      if (w === 0 || h === 0) return;

      const src = findBestFrame(frameIndex);
      if (!src) {
        ctx.fillStyle = "#090704";
        ctx.fillRect(0, 0, w, h);
        return;
      }

      const { w: srcW, h: srcH } = getSourceDimensions(src);
      if (srcW === 0 || srcH === 0) return;

      const imgRatio = srcW / srcH;
      const canvasRatio = w / h;

      let drawW = w;
      let drawH = h;
      let offsetX = 0;
      let offsetY = 0;

      if (canvasRatio > imgRatio) {
        drawW = w;
        drawH = w / imgRatio;
        offsetY = (h - drawH) * 0.5;
      } else {
        drawH = h;
        drawW = h * imgRatio;
        offsetX = (w - drawW) * 0.5;
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "low";
      ctx.drawImage(src, offsetX, offsetY, drawW, drawH);
    };

    // Scroll progress calculation: 0% -> frame 0 (frame_001), 100% -> frame 150 (frame_151)
    const updateScrollTarget = () => {
      const container = containerRef.current;
      if (!container) return;

      const rect = container.getBoundingClientRect();
      if (rect.bottom < -100 || rect.top > window.innerHeight + 100) {
        return;
      }
      const maxScroll = Math.max(1, rect.height - window.innerHeight);
      const rawProgress = -rect.top / maxScroll;
      const progress = Math.min(1, Math.max(0, rawProgress));
      const nextTarget = progress * (TOTAL_FRAMES - 1);

      if (nextTarget !== targetFrameRef.current) {
        targetFrameRef.current = nextTarget;
        needsDrawRef.current = true;
        scheduleLoop();
      }
    };

    updateScrollTarget();
    window.addEventListener("scroll", updateScrollTarget, { passive: true });
    window.addEventListener("resize", updateScrollTarget, { passive: true });

    // Progressive preloader: prioritize first 16 frames for instant start, then stride-4, then fill
    const loadOrder: number[] = [];
    const seen = new Set<number>();
    for (let i = 0; i < Math.min(16, TOTAL_FRAMES); i++) {
      seen.add(i);
      loadOrder.push(i);
    }
    for (let i = 0; i < TOTAL_FRAMES; i += 4) {
      if (!seen.has(i)) {
        seen.add(i);
        loadOrder.push(i);
      }
    }
    for (let i = 0; i < TOTAL_FRAMES; i++) {
      if (!seen.has(i)) {
        seen.add(i);
        loadOrder.push(i);
      }
    }

    let cursor = 0;
    const canCreateBitmap = typeof window.createImageBitmap === "function";

    const loadNext = () => {
      if (!isMounted || cursor >= loadOrder.length) return;
      const frameIdx = loadOrder[cursor++];
      const img = new Image();
      img.decoding = "async";
      img.src = getFrameSrc(frameIdx);

      img.onload = async () => {
        if (!isMounted) return;
        let readySource: FrameSource = img;

        if (canCreateBitmap) {
          try {
            readySource = await window.createImageBitmap(img);
          } catch {
            readySource = img;
          }
        }

        if (!isMounted) {
          if ("close" in readySource && typeof readySource.close === "function") {
            readySource.close();
          }
          return;
        }

        framesRef.current[frameIdx] = readySource;
        if (Math.abs(Math.round(currentFrameRef.current) - frameIdx) <= 3) {
          needsDrawRef.current = true;
          scheduleLoop();
        }
        loadNext();
      };

      img.onerror = () => {
        if (isMounted) loadNext();
      };
    };

    for (let i = 0; i < PRELOAD_CONCURRENCY; i++) {
      loadNext();
    }

    // Demand-driven animation loop with frame-rate-independent damping
    let lastTickTime = performance.now();
    function tick(now: number) {
      if (!isMounted) {
        isLoopRunning = false;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTickTime) / 1000));
      lastTickTime = now;
      const smoothFactor = 1 - Math.exp(-14 * dt);

      const target = targetFrameRef.current;
      const current = currentFrameRef.current;
      const diff = target - current;

      if (prefersReducedMotion) {
        if (current !== target) {
          currentFrameRef.current = target;
          needsDrawRef.current = true;
        }
      } else if (Math.abs(diff) > 0.01) {
        currentFrameRef.current = current + diff * smoothFactor;
        needsDrawRef.current = true;
      } else if (current !== target) {
        currentFrameRef.current = target;
        needsDrawRef.current = true;
      }

      const frameIndex = Math.min(
        TOTAL_FRAMES - 1,
        Math.max(0, Math.round(currentFrameRef.current))
      );

      if (needsDrawRef.current || frameIndex !== lastDrawnIndexRef.current) {
        drawFrame(frameIndex);
        lastDrawnIndexRef.current = frameIndex;
        needsDrawRef.current = false;
      }

      if (Math.abs(targetFrameRef.current - currentFrameRef.current) > 0.01) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        isLoopRunning = false;
      }
    }

    scheduleLoop();

    return () => {
      isMounted = false;
      isLoopRunning = false;
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      window.removeEventListener("scroll", updateScrollTarget);
      window.removeEventListener("resize", updateScrollTarget);
      motionQuery.removeEventListener("change", handleMotionChange);
      for (const src of frames) {
        if (src && "close" in src && typeof src.close === "function") {
          src.close();
        }
      }
    };
  }, [containerRef]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 bg-[#090704]"
    >
      <canvas ref={canvasRef} className="block h-full w-full will-change-transform" />
      <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/25 to-black/55" />
    </div>
  );
}
