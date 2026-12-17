/**
 * Print and follow a programme's contract events from the RPC retention window.
 *
 * Usage: npx tsx follow-events.ts <programme_id>
 */

import { Buffer } from 'node:buffer';
import { rpc, scValToNative } from '@milepost/program';
import { network } from './network.js';

const PAGE_SIZE = 200;
const POLL_INTERVAL_MS = 5_000;

function json(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item === 'bigint') return item.toString();
    if (Buffer.isBuffer(item)) return item.toString('hex');
    if (item instanceof Uint8Array) return Buffer.from(item).toString('hex');
    return item;
  });
}

function printEvent(event: rpc.Api.EventResponse): void {
  const topics = event.topic.map((topic) => scValToNative(topic));
  const name = topics[0];
  if (typeof name !== 'string') throw new Error(`Event ${event.id} has no decodable name topic.`);
  const data = scValToNative(event.value);
  console.log(`${event.ledgerClosedAt} ledger ${event.ledger} ${name} topics=${json(topics.slice(1))} data=${json(data)}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const [programmeId, ...extra] = process.argv.slice(2);
  if (!programmeId || extra.length > 0) throw new Error('Usage: npx tsx follow-events.ts <programme_id>');

  const server = new rpc.Server(network.rpcUrl, { allowHttp: network.rpcUrl.startsWith('http://') });
  const health = await server.getHealth();
  const filters = [{ type: 'contract' as const, contractIds: [programmeId], topics: [['*']] }];
  const seen = new Set<string>();
  let cursor: string | undefined;

  const emit = (events: rpc.Api.EventResponse[]) => {
    for (const event of events) {
      if (seen.has(event.id)) continue;
      seen.add(event.id);
      printEvent(event);
    }
  };

  let response = await server.getEvents({ startLedger: health.oldestLedger, filters, limit: PAGE_SIZE });
  console.log(`Reading events from ledger ${health.oldestLedger}; polling every ${POLL_INTERVAL_MS / 1000}s.`);
  emit(response.events);
  cursor = response.cursor;

  while (response.events.length === PAGE_SIZE) {
    response = await server.getEvents({ cursor, filters, limit: PAGE_SIZE });
    emit(response.events);
    cursor = response.cursor;
  }

  for (;;) {
    await sleep(POLL_INTERVAL_MS);
    response = await server.getEvents({ cursor, filters, limit: PAGE_SIZE });
    emit(response.events);
    cursor = response.cursor;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
