import { useRef, useCallback, useState, useEffect } from 'react';
import { Minus, Plus, Loader2 } from 'lucide-react';
import type { EditSequence, VideoAsset, ForceAlignmentResult, EditClip, OverlayClip, Caption } from '../types';

interface TimelineProps {
  sequence: EditSequence | null;
  assets: VideoAsset[];
  currentTime: number;
  onSeek: (time: number) => void;
  alignmentResult: ForceAlignmentResult | null;
  isAligning?: boolean;
  onClipSelect: (clipId: string) => void;
  selectedClipId: string | null;
  zoomLevel: number;
  onZoomChange: (zoom: number) => void;
  onClipMove?: (clipId: string, newGlobalStart: number) => void;
  onClipTrim?: (clipId: string, newStartTime: number, newEndTime: number) => void;
  onOverlayMove?: (clipId: string, newGlobalStart: number) => void;
  onOverlayTrim?: (clipId: string, newGlobalStart: number, newDuration: number) => void;
  onOverlayDelete?: (clipId: string) => void;
  onOverlaySelect?: (clipId: string | null) => void;
  selectedOverlayId?: string | null;
  onClipDelete?: (clipId: string) => void;
  captions?: Caption[];
  selectedCaptionId?: string | null;
  onCaptionSelect?: (id: string | null) => void;
  onCaptionMove?: (id: string, newStartTime: number) => void;
  onCaptionResize?: (id: string, newStartTime: number, newEndTime: number) => void;
  onCaptionDelete?: (id: string) => void;
}

const TRACK_HEIGHT   = 40;
const LABEL_WIDTH    = 68;
const RULER_HEIGHT   = 28;
const HEADER_HEIGHT  = 36;
const TIMELINE_HEIGHT = 320;

const CAPTION_COLOR = '#06b6d4';

const CATEGORY_COLORS: Record<string, string> = {
  hook:      '#6366f1',
  product:   '#3b82f6',
  broll:     '#22c55e',
  reference: '#f59e0b',
  voiceover: '#ec4899',
  cta:       '#f97316',
};

const SEGMENT_COLORS: Record<string, string> = {
  Hook:    '#6366f1',
  Product: '#3b82f6',
  CTA:     '#f97316',
};

const FPS = 30;
const FRAME_DUR = 1 / FPS;

const formatTimecode = (s: number): string => {
  const m   = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, '0')}`;
};

// ── Drag state ─────────────────────────────────────────────────────────────────
type DragOp =
  | { kind: 'move';      clipId: string; startX: number; dx: number }
  | { kind: 'trim-l';    clipId: string; startX: number; dx: number }
  | { kind: 'trim-r';    clipId: string; startX: number; dx: number }
  | { kind: 'ovl-move';  clipId: string; startX: number; dx: number }
  | { kind: 'ovl-trim-l'; clipId: string; startX: number; dx: number }
  | { kind: 'ovl-trim-r'; clipId: string; startX: number; dx: number }
  | { kind: 'cap-move';   clipId: string; startX: number; dx: number }
  | { kind: 'cap-trim-l'; clipId: string; startX: number; dx: number }
  | { kind: 'cap-trim-r'; clipId: string; startX: number; dx: number }
  | { kind: 'playhead';  startX: number; startTime: number };

const Timeline: React.FC<TimelineProps> = ({
  sequence, assets, currentTime, onSeek,
  alignmentResult, isAligning = false,
  onClipSelect, selectedClipId,
  zoomLevel, onZoomChange,
  onClipMove, onClipTrim, onClipDelete,
  onOverlayMove, onOverlayTrim, onOverlayDelete,
  onOverlaySelect, selectedOverlayId,
  captions = [],
  selectedCaptionId,
  onCaptionSelect,
  onCaptionMove,
  onCaptionResize,
  onCaptionDelete,
}) => {
  const clipAreaRef  = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragOp | null>(null);
  const [hoveredClipId, setHoveredClipId] = useState<string | null>(null);

  const voiceoverDuration = assets.find((a) => a.category === 'voiceover')?.duration ?? 0;
  const totalDuration     = sequence?.totalDuration || voiceoverDuration || 30;
  const pxPerSec          = zoomLevel;
  const totalWidth        = Math.max(totalDuration * pxPerSec, 400);

  // ── Global mouse handlers for drag ─────────────────────────────────────────
  useEffect(() => {
    if (!drag) return;

    const onMove = (e: MouseEvent) => {
      setDrag((d) => d ? { ...d, dx: e.clientX - ('startX' in d ? d.startX : 0) } as DragOp : null);
      if (drag.kind === 'playhead') {
        const deltaSec = (e.clientX - drag.startX) / pxPerSec;
        onSeek(Math.max(0, Math.min(drag.startTime + deltaSec, totalDuration)));
      }
    };

    const onUp = (e: MouseEvent) => {
      if (!drag) { setDrag(null); return; }

      const deltaSec = (e.clientX - drag.startX) / pxPerSec;

      if (drag.kind === 'move' && sequence) {
        const clip = sequence.clips.find((c) => c.id === drag.clipId);
        if (clip && onClipMove)
          onClipMove(drag.clipId, Math.max(0, (clip.globalStart ?? 0) + deltaSec));

      } else if (drag.kind === 'trim-l' && sequence) {
        const clip = sequence.clips.find((c) => c.id === drag.clipId);
        if (clip && onClipTrim)
          onClipTrim(drag.clipId, Math.max(0, Math.min(clip.startTime + deltaSec, clip.endTime - FRAME_DUR)), clip.endTime);

      } else if (drag.kind === 'trim-r' && sequence) {
        const clip  = sequence.clips.find((c) => c.id === drag.clipId);
        const asset = clip ? assets.find((a) => a.id === clip.assetId) : null;
        if (clip && onClipTrim) {
          const maxEnd = asset?.duration ?? clip.endTime + 999;
          onClipTrim(drag.clipId, clip.startTime, Math.max(clip.startTime + FRAME_DUR, Math.min(clip.endTime + deltaSec, maxEnd)));
        }

      } else if (drag.kind === 'ovl-move' && sequence) {
        const ovl = sequence.overlayClips?.find((c) => c.id === drag.clipId);
        if (ovl && onOverlayMove)
          onOverlayMove(drag.clipId, Math.max(0, ovl.globalStart + deltaSec));

      } else if (drag.kind === 'ovl-trim-l' && sequence) {
        const ovl = sequence.overlayClips?.find((c) => c.id === drag.clipId);
        if (ovl && onOverlayTrim) {
          const shrink = Math.min(deltaSec, ovl.duration - FRAME_DUR);
          onOverlayTrim(drag.clipId, Math.max(0, ovl.globalStart + shrink), Math.max(FRAME_DUR, ovl.duration - shrink));
        }

      } else if (drag.kind === 'ovl-trim-r' && sequence) {
        const ovl = sequence.overlayClips?.find((c) => c.id === drag.clipId);
        if (ovl && onOverlayTrim)
          onOverlayTrim(drag.clipId, ovl.globalStart, Math.max(FRAME_DUR, ovl.duration + deltaSec));

      } else if (drag.kind === 'cap-move') {
        const cap = captions.find((c) => c.id === drag.clipId);
        if (cap && onCaptionMove)
          onCaptionMove(drag.clipId, Math.max(0, cap.startTime + deltaSec));

      } else if (drag.kind === 'cap-trim-l') {
        const cap = captions.find((c) => c.id === drag.clipId);
        if (cap && onCaptionResize) {
          const newStart = Math.max(0, Math.min(cap.startTime + deltaSec, cap.endTime - 0.1));
          onCaptionResize(drag.clipId, newStart, cap.endTime);
        }

      } else if (drag.kind === 'cap-trim-r') {
        const cap = captions.find((c) => c.id === drag.clipId);
        if (cap && onCaptionResize) {
          const newEnd = Math.max(cap.startTime + 0.1, cap.endTime + deltaSec);
          onCaptionResize(drag.clipId, cap.startTime, newEnd);
        }
      }

      setDrag(null);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [drag, sequence, assets, captions, pxPerSec, onSeek, totalDuration,
      onClipMove, onClipTrim, onOverlayMove, onOverlayTrim,
      onCaptionMove, onCaptionResize]);

  // ── Track-click-to-seek ───────────────────────────────────────────────────
  const handleTrackClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (drag) return;
      const rect = e.currentTarget.getBoundingClientRect();
      onSeek(Math.max(0, Math.min((e.clientX - rect.left) / pxPerSec, totalDuration)));
    },
    [drag, pxPerSec, onSeek, totalDuration],
  );

  const getAsset = (id: string) => assets.find((a) => a.id === id);

  const tickInterval = pxPerSec >= 20 ? 1 : pxPerSec >= 8 ? 5 : 10;
  const ticks        = Array.from(
    { length: Math.ceil(totalDuration / tickInterval) + 1 },
    (_, i) => i * tickInterval,
  );

  // ── Render a video clip ───────────────────────────────────────────────────
  const renderClip = (clip: EditClip) => {
    const asset    = getAsset(clip.assetId);
    const isActive = Boolean(drag && 'clipId' in drag && drag.clipId === clip.id);
    const isHover  = hoveredClipId === clip.id;
    const dx       = isActive && drag && 'dx' in drag ? drag.dx : 0;

    let gStart    = clip.globalStart ?? 0;
    let startTime = clip.startTime;
    let endTime   = clip.endTime;

    if (isActive && drag) {
      const ds = dx / pxPerSec;
      if (drag.kind === 'move')   gStart    = Math.max(0, gStart + ds);
      if (drag.kind === 'trim-l') startTime = Math.max(0, Math.min(startTime + ds, endTime - FRAME_DUR));
      if (drag.kind === 'trim-r') {
        const maxEnd = asset?.duration ?? endTime + 999;
        endTime = Math.max(startTime + FRAME_DUR, Math.min(endTime + ds, maxEnd));
      }
    }

    const duration = (endTime - startTime) / (clip.playbackRate || 1);
    const left     = gStart * pxPerSec;
    const width    = Math.max(duration * pxPerSec, 22);
    const color    = SEGMENT_COLORS[clip.segmentLabel ?? ''] ?? CATEGORY_COLORS[asset?.category ?? 'broll'] ?? '#555';
    const selected = selectedClipId === clip.id;

    return (
      <div
        key={clip.id}
        onMouseEnter={() => setHoveredClipId(clip.id)}
        onMouseLeave={() => setHoveredClipId(null)}
        style={{
          position: 'absolute', left, width,
          top: 3, height: TRACK_HEIGHT - 6,
          backgroundColor: `${color}20`,
          border: selected ? `1px solid ${color}` : `1px solid ${color}50`,
          borderLeft: `2px solid ${color}`,
          borderRadius: 3,
          outline: isActive ? `1px solid ${color}90` : 'none',
          zIndex: isActive ? 20 : (selected ? 10 : 1),
          userSelect: 'none',
        }}
      >
        <div onMouseDown={(e) => { e.stopPropagation(); setDrag({ kind: 'trim-l', clipId: clip.id, startX: e.clientX, dx: 0 }); }}
          style={{ position: 'absolute', left: 0, top: 0, width: 7, height: '100%', cursor: 'col-resize', backgroundColor: isHover || selected ? `${color}60` : 'transparent', borderRadius: '3px 0 0 3px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {(isHover || selected) && <div style={{ width: 2, height: 10, borderRadius: 1, backgroundColor: `${color}cc` }} />}
        </div>

        <div
          onMouseDown={(e) => { e.stopPropagation(); setDrag({ kind: 'move', clipId: clip.id, startX: e.clientX, dx: 0 }); }}
          onClick={(e) => { e.stopPropagation(); if (Math.abs(dx) < 3) onClipSelect(clip.id); }}
          style={{ position: 'absolute', left: 7, right: 7, top: 0, height: '100%', cursor: isActive && drag?.kind === 'move' ? 'grabbing' : 'grab', overflow: 'hidden' }}
          title={asset?.name ?? clip.id}
        >
          <span style={{ fontSize: 8, fontFamily: 'monospace', color: `${color}cc`, padding: '2px 4px', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', textTransform: 'uppercase', letterSpacing: '0.05em', pointerEvents: 'none' }}>
            {asset?.name ?? clip.id}
          </span>
          {selected && (
            <span style={{ fontSize: 7, fontFamily: 'monospace', color: `${color}88`, padding: '0 4px', display: 'block', pointerEvents: 'none' }}>
              {startTime.toFixed(2)}–{endTime.toFixed(2)}s
            </span>
          )}
        </div>

        {isHover && onClipDelete && (
          <div onMouseDown={(e) => { e.stopPropagation(); onClipDelete(clip.id); }}
            style={{ position: 'absolute', top: 2, right: 10, width: 14, height: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#ef444480', borderRadius: 2, cursor: 'pointer', fontSize: 9, color: '#fff', lineHeight: 1, zIndex: 30 }}>
            ×
          </div>
        )}

        <div onMouseDown={(e) => { e.stopPropagation(); setDrag({ kind: 'trim-r', clipId: clip.id, startX: e.clientX, dx: 0 }); }}
          style={{ position: 'absolute', right: 0, top: 0, width: 7, height: '100%', cursor: 'col-resize', backgroundColor: isHover || selected ? `${color}60` : 'transparent', borderRadius: '0 3px 3px 0', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {(isHover || selected) && <div style={{ width: 2, height: 10, borderRadius: 1, backgroundColor: `${color}cc` }} />}
        </div>
      </div>
    );
  };

  // ── Render an overlay clip ────────────────────────────────────────────────
  const renderOverlayClip = (ovl: OverlayClip) => {
    const asset      = getAsset(ovl.assetId);
    const isActive   = Boolean(drag && 'clipId' in drag && drag.clipId === ovl.id);
    const isHover    = hoveredClipId === ovl.id;
    const isSelected = selectedOverlayId === ovl.id;
    const dx         = isActive && drag && 'dx' in drag ? drag.dx : 0;
    const color      = '#8b5cf6';

    let gStart   = ovl.globalStart;
    let duration = ovl.duration;

    if (isActive && drag) {
      const ds = dx / pxPerSec;
      if (drag.kind === 'ovl-move')   gStart   = Math.max(0, gStart + ds);
      if (drag.kind === 'ovl-trim-l') { const s = Math.min(ds, duration - FRAME_DUR); gStart = Math.max(0, gStart + s); duration = Math.max(FRAME_DUR, duration - s); }
      if (drag.kind === 'ovl-trim-r') duration = Math.max(FRAME_DUR, duration + ds);
    }

    const left  = gStart * pxPerSec;
    const width = Math.max(duration * pxPerSec, 22);

    return (
      <div key={ovl.id}
        onMouseEnter={() => setHoveredClipId(ovl.id)}
        onMouseLeave={() => setHoveredClipId(null)}
        style={{ position: 'absolute', left, width, top: 3, height: TRACK_HEIGHT - 6, backgroundColor: isSelected ? `${color}35` : `${color}25`, border: isSelected ? `1px solid ${color}` : `1px solid ${color}60`, borderLeft: `2px solid ${color}`, borderRadius: 3, outline: isActive ? `1px solid ${color}90` : 'none', zIndex: isActive ? 20 : (isSelected ? 10 : 1), userSelect: 'none' }}>
        <div onMouseDown={(e) => { e.stopPropagation(); setDrag({ kind: 'ovl-trim-l', clipId: ovl.id, startX: e.clientX, dx: 0 }); }}
          style={{ position: 'absolute', left: 0, top: 0, width: 7, height: '100%', cursor: 'col-resize', backgroundColor: isHover || isSelected ? `${color}60` : 'transparent', borderRadius: '3px 0 0 3px' }} />
        <div
          onMouseDown={(e) => { e.stopPropagation(); setDrag({ kind: 'ovl-move', clipId: ovl.id, startX: e.clientX, dx: 0 }); }}
          onClick={(e) => { e.stopPropagation(); if (Math.abs(dx) < 3) onOverlaySelect?.(isSelected ? null : ovl.id); }}
          style={{ position: 'absolute', left: 7, right: 7, top: 0, height: '100%', cursor: isActive && drag?.kind === 'ovl-move' ? 'grabbing' : 'grab', overflow: 'hidden' }}>
          <span style={{ fontSize: 8, fontFamily: 'monospace', color: `${color}cc`, padding: '2px 4px', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', textTransform: 'uppercase', letterSpacing: '0.05em', pointerEvents: 'none' }}>
            {asset?.name ?? ovl.id}
          </span>
        </div>
        {ovl.popEffect && (
          <div style={{ position: 'absolute', bottom: 2, left: 8, fontSize: 7, fontFamily: 'monospace', color: '#a78bfa', letterSpacing: '0.05em', pointerEvents: 'none', lineHeight: 1 }}>POP</div>
        )}
        {isHover && onOverlayDelete && (
          <div onMouseDown={(e) => { e.stopPropagation(); onOverlayDelete(ovl.id); }}
            style={{ position: 'absolute', top: 2, right: 10, width: 14, height: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#ef444480', borderRadius: 2, cursor: 'pointer', fontSize: 9, color: '#fff', lineHeight: 1, zIndex: 30 }}>×</div>
        )}
        <div onMouseDown={(e) => { e.stopPropagation(); setDrag({ kind: 'ovl-trim-r', clipId: ovl.id, startX: e.clientX, dx: 0 }); }}
          style={{ position: 'absolute', right: 0, top: 0, width: 7, height: '100%', cursor: 'col-resize', backgroundColor: isHover || isSelected ? `${color}60` : 'transparent', borderRadius: '0 3px 3px 0' }} />
      </div>
    );
  };

  // ── Render a caption block ────────────────────────────────────────────────
  const renderCaptionBlock = (cap: Caption) => {
    const isActive   = Boolean(drag && 'clipId' in drag && drag.clipId === cap.id);
    const isHover    = hoveredClipId === cap.id;
    const isSelected = selectedCaptionId === cap.id;
    const dx         = isActive && drag && 'dx' in drag ? drag.dx : 0;
    const color      = CAPTION_COLOR;

    let startTime = cap.startTime;
    let endTime   = cap.endTime;

    if (isActive && drag) {
      const ds = dx / pxPerSec;
      if (drag.kind === 'cap-move')   { const dur = endTime - startTime; startTime = Math.max(0, startTime + ds); endTime = startTime + dur; }
      if (drag.kind === 'cap-trim-l') startTime = Math.max(0, Math.min(startTime + ds, endTime - 0.1));
      if (drag.kind === 'cap-trim-r') endTime   = Math.max(startTime + 0.1, endTime + ds);
    }

    const left  = startTime * pxPerSec;
    const width = Math.max((endTime - startTime) * pxPerSec, 24);

    return (
      <div key={cap.id}
        onMouseEnter={() => setHoveredClipId(cap.id)}
        onMouseLeave={() => setHoveredClipId(null)}
        style={{ position: 'absolute', left, width, top: 3, height: TRACK_HEIGHT - 6, backgroundColor: isSelected ? `${color}30` : `${color}18`, border: isSelected ? `1px solid ${color}` : `1px solid ${color}55`, borderLeft: `2px solid ${color}`, borderRadius: 3, outline: isActive ? `1px solid ${color}80` : 'none', zIndex: isActive ? 20 : (isSelected ? 10 : 1), userSelect: 'none' }}>
        <div onMouseDown={(e) => { e.stopPropagation(); setDrag({ kind: 'cap-trim-l', clipId: cap.id, startX: e.clientX, dx: 0 }); }}
          style={{ position: 'absolute', left: 0, top: 0, width: 7, height: '100%', cursor: 'col-resize', backgroundColor: isHover || isSelected ? `${color}50` : 'transparent', borderRadius: '3px 0 0 3px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {(isHover || isSelected) && <div style={{ width: 2, height: 10, borderRadius: 1, backgroundColor: `${color}bb` }} />}
        </div>
        <div
          onMouseDown={(e) => { e.stopPropagation(); setDrag({ kind: 'cap-move', clipId: cap.id, startX: e.clientX, dx: 0 }); }}
          onClick={(e) => { e.stopPropagation(); if (Math.abs(dx) < 3) onCaptionSelect?.(isSelected ? null : cap.id); }}
          style={{ position: 'absolute', left: 7, right: 7, top: 0, height: '100%', cursor: isActive && drag?.kind === 'cap-move' ? 'grabbing' : 'grab', overflow: 'hidden' }}>
          <span style={{ fontSize: 8, fontFamily: 'monospace', color: `${color}dd`, padding: '2px 4px', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', letterSpacing: '0.02em', pointerEvents: 'none' }}>
            {cap.text}
          </span>
          {isSelected && (
            <span style={{ fontSize: 7, fontFamily: 'monospace', color: `${color}77`, padding: '0 4px', display: 'block', pointerEvents: 'none' }}>
              {startTime.toFixed(2)}–{endTime.toFixed(2)}s
            </span>
          )}
        </div>
        {isHover && onCaptionDelete && (
          <div onMouseDown={(e) => { e.stopPropagation(); onCaptionDelete(cap.id); }}
            style={{ position: 'absolute', top: 2, right: 10, width: 14, height: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#ef444480', borderRadius: 2, cursor: 'pointer', fontSize: 9, color: '#fff', lineHeight: 1, zIndex: 30 }}>×</div>
        )}
        <div onMouseDown={(e) => { e.stopPropagation(); setDrag({ kind: 'cap-trim-r', clipId: cap.id, startX: e.clientX, dx: 0 }); }}
          style={{ position: 'absolute', right: 0, top: 0, width: 7, height: '100%', cursor: 'col-resize', backgroundColor: isHover || isSelected ? `${color}50` : 'transparent', borderRadius: '0 3px 3px 0', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {(isHover || isSelected) && <div style={{ width: 2, height: 10, borderRadius: 1, backgroundColor: `${color}bb` }} />}
        </div>
      </div>
    );
  };

  const hookClips = (sequence?.clips ?? []).filter((c) => {
    const a = assets.find((x) => x.id === c.assetId);
    return c.segmentLabel === 'Hook' || a?.category === 'hook';
  });

  const playheadLeft = currentTime * pxPerSec;
  const numDataTracks = (alignmentResult ? 1 : 0) + 3 + (hookClips.length > 0 ? 1 : 0) + 1; // +1 for always-visible CAP track

  return (
    <div className="flex-shrink-0 border-t border-[#222] bg-[#0d0d0d]" style={{ height: TIMELINE_HEIGHT }}>

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between px-3 border-b border-[#1a1a1a]" style={{ height: HEADER_HEIGHT }}>
        <span className="text-[10px] font-mono text-[#555] uppercase tracking-widest">
          {formatTimecode(currentTime)}
          <span className="text-[#333] ml-1">f{Math.round(currentTime * FPS) % FPS}</span>
        </span>

        <div className="flex items-center gap-2">
          {isAligning && (
            <div className="flex items-center gap-1 mr-2">
              <Loader2 size={9} className="text-indigo-400 animate-spin" />
              <span className="text-[9px] font-mono text-indigo-400 uppercase tracking-wider">Timestamping…</span>
            </div>
          )}
          <span className="text-[9px] font-mono text-[#333] mr-1">Zoom</span>
          <button onClick={() => onZoomChange(Math.max(4, zoomLevel - 4))} className="p-1 rounded hover:bg-[#1a1a1a] text-[#555] hover:text-white transition-colors"><Minus size={10} /></button>
          <input type="range" min="4" max="80" step="4" value={zoomLevel} onChange={(e) => onZoomChange(Number(e.target.value))} className="w-20 h-1 accent-indigo-500" />
          <button onClick={() => onZoomChange(Math.min(80, zoomLevel + 4))} className="p-1 rounded hover:bg-[#1a1a1a] text-[#555] hover:text-white transition-colors"><Plus size={10} /></button>
        </div>

        <span className="text-[9px] font-mono text-[#333]">{totalDuration.toFixed(1)}s</span>
      </div>

      {/* ── Tracks area ────────────────────────────────────────────────────── */}
      <div className="flex overflow-hidden" style={{ height: TIMELINE_HEIGHT - HEADER_HEIGHT }}>

        {/* Track labels */}
        <div className="flex-shrink-0 flex flex-col border-r border-[#1a1a1a]" style={{ width: LABEL_WIDTH }}>
          <div style={{ height: RULER_HEIGHT }} className="border-b border-[#1a1a1a]" />
          {alignmentResult && (
            <div className="flex items-center px-2 border-b border-[#1a1a1a]" style={{ height: TRACK_HEIGHT }}>
              <span className="text-[9px] font-mono uppercase tracking-wider" style={{ color: '#818cf8' }}>Align</span>
            </div>
          )}
          <div className="flex items-center px-2 border-b border-[#1a1a1a]" style={{ height: TRACK_HEIGHT }}>
            <span className="text-[9px] font-mono uppercase tracking-wider font-bold text-[#666]">Video</span>
          </div>
          {hookClips.length > 0 && (
            <div className="flex items-center px-2 border-t border-[#1a1a1a]" style={{ height: TRACK_HEIGHT }}>
              <span className="text-[9px] font-mono uppercase tracking-wider" style={{ color: '#6366f1' }}>Hook</span>
            </div>
          )}
          <div className="flex items-center px-2 border-t border-[#1a1a1a]" style={{ height: TRACK_HEIGHT }}>
            <span className="text-[9px] font-mono uppercase tracking-wider text-[#444]">VO</span>
          </div>
          <div className="flex items-center px-2 border-t border-[#1a1a1a]" style={{ height: TRACK_HEIGHT }}>
            <span className="text-[9px] font-mono uppercase tracking-wider" style={{ color: '#8b5cf6' }}>OVL</span>
          </div>
          <div className="flex items-center px-2 border-t border-[#1a1a1a]" style={{ height: TRACK_HEIGHT }}>
            <span className="text-[9px] font-mono uppercase tracking-wider" style={{ color: CAPTION_COLOR }}>CAP</span>
          </div>
        </div>

        {/* Scrollable clip area */}
        <div className="flex-1 overflow-x-auto overflow-y-hidden" ref={clipAreaRef}>
          <div style={{ width: totalWidth, position: 'relative' }}>

            {/* ── Ruler ────────────────────────────────────────────────────── */}
            <div style={{ height: RULER_HEIGHT, position: 'relative' }} className="border-b border-[#1a1a1a] bg-[#080808]" onClick={handleTrackClick}>
              {alignmentResult?.segments.map((seg) => {
                const color = SEGMENT_COLORS[seg.label] ?? '#888';
                return (
                  <div key={seg.label} style={{ position: 'absolute', left: seg.startTime * pxPerSec, width: (seg.endTime - seg.startTime) * pxPerSec, top: 0, height: '100%', backgroundColor: `${color}18`, borderLeft: `2px solid ${color}60` }}>
                    <span style={{ fontSize: 8, fontFamily: 'monospace', color: `${color}cc`, padding: '3px 4px', textTransform: 'uppercase', letterSpacing: '0.08em', display: 'block', lineHeight: 1 }}>{seg.label}</span>
                    <span style={{ fontSize: 7, fontFamily: 'monospace', color: `${color}77`, paddingLeft: 4 }}>{seg.startTime.toFixed(1)}–{seg.endTime.toFixed(1)}s</span>
                  </div>
                );
              })}
              {ticks.map((t) => (
                <div key={t} style={{ position: 'absolute', left: t * pxPerSec, top: 0 }}>
                  <div className="bg-[#2a2a2a]" style={{ width: 1, height: t % (tickInterval * 5) === 0 ? 10 : t % (tickInterval * 2) === 0 ? 6 : 3, marginTop: RULER_HEIGHT - (t % (tickInterval * 5) === 0 ? 10 : t % (tickInterval * 2) === 0 ? 6 : 3) }} />
                  {t % (tickInterval * 5) === 0 && (
                    <span style={{ fontSize: 7, fontFamily: 'monospace', color: '#555', position: 'absolute', top: 2, left: 3, whiteSpace: 'nowrap' }}>{formatTimecode(t)}</span>
                  )}
                </div>
              ))}
            </div>

            {/* ── ALIGN track ──────────────────────────────────────────────── */}
            {alignmentResult && (
              <div style={{ height: TRACK_HEIGHT, position: 'relative' }} className="border-b border-[#1a1a1a]" onClick={handleTrackClick}>
                {alignmentResult.segments.map((seg) => {
                  const color = SEGMENT_COLORS[seg.label] ?? '#888';
                  const left  = seg.startTime * pxPerSec;
                  const width = Math.max((seg.endTime - seg.startTime) * pxPerSec, 12);
                  return (
                    <div key={seg.label} style={{ position: 'absolute', left, width, top: 3, height: TRACK_HEIGHT - 6, backgroundColor: `${color}28`, borderLeft: `2px solid ${color}`, borderRadius: 3, overflow: 'hidden' }}>
                      <span style={{ fontSize: 9, fontFamily: 'monospace', color: `${color}dd`, padding: '2px 4px', display: 'block', textTransform: 'uppercase', letterSpacing: '0.06em' }}>{seg.label} · {seg.words.length}w</span>
                      {seg.words.map((w, wi) => (
                        <div key={wi} style={{ position: 'absolute', left: (w.start - seg.startTime) * pxPerSec, top: 0, width: 1, height: '100%', backgroundColor: `${color}50` }} />
                      ))}
                    </div>
                  );
                })}
              </div>
            )}

            {/* ── VIDEO track ──────────────────────────────────────────────── */}
            <div style={{ height: TRACK_HEIGHT, position: 'relative' }} className="border-b border-[#1a1a1a]" onClick={handleTrackClick}>
              {alignmentResult?.segments.map((seg) => {
                const color = SEGMENT_COLORS[seg.label] ?? '#888';
                return <div key={`vbg-${seg.label}`} style={{ position: 'absolute', left: seg.startTime * pxPerSec, width: (seg.endTime - seg.startTime) * pxPerSec, top: 0, height: '100%', backgroundColor: `${color}07`, borderLeft: `1px solid ${color}20`, pointerEvents: 'none' }} />;
              })}
              {(sequence?.clips ?? []).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((clip) => renderClip(clip))}
            </div>

            {/* ── HOOK audio track ─────────────────────────────────────────── */}
            {hookClips.length > 0 && (
              <div style={{ height: TRACK_HEIGHT, position: 'relative' }} className="border-t border-[#1a1a1a]" onClick={handleTrackClick}>
                {hookClips.map((clip) => {
                  const asset = assets.find((a) => a.id === clip.assetId);
                  const gStart = clip.globalStart ?? 0;
                  const dur = (clip.endTime - clip.startTime) / (clip.playbackRate || 1);
                  return (
                    <div key={clip.id} style={{ position: 'absolute', left: gStart * pxPerSec, width: Math.max(dur * pxPerSec, 20), top: 3, height: TRACK_HEIGHT - 6, backgroundColor: '#6366f118', borderLeft: '2px solid #6366f1', borderRadius: 3, overflow: 'hidden' }}>
                      <span style={{ fontSize: 9, fontFamily: 'monospace', color: '#6366f1cc', padding: '2px 4px', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {asset?.name ?? 'Hook'} · {dur.toFixed(1)}s
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {/* ── VO track ─────────────────────────────────────────────────── */}
            <div style={{ height: TRACK_HEIGHT, position: 'relative' }} className="border-t border-[#1a1a1a]" onClick={handleTrackClick}>
              {sequence?.voiceoverAssetId && (() => {
                const voAsset = assets.find((a) => a.id === sequence.voiceoverAssetId);
                if (!voAsset) return null;
                const offset = sequence.voiceoverOffset ?? 0;
                return (
                  <div style={{ position: 'absolute', left: offset * pxPerSec, width: Math.max(voAsset.duration * pxPerSec, 20), top: 3, height: TRACK_HEIGHT - 6, backgroundColor: '#ec489918', borderLeft: '2px solid #ec4899', borderRadius: 3, overflow: 'hidden' }}>
                    <span style={{ fontSize: 9, fontFamily: 'monospace', color: '#ec4899cc', padding: '2px 4px', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {voAsset.name} · {voAsset.duration.toFixed(1)}s
                    </span>
                    {alignmentResult?.alignedWords.slice(0, 200).map((w, wi) => (
                      <div key={wi} style={{ position: 'absolute', left: (w.start - offset) * pxPerSec, top: 0, width: 1, height: '100%', backgroundColor: '#ec489930' }} />
                    ))}
                  </div>
                );
              })()}
            </div>

            {/* ── OVL track ────────────────────────────────────────────────── */}
            <div style={{ height: TRACK_HEIGHT, position: 'relative' }} className="border-t border-[#1a1a1a]" onClick={(e) => { handleTrackClick(e); onOverlaySelect?.(null); }}>
              {(sequence?.overlayClips ?? []).map((ovl) => renderOverlayClip(ovl))}
            </div>

            {/* ── CAPTION track — always visible ───────────────────────────── */}
            <div style={{ height: TRACK_HEIGHT, position: 'relative' }} className="border-t border-[#1a1a1a]" onClick={(e) => { handleTrackClick(e); onCaptionSelect?.(null); }}>
              {captions.length === 0 ? (
                <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', paddingLeft: 12, pointerEvents: 'none' }}>
                  <span style={{ fontSize: 8, fontFamily: 'monospace', color: '#333', letterSpacing: '0.06em' }}>
                    No captions — generate from Edit tab
                  </span>
                </div>
              ) : (
                captions.map((cap) => renderCaptionBlock(cap))
              )}
            </div>

            {/* ── Segment boundary lines ───────────────────────────────────── */}
            {alignmentResult?.segments.map((seg) => {
              const color = SEGMENT_COLORS[seg.label] ?? '#888';
              return (
                <div key={`vline-${seg.label}`} style={{ position: 'absolute', left: seg.startTime * pxPerSec, top: RULER_HEIGHT, width: 1, height: TRACK_HEIGHT * numDataTracks, backgroundColor: `${color}40`, pointerEvents: 'none', zIndex: 5 }} />
              );
            })}

            {/* ── Playhead ─────────────────────────────────────────────────── */}
            <div
              style={{ position: 'absolute', left: playheadLeft, top: 0, width: 12, height: '100%', transform: 'translateX(-6px)', cursor: drag?.kind === 'playhead' ? 'grabbing' : 'grab', zIndex: 30 }}
              onMouseDown={(e) => { e.stopPropagation(); setDrag({ kind: 'playhead', startX: e.clientX, startTime: currentTime }); }}
            >
              <div style={{ position: 'absolute', left: 6, top: 0, width: 1, height: '100%', backgroundColor: '#ef4444', pointerEvents: 'none' }} />
              <div style={{ position: 'absolute', top: 0, left: 2, width: 8, height: 8, backgroundColor: '#ef4444', clipPath: 'polygon(50% 100%, 0% 0%, 100% 0%)', transform: 'rotate(180deg)', pointerEvents: 'none' }} />
            </div>

          </div>
        </div>
      </div>
    </div>
  );
};

export default Timeline;
