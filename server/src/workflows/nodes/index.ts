import { register } from "../registry";
import { AWS_NODES } from "./aws";
import { CORE } from "./core";
import { OPSX_NODES } from "./opsx";
import { SPLUNK_NODES } from "./splunk";

// The Phase 1 node library. A new integration adds its module here; nothing else in the engine changes.
let done = false;
export function registerAll() {
  if (done) return;
  done = true;
  for (const n of [...CORE, ...OPSX_NODES, ...SPLUNK_NODES, ...AWS_NODES])
    register(n);
}
