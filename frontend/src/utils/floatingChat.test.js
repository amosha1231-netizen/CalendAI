import { describe, it, expect } from 'vitest';
import { clampPosition, defaultPosition, BUTTON_SIZE } from './floatingChat.js';

describe('floatingChat position', () => {
  it('keeps the button inside the window', () => {
    expect(clampPosition({ x: -50, y: 5000 }, 1200, 800)).toEqual({ x: 8, y: 800 - BUTTON_SIZE - 8 });
    expect(clampPosition({ x: 5000, y: -3 }, 1200, 800)).toEqual({ x: 1200 - BUTTON_SIZE - 8, y: 8 });
  });
  it('defaults to the reading-end bottom corner', () => {
    expect(defaultPosition(1200, 800, true).x).toBe(24);
    expect(defaultPosition(1200, 800, false).x).toBe(1200 - BUTTON_SIZE - 24);
  });
});
