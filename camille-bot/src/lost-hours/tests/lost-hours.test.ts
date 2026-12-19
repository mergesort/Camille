import { beforeEach, describe, expect, test, vi } from 'vitest';
import { allFeatures } from '../../shared/config/tests/test-features';
/**
 * Lost Hours Tests
 */

import { processLostHoursMessage } from '../lost-hours';
import type { Logger } from '../../shared/logging/logger';
import type { Config } from '../../shared/config/config';
import * as messaging from '../../shared/slack/messaging';

// Mock the messaging module but keep the real MissingScopeError
vi.mock(import('../../shared/slack/messaging'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getSlackChannelInfo: vi.fn(),
    updateSlackChannelTopic: vi.fn(),
    updateSlackChannelDescription: vi.fn(),
    sendSlackMessage: vi.fn(),
  };
});

// Type the mocks properly
const mockedGetSlackChannelInfo = vi.mocked(messaging.getSlackChannelInfo);
const mockedUpdateSlackChannelTopic = vi.mocked(messaging.updateSlackChannelTopic);
const mockedUpdateSlackChannelDescription = vi.mocked(messaging.updateSlackChannelDescription);
const mockedSendSlackMessage = vi.mocked(messaging.sendSlackMessage);

// Constants for test channels
const LOST_HOURS_CHANNEL_ID = 'C12345678';
const OTHER_CHANNEL_ID = 'COTHER123';

describe('Lost Hours Processing', () => {
  let mockLogger: Logger;
  let mockConfig: Config;

  beforeEach(() => {
    // Reset mocks
    vi.resetAllMocks();

    // Setup mock logger
    mockLogger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    // Setup mock config
    mockConfig = {
      apiHost: 'https://api.example.com',
      lostHoursChannelId: LOST_HOURS_CHANNEL_ID,
      slackApiToken: 'xoxb-test-token',
      slackBotId: 'B12345',
      features: allFeatures,
      slackCommunityId: 'T12345',
      slackSigningSecret: 'test-secret',
    };
  });

  test('an overlapping update cannot read the same topic and a failed write releases the channel', async () => {
    const update = () =>
      processLostHoursMessage(
        '<#C12345678> +1',
        'U123',
        LOST_HOURS_CHANNEL_ID,
        mockLogger,
        mockConfig,
      );
    mockedGetSlackChannelInfo.mockResolvedValue({ topic: 'Cumulatively, 2 hours lost' });
    let secondReply: string | null | undefined;
    mockedUpdateSlackChannelTopic.mockImplementationOnce(async () => {
      secondReply = (await update()).response;
      throw new Error('timeout');
    });
    expect((await update()).status).toBe('uncertain');
    expect(secondReply).toContain('already updating');
    expect(mockedGetSlackChannelInfo).toHaveBeenCalledTimes(1);
    expect((await update()).status).toBe('success');
  });

  test('the next command can read every saved decimal total', async () => {
    let topic = 'Log. Cumulatively, 0 hours lost since 2017.';
    mockedGetSlackChannelInfo.mockImplementation(async () => ({ topic }));
    mockedUpdateSlackChannelTopic.mockImplementation(async (update) => {
      topic = update.topic;
    });
    mockedUpdateSlackChannelDescription.mockResolvedValue(undefined);
    for (const [input, expected] of [
      ['+= 0.1', '0.1 hours'],
      ['+= 0.2', '0.3 hours'],
      ['-= 0.3', '0 hours'],
      ['+1', '1 hour'],
      ['-0.9999999', '0.0000001 hours'],
      ['-= 0.0000001', '0 hours'],
      ['+= 1,000 debugging', '1,000 hours'],
      ['-1', '999 hours'],
    ]) {
      const result = await processLostHoursMessage(
        '<#C12345678> ' + input,
        'U12345',
        LOST_HOURS_CHANNEL_ID,
        mockLogger,
        mockConfig,
      );
      expect(result.status, input).toBe('success');
      if (input === '+1') expect(result.response).toBe('Lost hours updated: 0 → 1 (+1 hour)');
      expect(topic, input).toBe('Log. Cumulatively, ' + expected + ' lost since 2017.');
      expect(mockedUpdateSlackChannelDescription).toHaveBeenLastCalledWith(
        expect.objectContaining({ purpose: topic }),
      );
    }
  });

  test.each(['1.2.3', '1,2', '1,,000', '1e3', '1,001', '1000.00000000000001'])(
    'rejects %s without reading or writing Slack',
    async (value) => {
      const result = await processLostHoursMessage(
        '<#C12345678> += ' + value + ' debugging',
        'U12345',
        OTHER_CHANNEL_ID,
        mockLogger,
        mockConfig,
      );
      expect(result.status).toBe('error');
      expect(mockedGetSlackChannelInfo).not.toHaveBeenCalled();
      expect(mockedUpdateSlackChannelTopic).not.toHaveBeenCalled();
      expect(mockedUpdateSlackChannelDescription).not.toHaveBeenCalled();
      expect(mockedSendSlackMessage).not.toHaveBeenCalled();
    },
  );

  test('rejects a subtraction larger than the saved decimal total without writing', async () => {
    mockedGetSlackChannelInfo.mockResolvedValue({ topic: 'Cumulatively, 0.3 hours lost' });
    const result = await processLostHoursMessage(
      '<#C12345678> -= 0.30000000000000001',
      'U12345',
      OTHER_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );
    expect(result.status).toBe('error');
    expect(result.response).toContain('Current total is only 0.3 hours');
    expect(mockedUpdateSlackChannelTopic).not.toHaveBeenCalled();
    expect(mockedUpdateSlackChannelDescription).not.toHaveBeenCalled();
    expect(mockedSendSlackMessage).not.toHaveBeenCalled();
  });

  test('keeps the surrounding topic intact when a subtraction leaves one hour', async () => {
    mockedGetSlackChannelInfo.mockResolvedValue({
      topic: 'Team log. Cumulatively, 1,001 hours lost since 2017.',
    });
    mockedUpdateSlackChannelTopic.mockResolvedValue(undefined);
    mockedUpdateSlackChannelDescription.mockResolvedValue(undefined);
    const result = await processLostHoursMessage(
      '<#C12345678> -= 1000',
      'U12345',
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );
    expect(result.newHours).toBe(1);
    expect(mockedUpdateSlackChannelTopic).toHaveBeenCalledWith(
      expect.objectContaining({ topic: 'Team log. Cumulatively, 1 hour lost since 2017.' }),
    );
    expect(mockedUpdateSlackChannelDescription).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: 'Team log. Cumulatively, 1 hour lost since 2017.' }),
    );
  });

  test('should detect <#CHANNELID|lost-hours> += 5 pattern', async () => {
    const message = 'Just spent 5 hours debugging this issue <#C12345678|lost-hours> += 5';
    const userId = 'U12345';

    // Mock channel info response
    mockedGetSlackChannelInfo.mockResolvedValue({
      topic:
        'Bugs you lost hours on, and how you solved them. Cumulatively, 1286 hours lost since June 29, 2017',
    });

    // Mock topic and description updates
    mockedUpdateSlackChannelTopic.mockResolvedValue(undefined);
    mockedUpdateSlackChannelDescription.mockResolvedValue(undefined);

    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('success');
    expect(result.oldHours).toBe(1286);
    expect(result.newHours).toBe(1291);
    expect(result.increment).toBe(5);
    expect(result.response).toContain('1,286 → 1,291');
  });

  test('should handle decimal increments', async () => {
    const message = '<#C12345678|lost-hours> += 2.5';
    const userId = 'U12345';

    mockedGetSlackChannelInfo.mockResolvedValue({
      topic:
        'Bugs you lost hours on, and how you solved them. Cumulatively, 100 hours lost since June 29, 2017',
    });
    mockedUpdateSlackChannelTopic.mockResolvedValue(undefined);
    mockedUpdateSlackChannelDescription.mockResolvedValue(undefined);

    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('success');
    expect(result.increment).toBe(2.5);
    expect(result.newHours).toBe(102.5);
  });

  test('should handle spaces around operator', async () => {
    const message = '<#C12345678|lost-hours>   +=   10';
    const userId = 'U12345';

    mockedGetSlackChannelInfo.mockResolvedValue({
      topic:
        'Bugs you lost hours on, and how you solved them. Cumulatively, 1286 hours lost since June 29, 2017',
    });
    mockedUpdateSlackChannelTopic.mockResolvedValue(undefined);
    mockedUpdateSlackChannelDescription.mockResolvedValue(undefined);

    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('success');
    expect(result.increment).toBe(10);
  });

  test('should handle channel mention without name (<#CHANNELID> format)', async () => {
    const message = '<#C12345678> += 7';
    const userId = 'U12345';

    mockedGetSlackChannelInfo.mockResolvedValue({
      topic:
        'Bugs you lost hours on, and how you solved them. Cumulatively, 1000 hours lost since June 29, 2017',
    });
    mockedUpdateSlackChannelTopic.mockResolvedValue(undefined);
    mockedUpdateSlackChannelDescription.mockResolvedValue(undefined);

    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('success');
    expect(result.increment).toBe(7);
    expect(result.newHours).toBe(1007);
  });

  test('should reject zero increments', async () => {
    const message = '<#C12345678|lost-hours> += 0';
    const userId = 'U12345';

    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('error');
    expect(result.response).toContain('Invalid value');
  });

  test('should reject malformed negative syntax += -5 with helpful feedback', async () => {
    const message = '<#C12345678|lost-hours> += -5';
    const userId = 'U12345';

    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('error');
    expect(result.response).toContain('Invalid syntax');
    expect(result.response).toContain('-=');
  });

  test('should reject malformed negative syntax -= -5 with helpful feedback', async () => {
    const message = '<#C12345678|lost-hours> -= -5';
    const userId = 'U12345';

    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('error');
    expect(result.response).toContain('Invalid syntax');
  });

  test('should reject unreasonably large increments', async () => {
    const message = '<#C12345678|lost-hours> += 9999';
    const userId = 'U12345';

    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('error');
    expect(result.response).toContain('Invalid value');
  });

  test('should handle missing API token gracefully', async () => {
    const message = '<#C12345678|lost-hours> += 5';
    const userId = 'U12345';
    const configWithoutToken = { ...mockConfig, slackApiToken: undefined };

    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      configWithoutToken,
    );

    expect(result.status).toBe('error');
    expect(result.response).toContain('missing API token');
  });

  test('should silently skip when channel ID not configured', async () => {
    const message = '<#C12345678|lost-hours> += 5';
    const userId = 'U12345';
    const configWithoutChannelId = { ...mockConfig, lostHoursChannelId: undefined };

    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      configWithoutChannelId,
    );

    expect(result.status).toBe('no_match');
    expect(result.response).toBe(null);
  });

  test.each([
    'This is not the expected format',
    'Cumulatively, 1,2 hours lost',
    'Cumulatively, 1,,000 hours lost',
  ])('leaves an unreadable topic untouched (%s)', async (topic) => {
    const message = '<#C12345678|lost-hours> += 5';
    const userId = 'U12345';

    mockedGetSlackChannelInfo.mockResolvedValue({ topic });

    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('error');
    expect(result.response).toContain('could not parse');
    expect(mockedUpdateSlackChannelTopic).not.toHaveBeenCalled();
    expect(mockedUpdateSlackChannelDescription).not.toHaveBeenCalled();
  });

  test('should not process messages without lost-hours pattern', async () => {
    const message = 'Just a regular message';
    const userId = 'U12345';

    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('no_match');
    expect(result.response).toBe(null);
  });

  test('should handle API errors gracefully', async () => {
    const message = '<#C12345678|lost-hours> += 5';
    const userId = 'U12345';

    mockedGetSlackChannelInfo.mockRejectedValue(new Error('Slack API error'));

    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('error');
    expect(result.response).toContain('error updating');
  });

  test('should format large numbers with commas', async () => {
    const message = '<#C12345678|lost-hours> += 100';
    const userId = 'U12345';

    mockedGetSlackChannelInfo.mockResolvedValue({
      topic:
        'Bugs you lost hours on, and how you solved them. Cumulatively, 9,900 hours lost since June 29, 2017',
    });
    mockedUpdateSlackChannelTopic.mockResolvedValue(undefined);
    mockedUpdateSlackChannelDescription.mockResolvedValue(undefined);

    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('success');
    expect(result.response).toContain('9,900 → 10,000');

    // Verify the topic was updated with proper formatting
    expect(mockedUpdateSlackChannelTopic).toHaveBeenCalledWith(
      expect.objectContaining({
        topic: expect.stringContaining('10,000 hours'),
      }),
    );
  });

  test('should handle missing channels:write.topic scope error', async () => {
    const message = '<#C12345678|lost-hours> += 5';
    const userId = 'U12345';

    mockedGetSlackChannelInfo.mockResolvedValue({
      topic:
        'Bugs you lost hours on, and how you solved them. Cumulatively, 1286 hours lost since June 29, 2017',
    });

    // Mock updateSlackChannelTopic to throw MissingScopeError
    mockedUpdateSlackChannelTopic.mockRejectedValue(
      new messaging.MissingScopeError('channels:write.topic', 'updating channel topic'),
    );

    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('error');
    expect(result.response).toContain('channels:write.topic');
    expect(result.response).toContain('OAuth scope');
  });

  test.each(['topic', 'purpose'] as const)(
    'reports an interrupted %s write without recommending a second increment',
    async (stage) => {
      mockedGetSlackChannelInfo.mockResolvedValueOnce({ topic: 'Cumulatively, 20 hours lost' });
      if (stage === 'topic')
        mockedUpdateSlackChannelTopic.mockRejectedValueOnce(new Error('timeout'));
      else {
        mockedUpdateSlackChannelTopic.mockResolvedValueOnce(undefined);
        mockedUpdateSlackChannelDescription.mockRejectedValueOnce(new Error('timeout'));
      }
      const result = await processLostHoursMessage(
        '<#C12345678|lost-hours> += 5',
        'U12345',
        OTHER_CHANNEL_ID,
        mockLogger,
        mockConfig,
      );
      expect(mockedUpdateSlackChannelTopic).toHaveBeenCalledTimes(1);
      expect(mockedSendSlackMessage).not.toHaveBeenCalled();
      if (stage === 'topic') {
        expect(result.status).toBe('uncertain');
        expect(result.response).toContain('Check the channel topic');
        expect(mockedUpdateSlackChannelDescription).not.toHaveBeenCalled();
      } else {
        expect(result).toMatchObject({ status: 'partial', oldHours: 20, newHours: 25 });
        expect(result.response).toContain('Don’t repeat');
      }
    },
  );

  test('should update both channel topic and description', async () => {
    const message = '<#C12345678|lost-hours> += 5';
    const userId = 'U12345';

    mockedGetSlackChannelInfo.mockResolvedValue({
      topic:
        'Bugs you lost hours on, and how you solved them. Cumulatively, 1286 hours lost since June 29, 2017',
    });
    mockedUpdateSlackChannelTopic.mockResolvedValue(undefined);
    mockedUpdateSlackChannelDescription.mockResolvedValue(undefined);

    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('success');
    expect(mockedUpdateSlackChannelTopic).toHaveBeenCalledTimes(1);
    expect(mockedUpdateSlackChannelDescription).toHaveBeenCalledTimes(1);

    // Verify both are called with the same content
    const topicCall = mockedUpdateSlackChannelTopic.mock.calls[0]?.[0];
    const descriptionCall = mockedUpdateSlackChannelDescription.mock.calls[0]?.[0];
    expect(topicCall?.topic).toEqual(expect.any(String));
    expect(topicCall?.topic).toBe(descriptionCall?.purpose);
  });

  test('keeps a grouped amount out of the cross-post context', async () => {
    mockedGetSlackChannelInfo.mockResolvedValue({ topic: 'Cumulatively, 0 hours lost' });
    mockedUpdateSlackChannelTopic.mockResolvedValue(undefined);
    mockedUpdateSlackChannelDescription.mockResolvedValue(undefined);
    mockedSendSlackMessage.mockResolvedValue(undefined);
    const result = await processLostHoursMessage(
      '<#C12345678> += 1,000 debugging',
      'U12345',
      OTHER_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );
    expect(result.newHours).toBe(1000);
    expect(mockedSendSlackMessage).toHaveBeenCalledWith(
      expect.objectContaining({ text: '<@U12345> lost 1000 hours: debugging' }),
    );
  });

  test('should cross-post context message to #lost-hours when posting from another channel', async () => {
    const message =
      '<#C12345678|lost-hours> += 3 debugging a weird race condition in the auth flow';
    const userId = 'U12345';

    mockedGetSlackChannelInfo.mockResolvedValue({
      topic:
        'Bugs you lost hours on, and how you solved them. Cumulatively, 100 hours lost since June 29, 2017',
    });
    mockedUpdateSlackChannelTopic.mockResolvedValue(undefined);
    mockedUpdateSlackChannelDescription.mockResolvedValue(undefined);
    mockedSendSlackMessage.mockResolvedValue(undefined);

    // Post from a DIFFERENT channel
    const result = await processLostHoursMessage(
      message,
      userId,
      OTHER_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('success');
    // Should have cross-posted to #lost-hours
    expect(mockedSendSlackMessage).toHaveBeenCalledTimes(1);
    expect(mockedSendSlackMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: LOST_HOURS_CHANNEL_ID,
        text: expect.stringContaining('debugging a weird race condition in the auth flow'),
      }),
    );
    // Verify message format
    const sentMessage = mockedSendSlackMessage.mock.calls[0]?.[0].text;
    expect(sentMessage).toContain(`<@${userId}>`);
    expect(sentMessage).toContain('lost');
    expect(sentMessage).toContain('3');
  });

  test('confirms the saved hours when the context cross-post fails', async () => {
    mockedGetSlackChannelInfo.mockResolvedValueOnce({
      topic:
        'Bugs you lost hours on, and how you solved them. Cumulatively, 100 hours lost since June 29, 2017',
    });
    mockedUpdateSlackChannelTopic.mockResolvedValueOnce(undefined);
    mockedUpdateSlackChannelDescription.mockResolvedValueOnce(undefined);
    const error = new Error('not_in_channel');
    mockedSendSlackMessage.mockRejectedValueOnce(error);

    const result = await processLostHoursMessage(
      '<#C12345678|lost-hours> += 5',
      'U12345',
      OTHER_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(mockedUpdateSlackChannelTopic).toHaveBeenCalledTimes(1);
    expect(mockedUpdateSlackChannelDescription).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('success');
    expect(result.response).toContain('100 → 105');
    expect(mockLogger.error).toHaveBeenCalledWith(expect.any(String), error);
  });

  test('should NOT cross-post when posting from #lost-hours channel itself', async () => {
    const message = '<#C12345678|lost-hours> += 5 debugging something';
    const userId = 'U12345';

    mockedGetSlackChannelInfo.mockResolvedValue({
      topic:
        'Bugs you lost hours on, and how you solved them. Cumulatively, 100 hours lost since June 29, 2017',
    });
    mockedUpdateSlackChannelTopic.mockResolvedValue(undefined);
    mockedUpdateSlackChannelDescription.mockResolvedValue(undefined);

    // Post from the SAME channel (#lost-hours)
    const result = await processLostHoursMessage(
      message,
      userId,
      LOST_HOURS_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('success');
    // Should NOT have sent any cross-post message
    expect(mockedSendSlackMessage).not.toHaveBeenCalled();
  });

  test('should use "recovered" wording when subtracting hours from another channel', async () => {
    const message = '<#C12345678|lost-hours> -= 2 found a simpler solution';
    const userId = 'U12345';

    mockedGetSlackChannelInfo.mockResolvedValue({
      topic:
        'Bugs you lost hours on, and how you solved them. Cumulatively, 100 hours lost since June 29, 2017',
    });
    mockedUpdateSlackChannelTopic.mockResolvedValue(undefined);
    mockedUpdateSlackChannelDescription.mockResolvedValue(undefined);
    mockedSendSlackMessage.mockResolvedValue(undefined);

    const result = await processLostHoursMessage(
      message,
      userId,
      OTHER_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('success');
    expect(mockedSendSlackMessage).toHaveBeenCalledTimes(1);
    const sentMessage = mockedSendSlackMessage.mock.calls[0]?.[0].text;
    expect(sentMessage).toContain('recovered');
    expect(sentMessage).toContain('2 hours');
    expect(sentMessage).toContain('found a simpler solution');
  });

  test('should include context from before the pattern if no text after', async () => {
    const message = 'Spent way too long on this bug <#C12345678|lost-hours> += 4';
    const userId = 'U12345';

    mockedGetSlackChannelInfo.mockResolvedValue({
      topic:
        'Bugs you lost hours on, and how you solved them. Cumulatively, 100 hours lost since June 29, 2017',
    });
    mockedUpdateSlackChannelTopic.mockResolvedValue(undefined);
    mockedUpdateSlackChannelDescription.mockResolvedValue(undefined);
    mockedSendSlackMessage.mockResolvedValue(undefined);

    const result = await processLostHoursMessage(
      message,
      userId,
      OTHER_CHANNEL_ID,
      mockLogger,
      mockConfig,
    );

    expect(result.status).toBe('success');
    expect(mockedSendSlackMessage).toHaveBeenCalledTimes(1);
    const sentMessage = mockedSendSlackMessage.mock.calls[0]?.[0].text;
    expect(sentMessage).toContain('Spent way too long on this bug');
  });
});
