import { mkdir, open, readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { emptyState, type RelayState } from "./state";

/** 中継のデータを1つのJSONファイルに保存する */
export class Store {
  private readonly file: string;
  private saving: Promise<void> = Promise.resolve();

  private constructor(
    directory: string,
    readonly state: RelayState,
  ) {
    this.file = join(directory, "relay.json");
  }

  static async load(directory: string): Promise<Store> {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    let text: string;
    try {
      text = await readFile(join(directory, "relay.json"), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Store(directory, emptyState());
      throw error;
    }
    // 壊れているときに空で始めると全員の登録を失うので、止まって知らせる
    const state = JSON.parse(text) as RelayState;
    if (state.schemaVersion !== 1) throw new Error("relay.json は、新しい版の中継で作られたものです。");
    return new Store(directory, state);
  }

  /** 途中で電源が切れても壊れないよう、別の名前で書き終えてから置き換える */
  save(): Promise<void> {
    const write = async () => {
      const temporary = `${this.file}.tmp`;
      const handle = await open(temporary, "w", 0o600);
      try {
        await handle.writeFile(`${JSON.stringify(this.state, null, 2)}\n`);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, this.file);
    };
    const result = this.saving.then(write);
    this.saving = result.catch(() => undefined);
    return result;
  }
}
