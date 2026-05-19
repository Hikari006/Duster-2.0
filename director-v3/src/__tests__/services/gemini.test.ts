import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGenerateContent = vi.fn();

// Mock the Google GenAI SDK — must use function keyword (not arrow) so new GoogleGenAI() works
vi.mock('@google/genai', () => ({
  // eslint-disable-next-line prefer-arrow-callback
  GoogleGenAI: vi.fn(function () {
    return { models: { generateContent: mockGenerateContent } };
  }),
}));

describe('gemini service', () => {
  beforeEach(() => {
    // Reset only the generate function; never touch GoogleGenAI mock (it's set up once by vi.mock factory)
    mockGenerateContent.mockReset();
    localStorage.setItem('gemini_api_key', 'test-key');
  });

  it('analyzeVideoFrames returns fallback when no frames', async () => {
    const { analyzeVideoFrames } = await import('../../services/gemini');
    const result = await analyzeVideoFrames([], 'test-asset');
    expect(result).toHaveProperty('analysis');
    expect(result).toHaveProperty('isTalkingHead');
    expect(typeof result.analysis).toBe('string');
  });

  it('analyzeVideoFrames returns valid shape when API key missing', async () => {
    localStorage.removeItem('gemini_api_key');
    vi.stubEnv('VITE_GEMINI_API_KEY', '');
    const { analyzeVideoFrames } = await import('../../services/gemini');
    const result = await analyzeVideoFrames(['frame1'], 'test');
    expect(typeof result.analysis).toBe('string');
    expect(typeof result.isTalkingHead).toBe('boolean');
    vi.unstubAllEnvs();
  });

  it('analyzeVideoFrames parses Gemini JSON response', async () => {
    mockGenerateContent.mockResolvedValue({
      text: '{"analysis": "A product video showing a laptop", "isTalkingHead": false}',
    });
    const { analyzeVideoFrames } = await import('../../services/gemini');
    const result = await analyzeVideoFrames(['data:image/jpeg;base64,abc'], 'product-clip');
    expect(result.analysis).toContain('product video');
    expect(result.isTalkingHead).toBe(false);
  });

  it('analyzeVideoFrames detects talking head', async () => {
    mockGenerateContent.mockResolvedValue({
      text: '{"analysis": "Person speaking to camera", "isTalkingHead": true}',
    });
    const { analyzeVideoFrames } = await import('../../services/gemini');
    const result = await analyzeVideoFrames(['data:image/jpeg;base64,abc'], 'hook-clip');
    expect(result.isTalkingHead).toBe(true);
  });

  it('generateEDL returns fallback sequence when no API key', async () => {
    localStorage.removeItem('gemini_api_key');
    vi.stubEnv('VITE_GEMINI_API_KEY', '');
    const { generateEDL } = await import('../../services/gemini');
    const assets = [
      { id: 'a1', name: 'hook', url: '', file: new File([], 'hook.mp4'), category: 'hook' as const, duration: 5 },
      { id: 'a2', name: 'product', url: '', file: new File([], 'product.mp4'), category: 'product' as const, duration: 10 },
    ];
    const result = await generateEDL(assets, '', '', undefined);
    expect(result.clips).toBeDefined();
    expect(Array.isArray(result.clips)).toBe(true);
    expect(result.totalDuration).toBeGreaterThanOrEqual(0);
    vi.unstubAllEnvs();
  });

  it('generateEDL fallback orders clips by category priority', async () => {
    localStorage.removeItem('gemini_api_key');
    vi.stubEnv('VITE_GEMINI_API_KEY', '');
    const { generateEDL } = await import('../../services/gemini');
    const assets = [
      { id: 'a_cta',     name: 'cta',     url: '', file: new File([], 'cta.mp4'),     category: 'cta'     as const, duration: 3 },
      { id: 'a_hook',    name: 'hook',    url: '', file: new File([], 'hook.mp4'),    category: 'hook'    as const, duration: 4 },
      { id: 'a_product', name: 'product', url: '', file: new File([], 'product.mp4'), category: 'product' as const, duration: 5 },
    ];
    const result = await generateEDL(assets, '', '', undefined);
    const ids = result.clips.map((c) => c.assetId);
    expect(ids.indexOf('a_hook')).toBeLessThan(ids.indexOf('a_product'));
    expect(ids.indexOf('a_product')).toBeLessThan(ids.indexOf('a_cta'));
    vi.unstubAllEnvs();
  });

  it('generateEDL uses Gemini response when API key present', async () => {
    const assets = [
      { id: 'a1', name: 'hook', url: '', file: new File([], 'hook.mp4'), category: 'hook' as const, duration: 5 },
    ];
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        clips: [{ id: 'c1', assetId: 'a1', startTime: 0, endTime: 5, playbackRate: 1, order: 0, muteAudio: false }],
        totalDuration: 5,
        voiceoverAssetId: null,
      }),
    });
    const { generateEDL } = await import('../../services/gemini');
    const result = await generateEDL(assets, 'Hook: test', '', undefined);
    expect(result.clips.length).toBeGreaterThan(0);
  });

  it('transcribeAudio returns a placeholder string', async () => {
    const { transcribeAudio } = await import('../../services/gemini');
    const result = await transcribeAudio(new File([], 'voice.mp3'));
    expect(typeof result).toBe('string');
    expect(result.length).toBeGreaterThan(0);
  });
});
