/**
 * Capture the full target of a Slack link (group 1) or a plain URL (group 2).
 * Consume the label so a URL in the display text cannot trigger a second match.
 */
export const MESSAGE_LINK_REGEX =
  /<([^<>|\s]+)(?:\|[^<>]*)?>|(?:^|[\s(["'“‘])((?:https?:\/\/)?[\w.-]+\.[a-z]+[/?][^\s<>|`"]*)/gi;
