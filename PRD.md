# Product Requirements Document (PRD): Director v3.1

## 1. Product Overview
**Director v3.1** is an intelligent AI-powered video editing and automation tool designed to bridge the gap between raw footage and professional-grade sequences. By leveraging Gemini's multimodal capabilities, the platform automatically analyzes visual and audio assets, generates optimized Edit Decision Lists (EDLs), and provides a robust environment for final stitching and export.

## 2. Target Audience
- **Social Media Content Creators:** Who need to quickly turn raw clips into engaging short-form videos.
- **Marketing Teams:** Developing product showcase videos or promotional content with voiceovers.
- **Video Editors:** Looking for an AI-assisted "rough cut" tool to jumpstart their creative process.
- **AI Enthusiasts:** Interested in the intersection of LLMs and multimedia production.

## 3. Key Features

### 3.1. Asset Management & AI Analysis
- **Multi-Category Uploads:** Support for Hook, Product Shots, B-Roll, Reference, Voiceover, and CTA assets.
- **Visual Intelligence:** Automatically extracts frames and uses Gemini to analyze visual content, mood, aesthetic, and "edit potential."
- **Audio Analysis:** Transcribes voiceover and hook clips, analyzing tone, pace, and energy.
- **Talking Head Detection:** Specialized logic to identify speaker-to-camera footage for prioritize synchronization.

### 3.2. AI-Driven Sequence Generation (Magic Stitch)
- **Script-to-Video:** Generates a full editing sequence based on a provided script and creative prompt.
- **Smart EDL Generation:** AI chooses the best sub-segments of raw footage, adjusts playback rates for dynamic pacing, and orders clips for narrative flow.
- **Relational Sync:** Intelligently offsets voiceovers based on whether the intro/hook is a talking head or b-roll.

### 3.3. Advanced Timeline Editor
- **Multi-Track Editing:** Visual tracks for B-roll, Main clips, and Music/Voiceover.
- **Clip Inspector:** Granular control over "In" and "Out" points, playback speed (0.5x to 3x), and audio muting.
- **Real-Time Preview:** Synchronized playback engine that handles video, audio, and timeline state simultaneously.
- **Timeline Zoom:** Interactive zoom (2px to 50px per second) for precise frame-level editing.

### 3.4. Professional Export Suite
- **In-Browser Video Stitching:** Uses `MediaRecorder` and `Canvas` to render and download a finalized MP4 (WebM) file directly from the browser.
- **Premiere Pro Integration:** Generates standard Final Cut Pro XML files for professional handoff, preserving all cuts, timings, and metadata.
- **Relink Readiness:** Exports include path metadata to facilitate "Relink Media" workflows in high-end NLEs.

## 4. Technical Stack
- **Frontend:** React (Vite), TypeScript, Tailwind CSS.
- **Animations:** Motion (Framer Motion).
- **AI Integration:** Google Generative AI (Gemini 1.5 Flash & Pro).
- **Editor Engine:** Dnd-kit (for timeline interactions), Web Audio API (for mixing), Canvas/MediaRecorder (for export).
- **Metadata Management:** LocalStorage for persistent configuration and API keys.

## 5. User Journey
1. **Upload Assets:** User drops video and audio files into designated categories.
2. **AI Analysis:** "Analyze All" identifies key moments and content in the raw footage.
3. **Input Context:** User provides a script or creative direction.
4. **Generate Sequence:** AI proposes an EDL based on assets and script.
5. **Refine Timeline:** User adjusts cuts, speeds, or order in the timeline editor.
6. **Export:** User downloads the web-ready video or the Premiere XML for professional finishing.

## 6. Future Enhancements (Roadmap)
- **Live Voiceover Generation:** Integrated Text-to-Speech (TTS) to generate voiceovers directly from the script.
- **Background Music Integration:** AI-driven selection of royalty-free tracks based on video mood.
- **Transition Effects:** Support for cross-fades, wipes, and AI-timed transitions.
- **Cloud Rendering:** Server-side high-bitrate rendering for production-level delivery.
- **Smart Captions:** Automatic burning of captions into the video file during export.
