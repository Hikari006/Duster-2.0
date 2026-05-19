# Architectural Design Document: Director v3.1
**Version:** 3.1.1 — ElevenLabs Force Alignment Update  
**Last Updated:** 2026-05-04

---

## 1. Executive Summary
Director v3.1 is a web-based, AI-orchestrated video editing platform. It automates the "rough cut" phase of video production by analyzing raw assets (visual and audio), generating a narrative-aligned sequence based on a user script, and providing an interactive timeline for refinement and export.

**v3.1.1 Addition:** The platform now integrates the **ElevenLabs Force Alignment API** as a dedicated timestamp extraction layer. Rather than generating audio, this layer submits a pre-recorded voiceover (uploaded by the user) alongside the plain-text script transcript to 11Labs' forced alignment endpoint. The returned word-level timestamps become the **master source of truth** for all segment cut points, superseding Gemini's EDL for boundary decisions. Gemini continues to select the best sub-clips and in/out points *within* each timestamp-defined segment.

---

## 2. Technical Stack
- **Framework:** React 18+ (Vite)
- **Language:** TypeScript (Strict Mode)
- **Styling:** Tailwind CSS (Utility-first)
- **Animation:** Motion (framer-motion) for UI transitions and overlays
- **Iconography:** Lucide-React
- **AI Core:** Google Gemini 1.5 Flash (for fast analysis) and Gemini 1.5 Pro (for complex reasoning)
- **Force Alignment:** ElevenLabs Force Alignment API (audio file + transcript → word-level timestamps)
- **Drag & Drop:** `@dnd-kit` (Sortable hierarchy for timeline clips)
- **Multimedia Handling:** Web Audio API, `MediaRecorder`, HTML5 Canvas (for rendering)

---

## 3. Data Architecture

### 3.1. Core Models (`/src/types.ts`)
```typescript
type AssetCategory = 'hook' | 'product' | 'broll' | 'reference' | 'voiceover' | 'cta';

// NEW: Segment label types supported in the script editor
type SegmentLabel = 'Hook' | 'Product' | 'CTA';

// NEW: A single word-level timestamp entry returned by 11Labs Force Alignment
interface AlignedWord {
  word: string;
  start: number;   // seconds from audio start
  end: number;     // seconds from audio start
}

// NEW: A resolved segment — maps a script label to its precise time window
interface AlignedSegment {
  label: SegmentLabel;
  startTime: number;        // timestamp of first word after the label
  endTime: number;          // timestamp of last word in this segment
  words: AlignedWord[];     // all aligned words within this segment
  assetCategory: AssetCategory; // 'hook' | 'product' | 'cta'
}

// NEW: Top-level alignment result stored after a successful 11Labs API call
interface ForceAlignmentResult {
  audioAssetId: string;     // ID of the uploaded voiceover asset
  scriptHash: string;       // Hash of the script text at time of alignment (for lock validation)
  alignedWords: AlignedWord[];
  segments: AlignedSegment[];
  alignedAt: number;        // Unix timestamp of when alignment was performed
  isLocked: boolean;        // true once alignment succeeds; script editor is read-only
}

interface VideoAsset {
  id: string;
  name: string;
  url: string;        // Blob URL for local preview
  file: File;         // Source file object
  category: AssetCategory;
  duration: number;
  analysis?: string;  // AI-generated visual description
  frames?: string[];  // Base64 extracted frames
  transcript?: string;// AI-generated audio transcription
  isTalkingHead?: boolean;
}

interface EditClip {
  assetId: string;
  startTime: number;
  endTime: number;
  playbackRate: number; // 0.5x to 3.0x
  order: number;
  muteAudio?: boolean;
  segmentLabel?: SegmentLabel; // NEW: which segment this clip belongs to
  isBrollFallback?: boolean;   // NEW: true if inserted as a duration fallback
}

interface EditSequence {
  clips: EditClip[];
  totalDuration: number;
  voiceoverAssetId?: string;
  voiceoverOffset?: number;      // Sync point for voiceover start
  alignmentResult?: ForceAlignmentResult; // NEW: attached alignment data
}
```

---

## 4. System Workflows

### 4.1. Intelligent Asset Analysis Pipeline
When a user uploads assets and triggers "Analyze":
1. **Frame Extraction:** Source video is loaded into a hidden `<video>` element. 3-5 frames are captured at calculated intervals as JPEGs (Base64).
2. **Visual Analysis (Gemini 1.5 Flash):** Sends frames + prompt asking for "Visual Content", "Mood", and "Key Timestamps".
3. **Audio Analysis:** Sends the audio stream (or file) to Gemini for transcription and energy analysis.
4. **Talking Head Detection:** Specialized image-based prompt to determine if the speaker is looking at the camera (critical for "Hook" logic).

### 4.2. ElevenLabs Force Alignment Pipeline (NEW)

This pipeline is triggered when the user clicks **"Align Voiceover"** after writing the labelled script and uploading the voiceover audio file.

#### Step 1 — Script Parsing
The script editor enforces exactly three markers: `Hook:`, `Product:`, `CTA:`. On alignment trigger, the script is parsed into segments:

```typescript
// Input:
// "Hook: welcome to our brand
//  Product: here is our amazing product
//  CTA: get yours today"

interface ParsedScriptSegment {
  label: SegmentLabel;
  text: string; // text after the colon, trimmed
}

// Output: [
//   { label: 'Hook',    text: 'welcome to our brand' },
//   { label: 'Product', text: 'here is our amazing product' },
//   { label: 'CTA',     text: 'get yours today' }
// ]
```

The full plain-text transcript submitted to 11Labs is the concatenation of all segment texts (labels stripped), preserving natural word order as spoken in the audio.

#### Step 2 — Force Alignment API Call

```typescript
// POST to ElevenLabs Force Alignment endpoint
// Content-Type: multipart/form-data

const formData = new FormData();
formData.append('audio', voiceoverFile);          // uploaded WAV/MP3
formData.append('transcript', strippedTranscript); // labels-stripped text

const response = await fetch('https://api.elevenlabs.io/v1/audio/forced-alignment', {
  method: 'POST',
  headers: { 'xi-api-key': ELEVENLABS_API_KEY },
  body: formData,
});

// Response shape:
// { alignment: { words: Array<{ word: string, start: number, end: number }> } }
```

#### Step 3 — Segment Boundary Resolution
For each parsed script segment, the system locates the **first word** of that segment's text within the returned `alignedWords` array. The `start` timestamp of that first word is the segment's `startTime`. The `end` timestamp of the last word of that segment's text is the segment's `endTime`.

```typescript
function resolveSegments(
  parsedSegments: ParsedScriptSegment[],
  alignedWords: AlignedWord[]
): AlignedSegment[] {
  // For each segment, find the index of its first word in alignedWords.
  // startTime = alignedWords[firstWordIndex].start
  // endTime   = alignedWords[lastWordIndex].end
  // words     = alignedWords.slice(firstWordIndex, lastWordIndex + 1)
}
```

#### Step 4 — Lock & Store
Once segments are resolved:
- `ForceAlignmentResult` is stored in React state and persisted to `localStorage`.
- `scriptHash` (SHA-256 of the raw script string) is stored alongside the result.
- The script editor component transitions to **read-only** mode.
- A **"Reset Alignment"** button becomes visible, which clears the stored result, deletes the hash, and re-enables the script editor.

### 4.3. The "Magic Stitch" (EDL Generation) — Updated

Gemini 1.5 Pro acts as the Lead Editor. It receives:
- All analyzed `VideoAsset` metadata.
- User-provided **Script** and **Creative Intent**.
- **`AlignedSegment[]`** — the resolved segments from 11Labs (segment label, startTime, endTime).
- **System Constraints:**
  - Segment boundaries (start/end times) are fixed by 11Labs timestamps and **must not be altered**.
  - Gemini selects the best asset sub-clips and playback rates *within* each segment window.
  - If Hook = Talking Head: `voiceoverOffset` = Hook duration (synchronous).
  - If Hook = B-Roll: `voiceoverOffset` = 0 (voiceover overlay).
- **Output:** A JSON-valid `EditSequence` with `segmentLabel` annotated on each `EditClip`, and playback rates optimised for duration reconciliation.

### 4.4. Footage Duration Reconciliation (NEW)

After Gemini generates the EDL, each segment's total footage duration is validated against the 11Labs-defined segment duration. If there is a shortfall:

```
segmentDuration  = alignedSegment.endTime - alignedSegment.startTime
footageDuration  = sum of (clip.endTime - clip.startTime) / clip.playbackRate
                   for all clips in the segment

if footageDuration < segmentDuration:
  Step 1 — Slow playback: reduce playbackRate toward 0.5x minimum.
            Recalculate footageDuration at new rate.
  
  if footageDuration still < segmentDuration:
    Step 2 — B-Roll fallback: select next-best b-roll asset from
              VideoAsset[] where category === 'broll', ranked by
              Gemini analysis score. Insert as an additional EditClip
              with isBrollFallback = true. Repeat until gap is filled
              or no more b-roll assets remain.
  
  if gap remains and no b-roll left:
    Flag clip with a WARNING in the Clip Inspector.
    User must upload additional footage.
```

---

## 5. Timeline Engine & Sync Logic

### 5.1. The Sync Loop
The app maintains a global `currentTime` state.
- **`videoRef` Sync:** A `useEffect` monitors `currentTime`. It calculates which `EditClip` should be active. It maps the *Global Time* to the *Local Clip Time* using:
  `localTime = (currentTime - clip.globalStart) * clip.playbackRate + clip.startInAsset`.
- **Latency Guard:** Uses a `Math.abs(current - expected) > 0.2` check before seeking to prevent frame stuttering while the clock is ticking.

### 5.2. Playback State Control
- Uses a `setInterval` (100ms) to advance `currentTime` based on `previewSpeed`.
- **Ref Pattern:** Uses `currentTimeRef` (useRef) to ensure the `handleExport` loop doesn't encounter stale closures during frame rendering.

### 5.3. Alignment Waveform Track (NEW)

A dedicated **Script Alignment Track** lane is rendered below the existing timeline tracks. It is only visible when a `ForceAlignmentResult` is present in state.

**Visual Design:**
- Full-width waveform rendered via `Web Audio API` → `AnalyserNode` → `Canvas` (offline rendering at mount time).
- Three colour-coded region bands overlaid on the waveform:
  - 🟣 **Indigo (`#6366f1`)** — Hook segment
  - 🟦 **Blue (`#3b82f6`)** — Product segment
  - 🟠 **Amber (`#f59e0b`)** — CTA segment
- Each region band spans from `alignedSegment.startTime` to `alignedSegment.endTime`, scaled to the current timeline zoom level.
- Word-level tick marks rendered as 1px vertical lines at each `AlignedWord.start` position within the band.
- A floating label (e.g. `"HOOK"`, `"PRODUCT"`, `"CTA"`) in 10px bold uppercase mono font is pinned to the left edge of each band.

**Interaction:**
- The track is **read-only** — no drag or resize interactions.
- Hovering a tick mark shows a tooltip: `"[word]  [start]s → [end]s"`.
- The playhead indicator extends through this track, highlighting the currently spoken word in white.

---

## 6. Export Architecture

### 6.1. MP4 (WebM) Rendering
The export system doesn't "save" the video tags; it re-renders the entire timeline to a canvas.
1. **Source:** `canvas = document.createElement('canvas')`.
2. **Video Capture:** `canvas.captureStream(30)`.
3. **Audio Mixing:**
   - `AudioContext` creates sources from `videoRef` and `voiceoverRef`.
   - `createMediaStreamDestination()` mixes them into a single track.
4. **Recording:** `MediaRecorder` captures the combined stream (VP9/Opus).
5. **Frame-to-Frame Loop:** `requestAnimationFrame` calls `ctx.drawImage(videoRef.current)` in perfect sync with the audio context advances.
6. **NEW — Alignment Validation Pre-Export:** Before export begins, the system verifies that the current `EditSequence` segment boundaries match the stored `ForceAlignmentResult` timestamps (within ±50ms tolerance). If a mismatch is detected (e.g. user manually moved a cut point past a segment boundary), a warning modal is shown.

### 6.2. Premiere Pro XML Export
Generates a `Final Cut Pro XML (XMEML)` string.
- Maps `EditClip` objects to `<clipitem>` entries.
- Translates seconds to frames based on fixed 30fps.
- Injects `<pathurl>` containing the local blob URL (allowing the user to "Relink" to original files in Premiere).
- **NEW:** Injects `<comment>` metadata on each `<clipitem>` with `segmentLabel` and `isBrollFallback` values for traceability in professional NLE workflows.

---

## 7. UI/UX Principles
- **Aesthetic:** "Technical Brutalism" — Black backgrounds, indigo accents, 10px bold uppercase labels, mono fonts for data.
- **Information Density:** High-density sidebars for AI insights and property inspectors.
- **Feedback:** Shimmering AI status bars, circular progress rings during export, and "AI Reasoning" tooltips to explain editorial choices.
- **NEW — Alignment State Indicator:** A persistent status pill in the top toolbar shows one of three states:
  - `⬜ NO ALIGNMENT` — Script written, no voiceover uploaded yet.
  - `⏳ ALIGNING...` — Force alignment API call in progress (pulsing indigo).
  - `🔒 ALIGNED` — Timestamps resolved, script locked (solid green with lock icon).

---

## 8. Setup & Development

```bash
# Core Dependencies
npm i @google/genai lucide-react motion clsx tailwind-merge @dnd-kit/core @dnd-kit/sortable react-dropzone

# Env Requirements
GEMINI_API_KEY=your_gemini_key_here
ELEVENLABS_API_KEY=your_elevenlabs_key_here
```

### API Key Notes
- `GEMINI_API_KEY`: Used for visual analysis, audio transcription, and EDL generation.
- `ELEVENLABS_API_KEY`: Used **exclusively** for the Force Alignment endpoint. No TTS calls are made. Keys can be overridden via `localStorage` for user-specific control.

### Critical Security Notice
API keys are handled server-side where possible, but for client-side functionality, keys can be overridden via `localStorage` for user-specific control. The ElevenLabs key scope should be restricted to Force Alignment only in production environments.
