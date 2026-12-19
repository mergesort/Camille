// Remove fences first so a stray backtick cannot consume the start of a block.
export function stripSlackCode(text: string, replacement = ' '): string {
  return text.replace(/```[\s\S]*?```/g, replacement).replace(/`[^`]*`/g, replacement);
}

// The first capture is always the Slack ID. Labels are optional display text.
export const USER_MENTION = /<@([A-Z0-9]+)(?:\|[^<>]+)?>/g;
export const CHANNEL_MENTION = /<#([A-Z0-9]+)(?:\|[^<>]*)?>/g;

export function matchesBotMention(id: string | undefined, botId: string | undefined) {
  return !!id && (!botId || id === botId);
}
