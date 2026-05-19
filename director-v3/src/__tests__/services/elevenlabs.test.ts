import { describe, it, expect } from 'vitest';
import { parseScript, resolveSegments } from '../../services/elevenlabs';
import type { AlignedWord } from '../../types';

describe('parseScript', () => {
  it('correctly parses Hook/Product/CTA labels', () => {
    const script = `Hook: Welcome to our product launch
Product: This amazing device changes everything
CTA: Order now at our website`;

    const result = parseScript(script);
    expect(result).toHaveLength(3);
    expect(result[0].label).toBe('Hook');
    expect(result[0].text).toBe('Welcome to our product launch');
    expect(result[1].label).toBe('Product');
    expect(result[1].text).toBe('This amazing device changes everything');
    expect(result[2].label).toBe('CTA');
    expect(result[2].text).toBe('Order now at our website');
  });

  it('handles missing labels gracefully', () => {
    const script = 'Just some plain text without labels';
    const result = parseScript(script);
    expect(result).toHaveLength(0);
  });

  it('handles empty string', () => {
    const result = parseScript('');
    expect(result).toHaveLength(0);
  });

  it('handles partial labels', () => {
    const script = `Hook: Just the hook
No product label here`;
    const result = parseScript(script);
    expect(result).toHaveLength(1);
    expect(result[0].label).toBe('Hook');
  });

  it('is case-insensitive for labels', () => {
    const script = `hook: lowercase hook text
PRODUCT: uppercase product text
cta: lowercase cta`;
    const result = parseScript(script);
    expect(result).toHaveLength(3);
    expect(result[0].label).toBe('Hook');
    expect(result[1].label).toBe('Product');
    expect(result[2].label).toBe('CTA');
  });
});

describe('resolveSegments', () => {
  const mockWords: AlignedWord[] = [
    { word: 'welcome', start: 0.0, end: 0.4 },
    { word: 'to', start: 0.5, end: 0.7 },
    { word: 'our', start: 0.8, end: 1.0 },
    { word: 'product', start: 1.5, end: 2.0 },
    { word: 'launch', start: 2.1, end: 2.6 },
    { word: 'buy', start: 3.0, end: 3.3 },
    { word: 'now', start: 3.4, end: 3.7 },
  ];

  it('resolves segments to aligned word timings', () => {
    const parsedSegments = [
      { label: 'Hook' as const, text: 'welcome to our' },
      { label: 'Product' as const, text: 'product launch' },
      { label: 'CTA' as const, text: 'buy now' },
    ];

    const result = resolveSegments(parsedSegments, mockWords);
    expect(result).toHaveLength(3);
    expect(result[0].label).toBe('Hook');
    expect(result[0].startTime).toBe(0.0);
    expect(result[1].label).toBe('Product');
    expect(result[2].label).toBe('CTA');
  });

  it('returns empty array when no aligned words', () => {
    const result = resolveSegments(
      [{ label: 'Hook', text: 'hello' }],
      []
    );
    expect(result).toHaveLength(0);
  });

  it('returns empty array when no parsed segments', () => {
    const result = resolveSegments([], mockWords);
    expect(result).toHaveLength(0);
  });

  it('assigns correct asset categories', () => {
    const parsedSegments = [
      { label: 'Hook' as const, text: 'welcome' },
      { label: 'Product' as const, text: 'product' },
      { label: 'CTA' as const, text: 'buy' },
    ];
    const result = resolveSegments(parsedSegments, mockWords);
    expect(result[0].assetCategory).toBe('hook');
    expect(result[1].assetCategory).toBe('product');
    expect(result[2].assetCategory).toBe('cta');
  });
});
