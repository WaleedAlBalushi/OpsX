#!/usr/bin/env node
import { migrate } from "./migrate";

// Used by the compose `migrate` service and opsxctl. Reads OPSX_DB_ADMIN_URL and OPSX_DB_APP_PASSWORD.
const adminUrl = process.env.OPSX_DB_ADMIN_URL;
const appPassword = process.env.OPSX_DB_APP_PASSWORD;
if (!adminUrl || !appPassword) {
  console.error("OPSX_DB_ADMIN_URL and OPSX_DB_APP_PASSWORD are required (run cli/opsxctl init).");
  process.exit(2);
}
migrate({ adminUrl, appPassword, log: (l) => console.log(`[migrate] ${l}`) }).then(
  () => process.exit(0),
  (e: Error) => {
    console.error(`[migrate] ${e.message}`);
    process.exit(1);
  },
);
