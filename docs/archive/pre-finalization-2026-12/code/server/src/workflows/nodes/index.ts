import { register } from "../registry";
import { AWS_NODES } from "./aws";
import { CORE } from "./core";
import { DATA_NODES } from "./data";
import { EXEC_NODES } from "./exec";
import { HTTP_NODES } from "./http";
import { APPROVAL_NODES } from "./approval";
import { CODE_NODES } from "./code";
import { LOOP_NODES } from "./loops";
import { OPSX_NODES } from "./opsx";
import { SPLUNK_NODES } from "./splunk";

// The node library (trigger first, then targets & loops, so the palette keeps that order). A new integration adds its module here; nothing else in the engine changes.
let done = false;
export function registerAll() {
  if (done) return;
  done = true;
  for (const n of [
    CORE[0]!,
    ...LOOP_NODES,
    ...CORE.slice(1, 4),
    ...DATA_NODES,
    ...CODE_NODES,
    ...APPROVAL_NODES,
    ...CORE.slice(4),
    ...OPSX_NODES,
    ...SPLUNK_NODES,
    ...AWS_NODES,
    ...EXEC_NODES,
    ...HTTP_NODES,
  ])
    register(n);
}
