import "dotenv/config";
import { createApp } from "./app";
import { ENV, requireAuthConfig, validateBootstrapConfig } from "./config/env";
import { startAuthCleanup } from "./modules/auth/cleanup";
import { prismaAuthStore } from "./modules/auth/store";

validateBootstrapConfig();
startAuthCleanup();

// Production wiring: every store falls back to its Prisma implementation.
const app = createApp({ authStore: prismaAuthStore, authConfig: requireAuthConfig() });

app.listen(ENV.port, () => {
  console.log(`[Jaga Parkir] http://localhost:${ENV.port}/api/v1/health`);
  if (ENV.enableDevEndpoints) {
    console.log(`[Jaga Parkir] DEV Neon check: http://localhost:${ENV.port}/api/v1/dev/neon-status`);
  }
});
