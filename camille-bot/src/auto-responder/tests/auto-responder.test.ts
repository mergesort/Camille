import { beforeEach, describe, expect, test, vi } from 'vitest';
import { allFeatures } from '../../shared/config/tests/test-features';
/**
 * Tests for the auto-responder module
 */

import { processMessageForAutoResponse } from '../auto-responder';
import type { Logger } from '../../shared/logging/logger';

// Mock logger
const mockLogger: Logger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

describe('Auto-Responder Module', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test.each([
    'hey guys, how is everyone doing?',
    'what do you guys think about this feature?',
    'thanks guys for your help!',
    'hi guys, welcome to the channel',
    'hello guys',
    'thank you guys',
  ])('suggests inclusive language for %s', (message) => {
    const reply = processMessageForAutoResponse(message, 'USER1', mockLogger, allFeatures);
    expect(reply).toContain('promote inclusivity');
    expect(reply).toContain('alternative to guys');
    expect(reply).toContain('https://iosfolks.com/hey-guys');
    expect(reply).toContain('https://iosfolks.com/camille');
    expect(mockLogger.info).toHaveBeenCalled();
  });
  test('ignores messages without trigger phrases', () => {
    expect(
      processMessageForAutoResponse(
        'hello everyone, how are you all?',
        'USER1',
        mockLogger,
        allFeatures,
      ),
    ).toBeUndefined();
  });
});
