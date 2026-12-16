// The worker's sign of life on its own timer, apart from the round. A long round (discovery, a slow Splunk) used to delay
// the next beat past the 90 s /api/health allows, so a running worker was reported "degraded". A round that falls
// behind still shows in worker_cycles (Platform health) and in the worker's "slow round" log line.

/** Calls `beat` now and every `everyMs`, never two at once; a failed beat is logged and the next one tries again. */
export function keepBeating(
  beat: () => Promise<void>,
  everyMs: number,
  log: (message: string) => void = console.error,
): () => void {
  let busy = false;
  const tick = () => {
    if (busy) return;
    busy = true;
    beat()
      .catch((e: Error) => log(`heartbeat failed: ${e.message}`))
      .finally(() => (busy = false));
  };
  tick();
  const timer = setInterval(tick, everyMs);
  return () => clearInterval(timer);
}
