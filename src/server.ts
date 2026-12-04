import "dotenv/config";
import { app } from "./app";

const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log(`[Jaga Parkir] http://localhost:${port}/api/v1/health`);
  console.log(`[Jaga Parkir] DEV Neon check: http://localhost:${port}/api/v1/dev/neon-status`);
});
