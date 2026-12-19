import { hourUnit, parseHours } from './hours';
import type { Logger } from '../shared/logging/logger';

const HOURS = /Cumulatively,\s*([\d,.]+)\s*hours?\s*lost/i;

export function parseTopicForHours(topic: string, logger: Logger): string | null {
  const value = HOURS.exec(topic)?.[1];
  if (!value) {
    logger.warn('Could not match hours pattern in topic');
    return null;
  }
  const hours = parseHours(value);
  if (hours === undefined) {
    logger.warn('Invalid hours value in topic');
    return null;
  }
  return hours;
}

export function generateUpdatedTopic(topic: string, hours: string) {
  return topic.replace(
    HOURS,
    `Cumulatively, ${formatNumberWithCommas(hours)} ${hourUnit(hours)} lost`,
  );
}

export function formatNumberWithCommas(hours: string) {
  const [whole = '', fraction] = hours.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction ? grouped + '.' + fraction : grouped;
}

export function formatSuccessResponse(
  oldHours: string,
  newHours: string,
  operator: string,
  amount: string,
) {
  return `Lost hours updated: ${formatNumberWithCommas(oldHours)} → ${formatNumberWithCommas(newHours)} (${operator}${amount} ${hourUnit(amount)})`;
}
