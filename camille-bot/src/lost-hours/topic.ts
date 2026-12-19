import type { Logger } from '../shared/logging/logger';

const HOURS = /Cumulatively,\s*((?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?)\s*hours?\s*lost/i;

export function parseTopicForHours(topic: string, logger: Logger): number | null {
  const value = HOURS.exec(topic)?.[1];
  if (!value) {
    logger.warn('Could not match hours pattern in topic');
    return null;
  }
  const hours = Number.parseFloat(value.replace(/,/g, ''));
  if (!Number.isFinite(hours)) {
    logger.warn('Invalid hours value in topic');
    return null;
  }
  return hours;
}

export function generateUpdatedTopic(topic: string, hours: number) {
  const unit = hours === 1 ? 'hour' : 'hours';
  return topic.replace(HOURS, `Cumulatively, ${formatNumberWithCommas(hours)} ${unit} lost`);
}

/**
 * Format a number with commas for thousands separator
 */
export function formatNumberWithCommas(num: number): string {
  // Handle decimals by splitting on the decimal point
  const parts = num.toString().split('.');
  const integerPart = parts[0] ?? '';
  const decimalPart = parts.length > 1 ? `.${parts[1]}` : '';

  // Add commas to integer part
  const withCommas = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

  return withCommas + decimalPart;
}

/**
 * Format a success response message
 */
export function formatSuccessResponse(oldHours: number, newHours: number, change: number): string {
  const formattedOld = formatNumberWithCommas(oldHours);
  const formattedNew = formatNumberWithCommas(newHours);
  const absChange = Math.abs(change);
  const sign = change >= 0 ? '+' : '-';

  return `Lost hours updated: ${formattedOld} → ${formattedNew} (${sign}${absChange} hours)`;
}
