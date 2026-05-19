import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { EditSequence, VideoAsset, ForceAlignmentResult } from '../../types';

const mockAssets: VideoAsset[] = [
  {
    id: 'asset_1',
    name: 'hook-clip',
    url: 'blob:mock-1',
    file: new File([], 'hook.mp4'),
    category: 'hook',
    duration: 5,
  },
  {
    id: 'asset_2',
    name: 'product-shot',
    url: 'blob:mock-2',
    file: new File([], 'product.mp4'),
    category: 'product',
    duration: 10,
  },
];

const mockSequence: EditSequence = {
  clips: [
    {
      id: 'clip_1',
      assetId: 'asset_1',
      startTime: 0,
      endTime: 5,
      playbackRate: 1.0,
      order: 0,
      globalStart: 0,
      segmentLabel: 'Hook',
    },
    {
      id: 'clip_2',
      assetId: 'asset_2',
      startTime: 0,
      endTime: 10,
      playbackRate: 1.0,
      order: 1,
      globalStart: 5,
      segmentLabel: 'Product',
    },
  ],
  totalDuration: 15,
};

describe('exportService', () => {
  let appendChildSpy: ReturnType<typeof vi.spyOn>;
  let removeChildSpy: ReturnType<typeof vi.spyOn>;
  let createObjectURLSpy: ReturnType<typeof vi.fn>;
  let revokeObjectURLSpy: ReturnType<typeof vi.fn>;
  let clickSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    createObjectURLSpy = vi.fn().mockReturnValue('blob:mock-download-url');
    revokeObjectURLSpy = vi.fn();
    global.URL.createObjectURL = createObjectURLSpy;
    global.URL.revokeObjectURL = revokeObjectURLSpy;

    clickSpy = vi.fn();
    appendChildSpy = vi.spyOn(document.body, 'appendChild').mockImplementation(() => document.body);
    removeChildSpy = vi.spyOn(document.body, 'removeChild').mockImplementation(() => document.body as unknown as ChildNode);

    // Mock createElement for anchor element
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'a') {
        const el = origCreate('a');
        el.click = clickSpy;
        return el;
      }
      return origCreate(tag);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exportWebM triggers a download', async () => {
    const { exportWebM } = await import('../../services/exportService');
    // Mock alert
    const alertSpy = vi.spyOn(global, 'alert').mockImplementation(() => {});
    exportWebM(mockSequence, mockAssets);
    expect(createObjectURLSpy).toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('exportPremiereXML triggers a download with XML content', async () => {
    const { exportPremiereXML } = await import('../../services/exportService');
    exportPremiereXML(mockSequence, mockAssets);
    expect(createObjectURLSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'application/xml' })
    );
    expect(clickSpy).toHaveBeenCalled();
  });

  it('exportPremiereXML includes clip names in the XML', async () => {
    const { exportPremiereXML } = await import('../../services/exportService');
    let capturedBlob: Blob | null = null;
    createObjectURLSpy.mockImplementation((blob: Blob) => {
      capturedBlob = blob;
      return 'blob:mock-xml';
    });

    exportPremiereXML(mockSequence, mockAssets);

    expect(capturedBlob).not.toBeNull();
    const text = await (capturedBlob as unknown as Blob).text();
    expect(text).toContain('hook-clip');
    expect(text).toContain('product-shot');
    expect(text).toContain('xmeml');
  });

  it('validateAlignmentBoundaries returns empty array when all clips are within bounds', async () => {
    const { validateAlignmentBoundaries } = await import('../../services/exportService');
    const alignmentResult: ForceAlignmentResult = {
      audioAssetId: 'vo1',
      scriptHash: 'abc',
      alignedWords: [],
      alignedAt: Date.now(),
      isLocked: true,
      segments: [
        { label: 'Hook', startTime: 0, endTime: 5, words: [], assetCategory: 'hook' },
        { label: 'Product', startTime: 5, endTime: 15, words: [], assetCategory: 'product' },
      ],
    };
    const violations = validateAlignmentBoundaries(mockSequence, alignmentResult);
    expect(violations).toHaveLength(0);
  });

  it('validateAlignmentBoundaries flags clips that exceed segment boundaries', async () => {
    const { validateAlignmentBoundaries } = await import('../../services/exportService');
    const alignmentResult: ForceAlignmentResult = {
      audioAssetId: 'vo1',
      scriptHash: 'abc',
      alignedWords: [],
      alignedAt: Date.now(),
      isLocked: true,
      segments: [
        { label: 'Hook', startTime: 0, endTime: 3, words: [], assetCategory: 'hook' }, // clip_1 ends at 5s — violation
      ],
    };
    const violations = validateAlignmentBoundaries(mockSequence, alignmentResult);
    expect(violations.length).toBeGreaterThan(0);
    expect(violations[0]).toMatch(/ends at/);
  });

  it('exportWebM downloads a JSON manifest', async () => {
    const { exportWebM } = await import('../../services/exportService');
    const alertSpy = vi.spyOn(global, 'alert').mockImplementation(() => {});
    let capturedBlob: Blob | null = null;
    createObjectURLSpy.mockImplementation((blob: Blob) => {
      capturedBlob = blob;
      return 'blob:mock-json';
    });

    exportWebM(mockSequence, mockAssets);

    expect(capturedBlob).not.toBeNull();
    const text = await (capturedBlob as unknown as Blob).text();
    const parsed = JSON.parse(text);
    expect(parsed.version).toBe('3.1');
    expect(parsed.clips).toHaveLength(2);
    expect(parsed.totalDuration).toBe(15);
    alertSpy.mockRestore();
  });
});
