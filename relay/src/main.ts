import { join } from "node:path";
import { DEFAULT_PORT } from "../../src/sync/protocol";
import { findPlace } from "./network";
import { startRelay } from "./server";
import { Store } from "./store";

// STATE_DIRECTORY は、Linuxの自動起動（systemd）が用意する保存場所
const directory = process.env.STATE_DIRECTORY ?? process.env.BUGBARK_DATA ?? join(process.cwd(), "relay-data");
const port = Number(process.env.BUGBARK_PORT ?? DEFAULT_PORT);
// Dockerfile で決める。ふつうに入れたときは使わない
const adminPort = process.env.BUGBARK_ADMIN_PORT ? Number(process.env.BUGBARK_ADMIN_PORT) : undefined;

async function main(): Promise<void> {
  const relay = await startRelay({ store: await Store.load(directory), port, findPlace, adminPort });
  // 招待コードはログに残さず、画面だけに出す
  console.log(`BugBarkの中継を始めました。このPCで http://localhost:${relay.adminPort ?? relay.port}/ を開いてください。`);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => relay.close().then(() => process.exit(0)));
  }
}

main().catch((error: NodeJS.ErrnoException) => {
  const reason = error.code === "EADDRINUSE" ? `ポート ${port} は、ほかのアプリが使っています。` : error.message;
  console.error(`中継を始められませんでした: ${reason}`);
  process.exit(1);
});
