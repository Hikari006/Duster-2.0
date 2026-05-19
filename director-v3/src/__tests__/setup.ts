import '@testing-library/jest-dom';

// Mock localStorage for jsdom environment
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => { store[key] = value; },
    removeItem: (key: string) => { delete store[key]; },
    clear: () => { store = {}; },
    get length() { return Object.keys(store).length; },
    key: (index: number) => Object.keys(store)[index] ?? null,
  };
})();

Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
  writable: true,
});

// Mock crypto.subtle for hashScript
Object.defineProperty(globalThis, 'crypto', {
  value: {
    subtle: {
      digest: async (_algo: string, data: ArrayBuffer) => {
        // Simple mock hash - just return first 8 bytes doubled
        const bytes = new Uint8Array(data);
        const result = new Uint8Array(32);
        for (let i = 0; i < 32; i++) {
          result[i] = bytes[i % bytes.length] ?? 0;
        }
        return result.buffer;
      },
    },
    getRandomValues: (arr: Uint8Array) => {
      for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
      return arr;
    },
  },
  writable: true,
});
