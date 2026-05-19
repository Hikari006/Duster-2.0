export async function extractFrames(file: File, count: number): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    const frames: string[] = [];
    let currentFrame = 0;

    const cleanup = () => {
      URL.revokeObjectURL(url);
      video.remove();
    };

    video.onerror = () => {
      cleanup();
      reject(new Error('Failed to load video for frame extraction'));
    };

    video.onloadedmetadata = () => {
      const duration = video.duration;
      if (!isFinite(duration) || duration <= 0) {
        cleanup();
        resolve([]);
        return;
      }

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        cleanup();
        reject(new Error('Could not get canvas context'));
        return;
      }

      canvas.width = 320;
      canvas.height = Math.round((320 * video.videoHeight) / Math.max(video.videoWidth, 1));

      const seekToFrame = (frameIndex: number) => {
        if (frameIndex >= count) {
          cleanup();
          resolve(frames);
          return;
        }

        const time = (frameIndex / Math.max(count - 1, 1)) * (duration * 0.9);
        video.currentTime = Math.max(0, Math.min(time, duration - 0.1));
      };

      video.onseeked = () => {
        try {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
          frames.push(dataUrl);
          currentFrame++;
          seekToFrame(currentFrame);
        } catch (e) {
          cleanup();
          reject(e);
        }
      };

      seekToFrame(0);
    };

    video.src = url;
  });
}
