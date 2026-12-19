// Remove fences first so a stray backtick cannot consume the start of a block.
export function stripSlackCode(text: string): string {
  return text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ');
}

// ============================
// URL PATTERNS
// ============================

/**
 * Capture the full target of a Slack link (group 1) or a plain URL (group 2).
 * Consume the label so a URL in the display text cannot trigger a second match.
 */
export const MESSAGE_LINK_REGEX =
  /<([^<>|\s]+)(?:\|[^<>]*)?>|(?:^|[\s(["'“‘])((?:https?:\/\/)?[\w.-]+\.[a-z]+[/?][^\s<>|`"]*)/gi;

// Capture the complete operand. Karma decides whether it is a valid decimal.
export const KARMA_OPERATION = /<@([A-Z0-9]+)(?:\|[^>]+)?>\s*(\+{2,}|-{2,}|[+-]=\s*\d[^\s<>]*)/g;

/**
 * Create a karma query regex
 * Matches @botname karma @username format
 * @param botId The bot's Slack ID
 */
export function createKarmaQueryRegex(botId: string | undefined): RegExp {
  const pattern = botId
    ? `<@${botId}(?:\\|[^>]+)?>\\s+karma\\s+<@([A-Z0-9]+)(?:\\|[^>]+)?>`
    : `<@[A-Z0-9]+(?:\\|[^>]+)?>\\s+karma\\s+<@([A-Z0-9]+)(?:\\|[^>]+)?>`;

  return new RegExp(pattern, 'i');
}

/**
 * Create a leaderboard request regex
 * Matches @botname leaderboard format
 * @param botId The bot's Slack ID
 */
export function createLeaderboardRegex(botId: string | undefined): RegExp {
  const pattern = botId
    ? `<@${botId}(?:\\|[^>]+)?>\\s+leaderboard`
    : `<@[A-Z0-9]+(?:\\|[^>]+)?>\\s+leaderboard`;

  return new RegExp(pattern, 'i');
}

// ============================
// LOST HOURS PATTERNS
// ============================

/**
 * Create a lost hours modifier regex for a specific channel ID
 * Matches Slack channel mentions like <#C12345678|lost-hours> or <#C12345678>
 * followed by +N/-N or +=N/-=N (e.g., #lost-hours +2, #lost-hours -= 1.5)
 * @param channelId The channel ID to match
 * @returns A RegExp that matches lost hours modifier commands for that channel
 *          Capture group 1: operator (+ or -)
 *          Capture group 2: the number value
 */
export function createLostHoursIncrementRegex(channelId: string): RegExp {
  // Capture the entire amount token so malformed numbers cannot become smaller writes.
  return new RegExp(`<#${channelId}(?:\\|[^>]*)?>\\s*([+-])=?\\s*(\\d\\S*)`, 'i');
}

/**
 * Create a regex to detect malformed lost hours syntax like += -5 or -= -5
 * This catches user errors where they try to use a negative number after the operator
 * @param channelId The channel ID to match
 * @returns A RegExp that matches malformed lost hours commands
 */
export function createLostHoursMalformedNegativeRegex(channelId: string): RegExp {
  // Match: <#CHANNELID|name> or <#CHANNELID> followed by += or -= and then a negative number
  // This is a user error - they should use -= 5 instead of += -5
  const pattern = `<#${channelId}(?:\\|[^>]*)?>\\s*[+-]=\\s*-\\s*\\d+(?:\\.\\d+)?`;
  return new RegExp(pattern, 'gi');
}
