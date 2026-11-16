import { pool } from "../db";
import { verifyAll } from "./ingest";

// `opsxctl activity-verify`: checks the Activity Log hash chain from inside the api container. Read-only.
void verifyAll()
  .then((v) => {
    console.log(
      v.ok
        ? `Activity Log intact: ${v.checked} records, head ${v.head ?? "(empty)"}`
        : `Activity Log BROKEN at record ${v.bad_id} (after ${v.checked} good records)`,
    );
    process.exitCode = v.ok ? 0 : 1;
  })
  .catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 2;
  })
  .finally(() => void pool.end());
