import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Crop,
  Droplets,
  Eraser,
  Eye,
  FlipHorizontal2,
  Image as ImageIcon,
  Loader2,
  Pipette,
  Redo2,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  Stamp,
  Undo2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';

interface ManualImageCleanerModalProps {
  imageDataUrl: string;
  originalDataUrl?: string;
  filename: string;
  targetSlot?: 'primary' | 'secondary';
  productLabel?: string;
  productContext?: {
    productName?: string;
    modelNumber?: string;
    description?: string;
    features?: string[];
  };
  vendorName?: string;
  brandLogoUrl?: string;
  alternateImageUrls?: string[];
  currentIndex?: number;
  totalCount?: number;
  hasPrev?: boolean;
  hasNext?: boolean;
  onClose: () => void;
  onApply: (editedDataUrl: string, options?: { advance?: 'next' | 'prev' }) => void;
}

type ToolMode = 'none' | 'mask' | 'blur' | 'eyedropper' | 'crop';
type InspectorTab = 'ai' | 'adjust' | 'media';
type CropAspect = 'free' | '1:1' | '4:3' | '3:4';
type LogoCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
type AiEditMode =
  | 'recreate_showroom'
  | 'recreate_studio_white'
  | 'remove_logo_spec_sheet'
  | 'studio_enhance'
  | 'custom';

const QUICK_AI_SUGGESTIONS = [
  'Remove text and labels in the corners',
  'Remove dimension lines and measurement arrows',
  'Place product in a bright, clean modern luxury bathroom',
  'Remove hands, remotes, or extra props from the scene',
];

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image.'));
    img.src = src;
  });
}

function normalizeImageToDataUrl(img: HTMLImageElement, maxDim = 1400): string {
  const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return img.src;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return c.toDataURL('image/jpeg', 0.93);
}

export function ManualImageCleanerModal({
  imageDataUrl,
  originalDataUrl,
  filename,
  targetSlot = 'primary',
  productLabel,
  productContext,
  vendorName,
  brandLogoUrl,
  alternateImageUrls = [],
  currentIndex,
  totalCount,
  hasPrev = false,
  hasNext = false,
  onClose,
  onApply,
}: ManualImageCleanerModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const baseImageRef = useRef<HTMLImageElement | null>(null);
  const logoImageRef = useRef<HTMLImageElement | null>(null);
  const strokeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // History stack of base dataUrls
  const [history, setHistory] = useState<string[]>([imageDataUrl]);
  const [historyIdx, setHistoryIdx] = useState<number>(0);
  const [canvasDims, setCanvasDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  // Active UI tab & canvas tool
  const [activeTab, setActiveTab] = useState<InspectorTab>('ai');
  const [tool, setTool] = useState<ToolMode>('none');
  const [compareOriginal, setCompareOriginal] = useState(false);

  // Brush / Blur settings
  const [brushSize, setBrushSize] = useState(32);
  const [fillColor, setFillColor] = useState('#ffffff');
  const [isDrawing, setIsDrawing] = useState(false);

  // Crop state
  const [cropAspect, setCropAspect] = useState<CropAspect>('free');
  const [cropStart, setCropStart] = useState<{ x: number; y: number } | null>(null);
  const [cropRect, setCropRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  // Live non-destructive color adjustments (baked on save or before brush/crop/AI)
  const [brightness, setBrightness] = useState(0); // -40 to +40
  const [contrast, setContrast] = useState(0); // -40 to +40
  const [saturation, setSaturation] = useState(0); // -50 to +50

  // Brand logo overlay
  const [logoEnabled, setLogoEnabled] = useState(false);
  const [logoCorner, setLogoCorner] = useState<LogoCorner>('bottom-right');
  const [logoScalePct, setLogoScalePct] = useState(18);
  const [logoOpacityPct, setLogoOpacityPct] = useState(85);
  const [logoLoading, setLogoLoading] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);

  // AI edit state
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusyLabel, setAiBusyLabel] = useState<string | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [editorStatus, setEditorStatus] = useState<string | null>(null);
  const [switchingAltUrl, setSwitchingAltUrl] = useState<string | null>(null);

  const currentBaseDataUrl = history[historyIdx] || imageDataUrl;
  const hasPendingFilters = brightness !== 0 || contrast !== 0 || saturation !== 0;

  // Reset editor whenever a different product photo is opened (e.g., via Save & Next Photo)
  useEffect(() => {
    setHistory([imageDataUrl]);
    setHistoryIdx(0);
    setBrightness(0);
    setContrast(0);
    setSaturation(0);
    setCropRect(null);
    setCropStart(null);
    setCompareOriginal(false);
    setTool('none');
    setEditorError(null);
    setEditorStatus(null);
  }, [imageDataUrl, filename]);

  // Load company logo into an HTMLImageElement via proxy when enabled
  useEffect(() => {
    if (!logoEnabled || !brandLogoUrl) return;
    if (logoImageRef.current) return;

    let cancelled = false;
    setLogoLoading(true);
    setLogoError(null);

    (async () => {
      try {
        let srcToLoad = brandLogoUrl;
        if (!brandLogoUrl.startsWith('data:')) {
          const resp = await fetch('/api/vendor/fetch-image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ imageUrl: brandLogoUrl }),
          });
          const data = await resp.json();
          if (!resp.ok || !data.dataUrl) {
            throw new Error(data.error || 'Could not load company logo for stamping.');
          }
          srcToLoad = data.dataUrl;
        }
        const img = await loadImageElement(srcToLoad);
        if (!cancelled) {
          logoImageRef.current = img;
          setLogoLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setLogoError(err instanceof Error ? err.message : 'Could not load logo.');
          setLogoEnabled(false);
          setLogoLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [logoEnabled, brandLogoUrl]);

  // Render composite canvas (base image + filters + logo overlay + crop preview)
  const renderCanvas = useCallback(
    (overrideCrop?: { x: number; y: number; w: number; h: number } | null) => {
      const canvas = canvasRef.current;
      const baseImg = baseImageRef.current;
      if (!canvas || !baseImg) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const w = baseImg.width;
      const h = baseImg.height;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      ctx.save();
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      if (!compareOriginal) {
        const b = 100 + brightness;
        const c = 100 + contrast;
        const s = 100 + saturation;
        ctx.filter = `brightness(${b}%) contrast(${c}%) saturate(${s}%)`;
      } else {
        ctx.filter = 'none';
      }

      ctx.drawImage(baseImg, 0, 0, w, h);
      ctx.filter = 'none';

      // Draw brand logo watermark if enabled (and not comparing original)
      if (!compareOriginal && logoEnabled && logoImageRef.current) {
        const lImg = logoImageRef.current;
        const targetW = Math.max(48, Math.round((w * logoScalePct) / 100));
        const targetH = Math.round((lImg.height / Math.max(1, lImg.width)) * targetW);
        const pad = Math.max(14, Math.round(Math.min(w, h) * 0.035));

        let lx = pad;
        let ly = pad;
        if (logoCorner === 'top-right') {
          lx = w - targetW - pad;
          ly = pad;
        } else if (logoCorner === 'bottom-left') {
          lx = pad;
          ly = h - targetH - pad;
        } else if (logoCorner === 'bottom-right') {
          lx = w - targetW - pad;
          ly = h - targetH - pad;
        }

        ctx.save();
        ctx.globalAlpha = Math.max(0.1, Math.min(1, logoOpacityPct / 100));
        ctx.drawImage(lImg, lx, ly, targetW, targetH);
        ctx.restore();
      }

      // Draw crop dim overlay if cropping
      const activeCrop = overrideCrop !== undefined ? overrideCrop : cropRect;
      if (!compareOriginal && tool === 'crop' && activeCrop && activeCrop.w > 4 && activeCrop.h > 4) {
        ctx.save();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.52)';
        ctx.fillRect(0, 0, w, activeCrop.y);
        ctx.fillRect(0, activeCrop.y + activeCrop.h, w, h - (activeCrop.y + activeCrop.h));
        ctx.fillRect(0, activeCrop.y, activeCrop.x, activeCrop.h);
        ctx.fillRect(activeCrop.x + activeCrop.w, activeCrop.y, w - (activeCrop.x + activeCrop.w), activeCrop.h);

        ctx.strokeStyle = '#2563EB';
        ctx.lineWidth = Math.max(2, Math.round(Math.min(w, h) * 0.004));
        ctx.strokeRect(activeCrop.x, activeCrop.y, activeCrop.w, activeCrop.h);

        // Rule-of-thirds guides
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(activeCrop.x + activeCrop.w / 3, activeCrop.y);
        ctx.lineTo(activeCrop.x + activeCrop.w / 3, activeCrop.y + activeCrop.h);
        ctx.moveTo(activeCrop.x + (activeCrop.w * 2) / 3, activeCrop.y);
        ctx.lineTo(activeCrop.x + (activeCrop.w * 2) / 3, activeCrop.y + activeCrop.h);
        ctx.moveTo(activeCrop.x, activeCrop.y + activeCrop.h / 3);
        ctx.lineTo(activeCrop.x + activeCrop.w, activeCrop.y + activeCrop.h / 3);
        ctx.moveTo(activeCrop.x, activeCrop.y + (activeCrop.h * 2) / 3);
        ctx.lineTo(activeCrop.x + activeCrop.w, activeCrop.y + (activeCrop.h * 2) / 3);
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
    },
    [brightness, contrast, saturation, compareOriginal, logoEnabled, logoCorner, logoScalePct, logoOpacityPct, tool, cropRect]
  );

  // Reload baseImageRef whenever current history frame or compareOriginal changes
  useEffect(() => {
    const src = compareOriginal ? originalDataUrl || imageDataUrl : currentBaseDataUrl;
    let cancelled = false;

    loadImageElement(src)
      .then((img) => {
        if (cancelled) return;
        const maxDim = 1350;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        if (scale < 1) {
          const normalized = normalizeImageToDataUrl(img, maxDim);
          return loadImageElement(normalized).then((scaledImg) => {
            if (cancelled) return;
            baseImageRef.current = scaledImg;
            setCanvasDims({ w: scaledImg.width, h: scaledImg.height });
            renderCanvas(null);
          });
        }
        baseImageRef.current = img;
        setCanvasDims({ w: img.width, h: img.height });
        renderCanvas(null);
      })
      .catch(() => {
        if (!cancelled) setEditorError('Could not render image on canvas.');
      });

    return () => {
      cancelled = true;
    };
  }, [currentBaseDataUrl, compareOriginal, originalDataUrl, imageDataUrl]);

  // Re-render live adjustments / logo overlay / crop rect
  useEffect(() => {
    renderCanvas();
  }, [renderCanvas, logoLoading]);

  const pushHistory = useCallback(
    (newDataUrl: string, statusMsg?: string) => {
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIdx + 1);
        const next = [...sliced, newDataUrl].slice(-15);
        setHistoryIdx(next.length - 1);
        return next;
      });
      setBrightness(0);
      setContrast(0);
      setSaturation(0);
      setCropRect(null);
      setCropStart(null);
      setCompareOriginal(false);
      if (statusMsg) setEditorStatus(statusMsg);
    },
    [historyIdx]
  );

  /**
   * Produces a clean JPEG dataUrl of the CURRENT edited image (never the Compare Original image!).
   * Uses currentBaseDataUrl directly when no color filters or logo overlay are active so it is immune
   * to async canvas-load races or Compare Original mode.
   */
  const exportCompositedDataUrl = async (includeLogo: boolean): Promise<string> => {
    const needsFilter = brightness !== 0 || contrast !== 0 || saturation !== 0;
    const needsLogo = includeLogo && logoEnabled && Boolean(logoImageRef.current);

    if (!needsFilter && !needsLogo) {
      return currentBaseDataUrl;
    }

    let imgToDraw: HTMLImageElement;
    try {
      imgToDraw = await loadImageElement(currentBaseDataUrl);
    } catch {
      if (!baseImageRef.current) return currentBaseDataUrl;
      imgToDraw = baseImageRef.current;
    }

    const w = imgToDraw.width;
    const h = imgToDraw.height;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return currentBaseDataUrl;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    if (needsFilter) {
      const b = 100 + brightness;
      const ct = 100 + contrast;
      const s = 100 + saturation;
      ctx.filter = `brightness(${b}%) contrast(${ct}%) saturate(${s}%)`;
    }
    ctx.drawImage(imgToDraw, 0, 0, w, h);
    ctx.filter = 'none';

    if (needsLogo && logoImageRef.current) {
      const lImg = logoImageRef.current;
      const targetW = Math.max(48, Math.round((w * logoScalePct) / 100));
      const targetH = Math.round((lImg.height / Math.max(1, lImg.width)) * targetW);
      const pad = Math.max(14, Math.round(Math.min(w, h) * 0.035));
      let lx = pad;
      let ly = pad;
      if (logoCorner === 'top-right') {
        lx = w - targetW - pad;
        ly = pad;
      } else if (logoCorner === 'bottom-left') {
        lx = pad;
        ly = h - targetH - pad;
      } else if (logoCorner === 'bottom-right') {
        lx = w - targetW - pad;
        ly = h - targetH - pad;
      }
      ctx.globalAlpha = Math.max(0.1, Math.min(1, logoOpacityPct / 100));
      ctx.drawImage(lImg, lx, ly, targetW, targetH);
      ctx.globalAlpha = 1;
    }

    return c.toDataURL('image/jpeg', 0.92);
  };

  // =========================================================================
  // Canvas Pointer Handlers (Brush, Blur, Eyedropper, Crop)
  // =========================================================================

  const getCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: Math.max(0, Math.min(canvas.width, (e.clientX - rect.left) * scaleX)),
      y: Math.max(0, Math.min(canvas.height, (e.clientY - rect.top) * scaleY)),
    };
  };

  const applyBrushAt = (ctx: CanvasRenderingContext2D, x: number, y: number) => {
    if (tool === 'mask') {
      ctx.save();
      ctx.fillStyle = fillColor;
      ctx.beginPath();
      ctx.arc(x, y, brushSize / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (tool === 'blur') {
      const r = Math.max(8, Math.round(brushSize / 2));
      const sx = Math.max(0, Math.floor(x - r));
      const sy = Math.max(0, Math.floor(y - r));
      const sw = Math.min(ctx.canvas.width - sx, r * 2);
      const sh = Math.min(ctx.canvas.height - sy, r * 2);
      if (sw < 4 || sh < 4) return;

      const patch = document.createElement('canvas');
      patch.width = sw;
      patch.height = sh;
      const pCtx = patch.getContext('2d');
      if (!pCtx) return;
      pCtx.filter = 'blur(5px)';
      pCtx.drawImage(ctx.canvas, sx, sy, sw, sh, 0, 0, sw, sh);

      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(patch, sx, sy);
      ctx.restore();
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (compareOriginal || aiBusyLabel || tool === 'none') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { x, y } = getCanvasCoords(e);

    if (tool === 'eyedropper') {
      const pixel = ctx.getImageData(Math.min(canvas.width - 1, Math.floor(x)), Math.min(canvas.height - 1, Math.floor(y)), 1, 1).data;
      const hex =
        '#' +
        [pixel[0], pixel[1], pixel[2]]
          .map((v) => v.toString(16).padStart(2, '0'))
          .join('');
      setFillColor(hex);
      setTool('mask');
      setEditorStatus(`Sampled color ${hex.toUpperCase()} — brush ready.`);
      return;
    }

    if (tool === 'crop') {
      setCropStart({ x, y });
      const initRect = { x, y, w: 0, h: 0 };
      setCropRect(initRect);
      setIsDrawing(true);
      return;
    }

    if (tool === 'mask' || tool === 'blur') {
      // Create an offscreen stroke working canvas baked with current filters
      const work = document.createElement('canvas');
      work.width = canvas.width;
      work.height = canvas.height;
      const wCtx = work.getContext('2d');
      if (!wCtx) return;
      const baseImg = baseImageRef.current;
      if (baseImg) {
        wCtx.fillStyle = '#ffffff';
        wCtx.fillRect(0, 0, work.width, work.height);
        wCtx.filter = `brightness(${100 + brightness}%) contrast(${100 + contrast}%) saturate(${100 + saturation}%)`;
        wCtx.drawImage(baseImg, 0, 0, work.width, work.height);
        wCtx.filter = 'none';
      }
      strokeCanvasRef.current = work;
      applyBrushAt(wCtx, x, y);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(work, 0, 0);
      setIsDrawing(true);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing || compareOriginal) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { x, y } = getCanvasCoords(e);

    if (tool === 'crop' && cropStart) {
      let dx = x - cropStart.x;
      let dy = y - cropStart.y;

      if (cropAspect !== 'free') {
        const ratio = cropAspect === '1:1' ? 1 : cropAspect === '4:3' ? 4 / 3 : 3 / 4;
        const absW = Math.abs(dx);
        const absH = Math.abs(dy);
        if (absW / ratio > absH) {
          dy = (dy >= 0 ? 1 : -1) * (absW / ratio);
        } else {
          dx = (dx >= 0 ? 1 : -1) * (absH * ratio);
        }
      }

      const endX = Math.max(0, Math.min(canvas.width, cropStart.x + dx));
      const endY = Math.max(0, Math.min(canvas.height, cropStart.y + dy));
      const nextRect = {
        x: Math.min(cropStart.x, endX),
        y: Math.min(cropStart.y, endY),
        w: Math.abs(endX - cropStart.x),
        h: Math.abs(endY - cropStart.y),
      };
      setCropRect(nextRect);
      renderCanvas(nextRect);
      return;
    }

    if ((tool === 'mask' || tool === 'blur') && strokeCanvasRef.current) {
      const wCtx = strokeCanvasRef.current.getContext('2d');
      if (!wCtx) return;
      applyBrushAt(wCtx, x, y);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(strokeCanvasRef.current, 0, 0);
    }
  };

  const handlePointerUp = () => {
    if (!isDrawing) return;
    setIsDrawing(false);

    if ((tool === 'mask' || tool === 'blur') && strokeCanvasRef.current) {
      const committedUrl = strokeCanvasRef.current.toDataURL('image/jpeg', 0.93);
      strokeCanvasRef.current = null;
      pushHistory(committedUrl, tool === 'mask' ? 'Applied paint brush edit.' : 'Applied blur touch-up.');
    }
  };

  // =========================================================================
  // Transforms: Crop, Rotate, Flip, Bake Filters, Bake Logo
  // =========================================================================

  const handleApplyCrop = () => {
    const baseImg = baseImageRef.current;
    if (!baseImg || !cropRect || cropRect.w < 24 || cropRect.h < 24) return;

    const w = Math.round(cropRect.w);
    const h = Math.round(cropRect.h);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.filter = `brightness(${100 + brightness}%) contrast(${100 + contrast}%) saturate(${100 + saturation}%)`;
    ctx.drawImage(baseImg, cropRect.x, cropRect.y, w, h, 0, 0, w, h);
    ctx.filter = 'none';

    pushHistory(c.toDataURL('image/jpeg', 0.93), `Cropped image to ${w} × ${h}px.`);
    setTool('none');
  };

  const handleTransform = (kind: 'rot-left' | 'rot-right' | 'flip-h') => {
    const baseImg = baseImageRef.current;
    if (!baseImg) return;
    const w = baseImg.width;
    const h = baseImg.height;
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    if (!ctx) return;

    const filterStr = `brightness(${100 + brightness}%) contrast(${100 + contrast}%) saturate(${100 + saturation}%)`;

    if (kind === 'rot-right' || kind === 'rot-left') {
      c.width = h;
      c.height = w;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.filter = filterStr;
      ctx.translate(c.width / 2, c.height / 2);
      ctx.rotate(kind === 'rot-right' ? Math.PI / 2 : -Math.PI / 2);
      ctx.drawImage(baseImg, -w / 2, -h / 2);
    } else {
      c.width = w;
      c.height = h;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.filter = filterStr;
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(baseImg, 0, 0);
    }

    pushHistory(
      c.toDataURL('image/jpeg', 0.93),
      kind === 'flip-h' ? 'Flipped photo horizontally.' : 'Rotated photo 90°.'
    );
  };

  const handleBakeFilters = async () => {
    if (!hasPendingFilters) return;
    const baked = await exportCompositedDataUrl(false);
    pushHistory(baked, 'Applied lighting & color adjustments.');
  };

  // =========================================================================
  // AI Photo Editing (Original Showroom Recreation + Custom Prompt)
  // =========================================================================

  const handleRunAiEdit = async (mode: AiEditMode, customInstruction?: string) => {
    const instruction = (customInstruction ?? aiPrompt).trim();
    if (mode === 'custom' && !instruction) {
      setEditorError('Type what you want changed in this photo first.');
      return;
    }

    const busyLabel =
      mode === 'recreate_showroom'
        ? 'Recreating brand-new original showroom photo...'
        : mode === 'recreate_studio_white'
          ? 'Recreating brand-new pure white studio photo...'
          : mode === 'remove_logo_spec_sheet'
            ? 'Cleaning corner logo off spec sheet...'
            : mode === 'studio_enhance'
              ? 'Enhancing studio lighting & clarity...'
              : 'Applying your custom AI photo edit...';

    setEditorError(null);
    setEditorStatus(null);
    setAiBusyLabel(busyLabel);
    setCompareOriginal(false);

    try {
      const sourceForAi = await exportCompositedDataUrl(false);
      const resp = await fetch('/api/ai/edit-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataUrl: sourceForAi,
          mode,
          instruction,
          vendorName: vendorName || '',
          productContext: productContext || (productLabel ? { productName: productLabel } : undefined),
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.editedDataUrl) {
        throw new Error(data.error || 'AI photo edit failed.');
      }

      pushHistory(
        data.editedDataUrl,
        mode === 'recreate_studio_white'
          ? 'Recreated as a brand-new pure-white studio photo (zero vendor logos).'
          : mode === 'recreate_showroom' || data.recreated
            ? 'Recreated as a brand-new original showroom photo (zero vendor logos).'
            : mode === 'remove_logo_spec_sheet'
              ? 'Cleaned vendor logo off spec sheet while preserving all specs.'
              : mode === 'studio_enhance'
                ? 'Enhanced photo lighting and clarity.'
                : 'Applied your custom AI photo edit.'
      );
      if (mode === 'custom') setAiPrompt('');
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'AI photo edit failed.');
    } finally {
      setAiBusyLabel(null);
    }
  };

  // =========================================================================
  // Switch to Alternate Scraped Vendor Photo or Upload Replacement
  // =========================================================================

  const handleSelectAlternateUrl = async (url: string) => {
    setSwitchingAltUrl(url);
    setEditorError(null);
    try {
      const resp = await fetch('/api/vendor/fetch-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrl: url }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.dataUrl) {
        throw new Error(data.error || 'Could not load alternate photo.');
      }
      pushHistory(data.dataUrl, 'Switched to alternate vendor angle.');
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'Could not load alternate photo.');
    } finally {
      setSwitchingAltUrl(null);
    }
  };

  const handleUploadReplacement = (files: FileList | null) => {
    const file = files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (dataUrl) {
        pushHistory(dataUrl, `Loaded replacement file "${file.name}".`);
      }
      if (uploadInputRef.current) uploadInputRef.current.value = '';
    };
    reader.readAsDataURL(file);
  };

  // =========================================================================
  // Undo / Redo / Reset / Save
  // =========================================================================

  const canUndo = historyIdx > 0;
  const canRedo = historyIdx < history.length - 1;

  const handleUndo = () => {
    if (!canUndo) return;
    setHistoryIdx((idx) => Math.max(0, idx - 1));
    setCropRect(null);
    setEditorStatus('Undid last change.');
  };

  const handleRedo = () => {
    if (!canRedo) return;
    setHistoryIdx((idx) => Math.min(history.length - 1, idx + 1));
    setCropRect(null);
    setEditorStatus('Redid change.');
  };

  const handleResetAll = () => {
    const resetTarget = originalDataUrl || imageDataUrl;
    pushHistory(resetTarget, 'Reset photo back to original.');
    setLogoEnabled(false);
    setTool('none');
  };

  const hasUnsavedEdits = historyIdx > 0 || hasPendingFilters || logoEnabled;

  const handleSave = async (advance?: 'next' | 'prev') => {
    const out = await exportCompositedDataUrl(true);
    onApply(out, advance ? { advance } : undefined);
  };

  // Clicking top-right X automatically keeps your edits so going back to the page NEVER loses a recreated photo!
  const handleCloseKeepingEdits = () => {
    if (aiBusyLabel) return;
    if (hasUnsavedEdits) {
      void handleSave();
    } else {
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-3 sm:p-5">
      <input
        ref={uploadInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => handleUploadReplacement(e.target.files)}
      />

      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-6xl h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Top Modal Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-200 bg-white shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h2 className="text-base font-semibold text-slate-900 truncate">
                Photo Editor{productLabel ? ` — ${productLabel}` : ''}
              </h2>
              {typeof currentIndex === 'number' && typeof totalCount === 'number' && totalCount > 1 && (
                <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                  ({currentIndex + 1} of {totalCount})
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              Recreate as a brand-new original showroom photo, switch to pure white studio, crop, brighten, stamp your logo, or pick another angle.
            </p>
          </div>
          <button
            type="button"
            disabled={Boolean(aiBusyLabel)}
            onClick={handleCloseKeepingEdits}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors shrink-0"
            aria-label={hasUnsavedEdits ? 'Save and close photo editor' : 'Close photo editor'}
            title={hasUnsavedEdits ? 'Saves your changes and returns to the page' : 'Close photo editor'}
          >
            {hasUnsavedEdits && <span className="text-blue-700 font-semibold">Done &amp; Save</span>}
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Main 2-Column Body: Interactive Canvas (Left) + Controls Sidebar (Right) */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* LEFT: Canvas Workspace */}
          <div className="flex-1 min-w-0 flex flex-col bg-slate-100 border-b lg:border-b-0 lg:border-r border-slate-200">
            {/* Canvas Top Utility Bar */}
            <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={!canUndo || Boolean(aiBusyLabel)}
                  onClick={handleUndo}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 rounded-md transition-colors whitespace-nowrap"
                  title="Undo"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  Undo
                </button>
                <button
                  type="button"
                  disabled={!canRedo || Boolean(aiBusyLabel)}
                  onClick={handleRedo}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 rounded-md transition-colors whitespace-nowrap"
                  title="Redo"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                  Redo
                </button>
                <span className="h-4 w-px bg-slate-200 mx-1" />
                <button
                  type="button"
                  disabled={Boolean(aiBusyLabel)}
                  onClick={() => setCompareOriginal((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    compareOriginal
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  {compareOriginal ? 'Viewing Original' : 'Compare Original'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(aiBusyLabel)}
                  onClick={handleResetAll}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </button>
              </div>

              <div className="flex items-center gap-2">
                {tool === 'crop' && cropRect && cropRect.w >= 24 && cropRect.h >= 24 && (
                  <>
                    <button
                      type="button"
                      onClick={handleApplyCrop}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Apply Crop
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCropRect(null);
                        setTool('none');
                      }}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-md whitespace-nowrap"
                    >
                      Cancel
                    </button>
                  </>
                )}
                {canvasDims.w > 0 && (
                  <span className="text-[11px] font-mono text-slate-500 tabular-nums whitespace-nowrap">
                    {canvasDims.w} × {canvasDims.h}px
                  </span>
                )}
              </div>
            </div>

            {/* Canvas Stage */}
            <div className="relative flex-1 min-h-[240px] overflow-auto p-5 flex items-center justify-center">
              <div className="relative inline-flex items-center justify-center">
                <canvas
                  ref={canvasRef}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerLeave={handlePointerUp}
                  className={`max-w-full max-h-[60vh] bg-white border border-slate-200 shadow-sm touch-none ${
                    tool === 'eyedropper' || tool === 'crop'
                      ? 'cursor-crosshair'
                      : tool === 'mask' || tool === 'blur'
                        ? 'cursor-cell'
                        : 'cursor-default'
                  }`}
                />
                {compareOriginal && (
                  <div className="absolute top-3 left-3 px-2.5 py-1 bg-slate-900/85 text-white text-[11px] font-medium rounded-md pointer-events-none">
                    ORIGINAL VENDOR PHOTO
                  </div>
                )}
              </div>

              {aiBusyLabel && (
                <div className="absolute inset-0 bg-slate-900/55 flex flex-col items-center justify-center text-white gap-3 p-6 text-center">
                  <Loader2 className="w-7 h-7 animate-spin" />
                  <div className="text-sm font-medium">{aiBusyLabel}</div>
                  <div className="text-xs text-slate-200 max-w-xs">
                    Gemini is retouching this product photo while preserving the product details.
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Tool Status Strip */}
            {(editorError || editorStatus || tool !== 'none') && (
              <div
                className={`px-4 py-2 text-xs border-t shrink-0 flex items-center justify-between gap-2 ${
                  editorError
                    ? 'bg-red-50 border-red-200 text-red-700'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                <span>
                  {editorError
                    ? editorError
                    : tool === 'crop'
                      ? 'Drag directly on the photo to select the area to keep, then click Apply Crop.'
                      : tool === 'eyedropper'
                        ? 'Click anywhere near a logo or spot to match the exact background color.'
                        : tool === 'mask'
                          ? 'Drag across logos or text to paint over them with your selected color.'
                          : tool === 'blur'
                            ? 'Drag gently over small stamps or watermarks to soften and blend them.'
                            : editorStatus}
                </span>
                {tool !== 'none' && (
                  <button
                    type="button"
                    onClick={() => {
                      setTool('none');
                      setCropRect(null);
                    }}
                    className="text-blue-700 font-medium hover:underline whitespace-nowrap"
                  >
                    Done with Tool
                  </button>
                )}
              </div>
            )}
          </div>

          {/* RIGHT: Inspector Sidebar */}
          <div className="w-full lg:w-[360px] shrink-0 bg-white flex flex-col min-h-0">
            {/* Sidebar Mode Tabs */}
            <div className="grid grid-cols-3 border-b border-slate-200 bg-slate-50 shrink-0">
              {(
                [
                  { id: 'ai', label: 'AI Edit', icon: Sparkles },
                  { id: 'adjust', label: 'Crop & Tune', icon: SlidersHorizontal },
                  { id: 'media', label: 'Logo & Angles', icon: ImageIcon },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex items-center justify-center gap-1.5 py-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                      active
                        ? 'border-blue-700 text-blue-700 bg-white'
                        : 'border-transparent text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Sidebar Tab Content */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* TAB 1: AI PHOTO EDIT */}
              {activeTab === 'ai' && (
                <>
                  <div className="space-y-2.5">
                    <div className="text-xs font-semibold text-slate-900">1-Click AI Photo Actions</div>
                    {targetSlot === 'secondary' ? (
                      <button
                        type="button"
                        disabled={Boolean(aiBusyLabel)}
                        onClick={() => handleRunAiEdit('remove_logo_spec_sheet')}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors"
                      >
                        <Sparkles className="w-4 h-4 shrink-0" />
                        <div>
                          <div>Clean Logo Off Spec Sheet (Keep Specs)</div>
                          <div className="text-[11px] text-slate-300 font-normal">
                            Erases vendor corner marks while keeping size chart &amp; drawings exact
                          </div>
                        </div>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={Boolean(aiBusyLabel)}
                          onClick={() => handleRunAiEdit('recreate_showroom')}
                          className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors"
                        >
                          <Sparkles className="w-4 h-4 shrink-0" />
                          <div>
                            <div>Recreate Original Showroom Photo (AI)</div>
                            <div className="text-[11px] text-slate-300 font-normal">
                              Generates a brand-new original photo of this exact fixture — 100% yours, zero logos
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          disabled={Boolean(aiBusyLabel)}
                          onClick={() => handleRunAiEdit('recreate_studio_white')}
                          className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 disabled:opacity-50 rounded-lg transition-colors"
                        >
                          <Wand2 className="w-4 h-4 text-blue-700 shrink-0" />
                          <div>
                            <div>Recreate Pure White Studio Photo (AI)</div>
                            <div className="text-[11px] text-slate-500 font-normal">
                              Brand-new #FFFFFF studio catalog photo matching this exact product
                            </div>
                          </div>
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      disabled={Boolean(aiBusyLabel)}
                      onClick={() => handleRunAiEdit('studio_enhance')}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 disabled:opacity-50 rounded-lg transition-colors"
                    >
                      <SlidersHorizontal className="w-4 h-4 text-emerald-700 shrink-0" />
                      <div>
                        <div>Brighten &amp; Studio Enhance</div>
                        <div className="text-[11px] text-slate-500 font-normal">
                          Improves lighting, clarity &amp; true finish tone
                        </div>
                      </div>
                    </button>
                  </div>

                  <div className="pt-4 border-t border-slate-200 space-y-2.5">
                    <label htmlFor="ai-photo-edit-input" className="block text-xs font-semibold text-slate-900">
                      Describe Any Custom Change to This Photo
                    </label>
                    <textarea
                      id="ai-photo-edit-input"
                      rows={3}
                      maxLength={450}
                      placeholder="e.g. Remove the text at the top left, remove measurement lines, or place this toilet in a bright modern bathroom..."
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 leading-relaxed"
                    />
                    <button
                      type="button"
                      disabled={Boolean(aiBusyLabel) || !aiPrompt.trim()}
                      onClick={() => handleRunAiEdit('custom')}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Apply Custom AI Edit
                    </button>

                    <div className="pt-1 space-y-1.5">
                      <div className="text-[11px] font-medium text-slate-500">Quick Examples (click to fill):</div>
                      <div className="space-y-1">
                        {QUICK_AI_SUGGESTIONS.map((sugg) => (
                          <button
                            key={sugg}
                            type="button"
                            onClick={() => setAiPrompt(sugg)}
                            className="w-full text-left px-2.5 py-1.5 text-[11px] text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors"
                          >
                            {sugg}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* TAB 2: CROP, ROTATE, BRUSH & COLOR TUNE */}
              {activeTab === 'adjust' && (
                <>
                  {/* Crop & Orientation */}
                  <div className="space-y-2.5">
                    <div className="text-xs font-semibold text-slate-900">Crop &amp; Rotate</div>
                    <div className="grid grid-cols-4 gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setTool(tool === 'crop' ? 'none' : 'crop');
                          setCropRect(null);
                        }}
                        className={`inline-flex items-center justify-center gap-1 px-2 py-2 text-xs font-medium rounded-lg border transition-colors ${
                          tool === 'crop'
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <Crop className="w-3.5 h-3.5" />
                        Crop
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTransform('rot-left')}
                        className="inline-flex items-center justify-center px-2 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                        title="Rotate 90° Left"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTransform('rot-right')}
                        className="inline-flex items-center justify-center px-2 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                        title="Rotate 90° Right"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTransform('flip-h')}
                        className="inline-flex items-center justify-center px-2 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                        title="Flip Horizontal"
                      >
                        <FlipHorizontal2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {tool === 'crop' && (
                      <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                        <div className="text-[11px] font-medium text-slate-600">Crop Aspect Ratio</div>
                        <div className="grid grid-cols-4 gap-1">
                          {(['free', '1:1', '4:3', '3:4'] as const).map((ratio) => (
                            <button
                              key={ratio}
                              type="button"
                              onClick={() => setCropAspect(ratio)}
                              className={`py-1 text-xs font-medium rounded-md ${
                                cropAspect === ratio
                                  ? 'bg-slate-900 text-white'
                                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {ratio === 'free' ? 'Free' : ratio}
                            </button>
                          ))}
                        </div>
                        {cropRect && cropRect.w >= 24 && cropRect.h >= 24 && (
                          <button
                            type="button"
                            onClick={handleApplyCrop}
                            className="w-full py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
                          >
                            Apply Selected Crop
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Manual Touch-Up Brushes */}
                  <div className="pt-4 border-t border-slate-200 space-y-3">
                    <div className="text-xs font-semibold text-slate-900">Manual Touch-Up Brush</div>
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setTool(tool === 'mask' ? 'none' : 'mask')}
                        className={`inline-flex items-center justify-center gap-1 py-2 text-xs font-medium rounded-lg border transition-colors ${
                          tool === 'mask'
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <Eraser className="w-3.5 h-3.5" />
                        Paint Over
                      </button>
                      <button
                        type="button"
                        onClick={() => setTool(tool === 'blur' ? 'none' : 'blur')}
                        className={`inline-flex items-center justify-center gap-1 py-2 text-xs font-medium rounded-lg border transition-colors ${
                          tool === 'blur'
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <Droplets className="w-3.5 h-3.5" />
                        Soft Blur
                      </button>
                      <button
                        type="button"
                        onClick={() => setTool(tool === 'eyedropper' ? 'none' : 'eyedropper')}
                        className={`inline-flex items-center justify-center gap-1 py-2 text-xs font-medium rounded-lg border transition-colors ${
                          tool === 'eyedropper'
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <Pipette className="w-3.5 h-3.5" />
                        Pick Color
                      </button>
                    </div>

                    {(tool === 'mask' || tool === 'blur') && (
                      <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                        {tool === 'mask' && (
                          <div className="flex items-center justify-between text-xs text-slate-700">
                            <span>Brush Color</span>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[11px] text-slate-500">
                                {fillColor.toUpperCase()}
                              </span>
                              <input
                                type="color"
                                value={fillColor}
                                onChange={(e) => setFillColor(e.target.value)}
                                className="w-7 h-7 rounded border border-slate-300 cursor-pointer"
                              />
                            </div>
                          </div>
                        )}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs text-slate-700">
                            <span>Brush Size</span>
                            <span className="font-mono tabular-nums">{brushSize}px</span>
                          </div>
                          <input
                            type="range"
                            min={10}
                            max={100}
                            value={brushSize}
                            onChange={(e) => setBrushSize(Number(e.target.value))}
                            className="w-full accent-blue-700"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Brightness / Contrast / Saturation */}
                  <div className="pt-4 border-t border-slate-200 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-900">Lighting &amp; Color</span>
                      {hasPendingFilters && (
                        <button
                          type="button"
                          onClick={() => {
                            setBrightness(0);
                            setContrast(0);
                            setSaturation(0);
                          }}
                          className="text-[11px] text-slate-500 hover:text-slate-900 underline"
                        >
                          Reset Sliders
                        </button>
                      )}
                    </div>

                    <div className="space-y-2.5">
                      <div>
                        <div className="flex justify-between text-xs text-slate-600 mb-1">
                          <span>Brightness</span>
                          <span className="font-mono tabular-nums">
                            {brightness > 0 ? `+${brightness}` : brightness}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-40}
                          max={40}
                          value={brightness}
                          onChange={(e) => setBrightness(Number(e.target.value))}
                          className="w-full accent-blue-700"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between text-xs text-slate-600 mb-1">
                          <span>Contrast</span>
                          <span className="font-mono tabular-nums">
                            {contrast > 0 ? `+${contrast}` : contrast}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-40}
                          max={40}
                          value={contrast}
                          onChange={(e) => setContrast(Number(e.target.value))}
                          className="w-full accent-blue-700"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between text-xs text-slate-600 mb-1">
                          <span>Color Vibrance</span>
                          <span className="font-mono tabular-nums">
                            {saturation > 0 ? `+${saturation}` : saturation}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-50}
                          max={50}
                          value={saturation}
                          onChange={(e) => setSaturation(Number(e.target.value))}
                          className="w-full accent-blue-700"
                        />
                      </div>
                    </div>

                    {hasPendingFilters && (
                      <button
                        type="button"
                        onClick={handleBakeFilters}
                        className="w-full py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md"
                      >
                        Lock Adjustments into Photo
                      </button>
                    )}
                  </div>
                </>
              )}

              {/* TAB 3: STAMP COMPANY LOGO & SWITCH VENDOR PHOTOS */}
              {activeTab === 'media' && (
                <>
                  {/* Stamp Company Logo on Photo */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                        <Stamp className="w-3.5 h-3.5 text-blue-700" />
                        Stamp Your Logo on Photo
                      </span>
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={!brandLogoUrl}
                          checked={logoEnabled}
                          onChange={(e) => setLogoEnabled(e.target.checked)}
                          className="rounded border-slate-300 text-blue-700"
                        />
                        {logoEnabled ? 'On' : 'Off'}
                      </label>
                    </div>

                    {!brandLogoUrl ? (
                      <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600">
                        Pull your logo from WordPress in Step 1 (or under Brand &amp; Logo) to stamp it onto product photos.
                      </div>
                    ) : (
                      <>
                        {logoLoading && (
                          <div className="text-xs text-slate-500 flex items-center gap-1.5">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Loading your company logo...
                          </div>
                        )}
                        {logoError && <div className="text-xs text-red-600">{logoError}</div>}

                        {logoEnabled && (
                          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                            <div>
                              <div className="text-[11px] font-medium text-slate-600 mb-1.5">Corner Position</div>
                              <div className="grid grid-cols-2 gap-1.5">
                                {(
                                  [
                                    { id: 'top-left', label: 'Top Left' },
                                    { id: 'top-right', label: 'Top Right' },
                                    { id: 'bottom-left', label: 'Bottom Left' },
                                    { id: 'bottom-right', label: 'Bottom Right' },
                                  ] as const
                                ).map((pos) => (
                                  <button
                                    key={pos.id}
                                    type="button"
                                    onClick={() => setLogoCorner(pos.id)}
                                    className={`py-1.5 text-xs font-medium rounded-md ${
                                      logoCorner === pos.id
                                        ? 'bg-slate-900 text-white'
                                        : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                                    }`}
                                  >
                                    {pos.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div>
                              <div className="flex justify-between text-xs text-slate-600 mb-1">
                                <span>Logo Size</span>
                                <span className="font-mono tabular-nums">{logoScalePct}%</span>
                              </div>
                              <input
                                type="range"
                                min={10}
                                max={36}
                                value={logoScalePct}
                                onChange={(e) => setLogoScalePct(Number(e.target.value))}
                                className="w-full accent-blue-700"
                              />
                            </div>

                            <div>
                              <div className="flex justify-between text-xs text-slate-600 mb-1">
                                <span>Opacity</span>
                                <span className="font-mono tabular-nums">{logoOpacityPct}%</span>
                              </div>
                              <input
                                type="range"
                                min={25}
                                max={100}
                                value={logoOpacityPct}
                                onChange={(e) => setLogoOpacityPct(Number(e.target.value))}
                                className="w-full accent-blue-700"
                              />
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {/* Alternate Vendor Angles */}
                  {alternateImageUrls.length > 1 && (
                    <div className="pt-4 border-t border-slate-200 space-y-2.5">
                      <div className="text-xs font-semibold text-slate-900">
                        Other Photos from Vendor ({alternateImageUrls.length})
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Click any angle below to switch this product&apos;s photo before editing.
                      </p>
                      <div className="grid grid-cols-3 gap-2">
                        {alternateImageUrls.map((url, idx) => (
                          <button
                            key={url}
                            type="button"
                            disabled={Boolean(switchingAltUrl)}
                            onClick={() => handleSelectAlternateUrl(url)}
                            className="relative aspect-square bg-slate-50 border border-slate-200 hover:border-blue-600 rounded-lg overflow-hidden transition-colors"
                            title={`Switch to photo ${idx + 1}`}
                          >
                            <img
                              src={url}
                              alt={`Vendor angle ${idx + 1}`}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-contain bg-white"
                            />
                            {switchingAltUrl === url && (
                              <div className="absolute inset-0 bg-slate-900/50 flex items-center justify-center text-white">
                                <Loader2 className="w-4 h-4 animate-spin" />
                              </div>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Upload Own Replacement Photo */}
                  <div className="pt-4 border-t border-slate-200 space-y-2.5">
                    <div className="text-xs font-semibold text-slate-900">Upload Your Own Photo</div>
                    <button
                      type="button"
                      onClick={() => uploadInputRef.current?.click()}
                      className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-medium text-slate-800 bg-slate-50 hover:bg-slate-100 border border-dashed border-slate-300 rounded-lg transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Replace from Computer (JPG / PNG / WebP)
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-200 bg-white shrink-0">
          <div className="flex items-center gap-2">
            {hasPrev && (
              <button
                type="button"
                disabled={Boolean(aiBusyLabel)}
                onClick={() => handleSave('prev')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Save &amp; Previous
              </button>
            )}
            <span className="text-xs text-slate-500 hidden sm:inline">
              {filename}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={Boolean(aiBusyLabel)}
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
            >
              {hasUnsavedEdits ? 'Discard Changes' : 'Close'}
            </button>
            {hasNext && (
              <button
                type="button"
                disabled={Boolean(aiBusyLabel)}
                onClick={() => void handleSave('next')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                Save &amp; Next Photo
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              disabled={Boolean(aiBusyLabel)}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              Save &amp; Back to Page
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
