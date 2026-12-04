import { PrismaClient } from "../generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { requireRuntimeDatabaseUrl } from "../config/env";

let client: PrismaClient | undefined;
export function db(): PrismaClient {
  if (!client) {
    const adapter = new PrismaPg({ connectionString: requireRuntimeDatabaseUrl() });
    client = new PrismaClient({ adapter });
  }
  return client;
}
