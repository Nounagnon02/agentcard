import type { AnyPublicClient } from '@agentcard/sdk';

const DAY = 86_400n;

/** Window around 00:00 UTC in which the daily-cap result is not conclusive (architecture 3.3). */
export const MIDNIGHT_WINDOW_SECONDS = 60;

export const NEAR_UTC_MIDNIGHT = 'NEAR_UTC_MIDNIGHT';

/** True when `ts` (unix seconds) is less than `windowSec` seconds before or after 00:00 UTC. */
export function nearUtcMidnight(ts: bigint, windowSec = MIDNIGHT_WINDOW_SECONDS): boolean {
  const r = ts % DAY;
  return r < BigInt(windowSec) || DAY - r <= BigInt(windowSec);
}

/**
 * Warnings that depend on the chain clock (timestamp of the latest block, the same clock the vault
 * uses for `spentToday`). Near 00:00 UTC the day index can change between the check and the block
 * that includes the payment, so the daily-cap outcome of the check may flip.
 */
export async function chainClockWarnings(publicClient: AnyPublicClient): Promise<string[]> {
  const block = await publicClient.getBlock({ blockTag: 'latest' });
  if (!nearUtcMidnight(block.timestamp)) return [];
  const iso = new Date(Number(block.timestamp) * 1000).toISOString();
  return [
    `${NEAR_UTC_MIDNIGHT}: chain time ${iso} (block ${block.number}) is within ${MIDNIGHT_WINDOW_SECONDS} s of 00:00 UTC. ` +
      'The daily cap is counted per UTC day of block.timestamp: the daily-cap result of this check may flip ' +
      'if the payment is mined on the other side of midnight. Re-check after 00:01 UTC when it matters.',
  ];
}
