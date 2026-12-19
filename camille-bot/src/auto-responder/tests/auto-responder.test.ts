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

  describe('processMessageForAutoResponse', () => {
    test('should detect "hey guys" phrase', async () => {
      const result = await processMessageForAutoResponse(
        'hey guys, how is everyone doing?',
        'USER1',
        mockLogger,
        allFeatures,
      );

      expect(result.shouldRespond).toBe(true);
      expect(result.response).toContain('promote inclusivity');
      expect(result.response).toContain('alternative to guys');
      expect(mockLogger.info).toHaveBeenCalled();
    });

    test('should detect "you guys" phrase', async () => {
      const result = await processMessageForAutoResponse(
        'what do you guys think about this feature?',
        'USER1',
        mockLogger,
        allFeatures,
      );

      expect(result.shouldRespond).toBe(true);
      expect(result.response).toContain('promote inclusivity');
    });

    test('should detect "thanks guys" phrase', async () => {
      const result = await processMessageForAutoResponse(
        'thanks guys for your help!',
        'USER1',
        mockLogger,
        allFeatures,
      );

      expect(result.shouldRespond).toBe(true);
      expect(result.response).toContain('promote inclusivity');
    });

    test('should detect "hi guys" phrase', async () => {
      const result = await processMessageForAutoResponse(
        'hi guys, welcome to the channel',
        'USER1',
        mockLogger,
        allFeatures,
      );

      expect(result.shouldRespond).toBe(true);
      expect(result.response).toContain('promote inclusivity');
    });

    test('should include links in response', async () => {
      const result = await processMessageForAutoResponse(
        'hey guys, what do you think about this?',
        'USER1',
        mockLogger,
        allFeatures,
      );

      expect(result.shouldRespond).toBe(true);
      expect(result.response).toContain('https://iosfolks.com/hey-guys');
      expect(result.response).toContain('https://iosfolks.com/camille');
    });

    test('should ignore messages without trigger phrases', async () => {
      const result = await processMessageForAutoResponse(
        'hello everyone, how are you all?',
        'USER1',
        mockLogger,
        allFeatures,
      );

      expect(result.shouldRespond).toBe(false);
      expect(result.response).toBeNull();
    });
  });
});
