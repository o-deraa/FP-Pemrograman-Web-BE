import "dotenv/config";
import { app } from "./app";
import { ENV, validateBootstrapConfig } from "./config/env";
import { startAuthCleanup } from "./modules/auth/cleanup";

validateBootstrapConfig();
startAuthCleanup();

app.listen(ENV.port, () => {
  console.log(`[Jaga Parkir] http://localhost:${ENV.port}/api/v1/health`);
  if (ENV.enableDevEndpoints) {
    console.log(`[Jaga Parkir] DEV Neon check: http://localhost:${ENV.port}/api/v1/dev/neon-status`);
  }
});
