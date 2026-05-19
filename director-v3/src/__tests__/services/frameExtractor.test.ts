import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('frameExtractor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('handles invalid/empty file gracefully by rejecting or resolving empty', async () => {
    // Mock document.createElement to return a video element that errors
    const mockVideo = {
      preload: '',
      muted: false,
      playsInline: false,
      src: '',
      onerror: null as ((e: Event) => void) | null,
      onloadedmetadata: null as ((e: Event) => void) | null,
      onseeked: null as ((e: Event) => void) | null,
      duration: NaN,
      videoHeight: 0,
      videoWidth: 0,
      currentTime: 0,
      remove: vi.fn(),
    };

    const originalCreateElement = document.createElement.bind(document);
    const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'video') return mockVideo as unknown as HTMLVideoElement;
      return originalCreateElement(tag);
    });

    const mockCreateObjectURL = vi.fn().mockReturnValue('blob:mock-url');
    const mockRevokeObjectURL = vi.fn();
    global.URL.createObjectURL = mockCreateObjectURL;
    global.URL.revokeObjectURL = mockRevokeObjectURL;

    // Dynamically import after mocks are set
    const { extractFrames } = await import('../../services/frameExtractor');

    const mockFile = new File(['fake video data'], 'test.mp4', { type: 'video/mp4' });

    // Trigger the error handler by simulating video error
    const promise = extractFrames(mockFile, 4);

    // Simulate error event
    if (mockVideo.onerror) {
      mockVideo.onerror(new Event('error'));
    }

    await expect(promise).rejects.toThrow();

    createElementSpy.mockRestore();
  });

  it('resolves empty array when video has zero duration', async () => {
    const mockVideo = {
      preload: '',
      muted: false,
      playsInline: false,
      src: '',
      onerror: null as ((e: Event) => void) | null,
      onloadedmetadata: null as ((e: Event) => void) | null,
      onseeked: null as ((e: Event) => void) | null,
      duration: 0,
      videoHeight: 100,
      videoWidth: 100,
      currentTime: 0,
      remove: vi.fn(),
    };

    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'video') return mockVideo as unknown as HTMLVideoElement;
      return originalCreateElement(tag);
    });

    global.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-url');
    global.URL.revokeObjectURL = vi.fn();

    const { extractFrames } = await import('../../services/frameExtractor');

    const mockFile = new File(['fake video data'], 'test.mp4', { type: 'video/mp4' });
    const promise = extractFrames(mockFile, 4);

    // Simulate metadata loaded with zero duration
    if (mockVideo.onloadedmetadata) {
      mockVideo.onloadedmetadata(new Event('loadedmetadata'));
    }

    const frames = await promise;
    expect(frames).toEqual([]);

    vi.restoreAllMocks();
  });
});
