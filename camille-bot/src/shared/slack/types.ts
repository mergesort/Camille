import type { Logger } from '../logging/logger';
import type { Config } from '../config/config';
import type { KVStore } from '../storage/kv-store';

export interface SlackEventHandlerOptions {
  logger: Logger;
  config: Config;
  storage: KVStore;
}

export interface SlackMessage {
  text: string;
  ts: string;
  channel: string;
  user: string;
  thread_ts?: string;
}
