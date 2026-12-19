/**
 * Slack Utilities
 *
 * Common functions for interacting with Slack
 */

import { Buffer } from 'node:buffer';
import * as crypto from 'node:crypto';

/**
 * Verifies that a request is coming from Slack
 *
 * Implements Slack's request signing process:
 * https://api.slack.com/authentication/verifying-requests-from-slack
 */
export function verifySlackSignature(
  signature: string,
  timestamp: string,
  body: string | Uint8Array,
  signingSecret: string,
): boolean {
  // Check for required parameters
  if (!signature || !/^\d+$/.test(timestamp) || !signingSecret) {
    return false;
  }

  // Check timestamp freshness (within 5 minutes)
  const requestTime = Number(timestamp);
  const currentTime = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(requestTime) || Math.abs(currentTime - requestTime) > 60 * 5) {
    return false; // Request is older than 5 minutes
  }

  if (!/^v0=[a-f0-9]{64}$/.test(signature)) {
    return false;
  }

  const hmac = crypto.createHmac('sha256', signingSecret);
  hmac.update('v0:' + timestamp + ':');
  hmac.update(body);
  return crypto.timingSafeEqual(hmac.digest(), Buffer.from(signature.slice(3), 'hex'));
}
