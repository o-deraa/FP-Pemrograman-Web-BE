import "dotenv/config";
import { db } from "../src/lib/prisma";
import { TARGET } from "../scripts/demo-data";
import { runDemoSeed } from "../scripts/seed-demo";

// Guard: the dataset builder may only run against the approved development target.
async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Seed dilarang pada NODE_ENV=production");
  if (process.env.ALLOW_DEMO_SEED !== "yes") throw new Error("Set ALLOW_DEMO_SEED=yes untuk mengizinkan seed di branch development");
  const prisma = db();
  const target = await prisma.$queryRaw<Array<{ project: string; branch: string; database: string }>>`
    SELECT current_setting('neon.project_id', true) AS project,
           current_setting('neon.branch_id', true) AS branch,
           current_database() AS database`;
  if (target[0]?.project !== TARGET.project || target[0]?.branch !== TARGET.branch || target[0]?.database !== TARGET.database) {
    throw new Error("Target seed bukan branch development Jaga Parkir yang disetujui");
  }
  // Without flags this only prints the plan; wiping needs --apply --confirm-wipe.
  await runDemoSeed(prisma, process.argv.slice(2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  console.error("Pastikan database development sudah dimigrasi dan semua variabel sudah benar.");
  process.exitCode = 1;
});
