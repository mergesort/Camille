/**
 * Configuration
 *
 * Centralizes access to environment variables and config settings
 */

export interface Features {
  help: boolean;
  greetings: boolean;
  inclusiveLanguage: boolean;
  cleanLinks: boolean;
  karma: boolean;
  lostHours: boolean;
  linkTracking: boolean;
  blueskyUnfurls: boolean;
}

export interface Config {
  features: Features;
  apiHost: string;
  lostHoursChannelId?: string | undefined;
  slackApiToken?: string | undefined;
  slackBotId?: string | undefined;
  slackCommunityId: string;
  slackSigningSecret?: string | undefined;
}

export type Env = Cloudflare.Env;

export function getConfig(env: Env): Config {
  return {
    features: env.FEATURES,
    apiHost: env.API_HOST,
    lostHoursChannelId: env.LOST_HOURS_CHANNEL_ID,
    slackApiToken: env.SLACK_API_TOKEN,
    slackBotId: env.SLACK_BOT_ID,
    slackCommunityId: env.SLACK_COMMUNITY_ID,
    slackSigningSecret: env.SLACK_SIGNING_SECRET,
  };
}
