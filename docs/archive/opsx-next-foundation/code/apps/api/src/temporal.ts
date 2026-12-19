import { Client, Connection } from "@temporalio/client";
import { config } from "./config";

// One lazily-opened Temporal client. If Temporal is down, callers get an error and the API keeps serving reads.

let client: Promise<Client> | null = null;

export function temporal(): Promise<Client> {
  client ??= Connection.connect({ address: config.temporalAddress, connectTimeout: "5s" })
    .then((connection) => new Client({ connection, namespace: config.temporalNamespace }))
    .catch((e: unknown) => {
      client = null;
      throw e;
    });
  return client;
}

export async function temporalReachable(): Promise<{ ok: boolean; detail: string }> {
  try {
    const c = await temporal();
    await c.connection.workflowService.getSystemInfo({});
    return { ok: true, detail: `connected to ${config.temporalAddress}` };
  } catch (e) {
    return { ok: false, detail: `not reachable at ${config.temporalAddress}: ${(e as Error).message}`.slice(0, 300) };
  }
}
