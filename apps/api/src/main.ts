import { createApp } from "./app";
import { config } from "./config";

createApp()
  .then(async (app) => {
    await app.listen(config.port, "0.0.0.0");
    console.log(`OpsX Next API ${config.version} listening on ${config.port}`);
  })
  .catch((e: Error) => {
    console.error(`[api] start-up failed: ${e.message}`);
    process.exit(1);
  });
