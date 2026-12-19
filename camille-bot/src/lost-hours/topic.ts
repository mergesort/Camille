import type Big from 'big.js';
import { hourUnit, parseHours } from './hours';
import type { Logger } from '../shared/logging/logger';

const HOURS = /Cumulatively,\s*([\d,.]+)\s*hours?\s*lost/i;

export function parseTopicForHours(topic: string, logger: Logger): Big | null {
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

export function generateUpdatedTopic(topic: string, hours: Big) {
  return topic.replace(
    HOURS,
    `Cumulatively, ${formatNumberWithCommas(hours)} ${hourUnit(hours)} lost`,
  );
}

export function formatNumberWithCommas(hours: Big) {
  const [whole = '', fraction] = hours.toFixed().split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction ? grouped + '.' + fraction : grouped;
}

export function formatSuccessResponse(oldHours: Big, newHours: Big, operator: string, amount: Big) {
  return `Lost hours updated: ${formatNumberWithCommas(oldHours)} → ${formatNumberWithCommas(newHours)} (${operator}${amount.toFixed()} ${hourUnit(amount)})`;
}
