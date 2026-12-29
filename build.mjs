import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";

// --relay のときは、中継だけを1つのファイルにまとめる
if (process.argv.includes("--relay")) {
  await build({
    entryPoints: ["relay/src/main.ts"],
    outfile: "dist-relay/relay.cjs",
    bundle: true,
    platform: "node",
    target: "node24",
    charset: "utf8",
    logLevel: "warning",
  });
  process.exit(0);
}

// 吹き出しは通常、ページから中を読めない closed で作る。自動テストのときだけ open にする。
const test = process.argv.includes("--test");
const shadowMode = test ? "open" : "closed";
// dist/ は公開リポジトリに入れて、そのまま配る。ほかの dist-〜/ は入れない
const outdir = test ? "dist-test" : "dist";

const manifest = JSON.parse(await readFile("manifest.json", "utf8"));
const { version } = manifest;
// 同じ名前のままだと、ファイルを入れ替えてChromeを開き直しても、前の版の background が動き続ける
const background = `background-${version}`;
manifest.background.service_worker = `${background}.js`;

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });

await build({
  entryPoints: {
    [background]: "src/background/main.ts",
    content: "src/content/main.ts",
    popup: "src/popup/main.ts",
    options: "src/options/main.ts",
  },
  outdir,
  bundle: true,
  format: "iife",
  target: "chrome121",
  charset: "utf8",
  define: { __SHADOW_MODE__: JSON.stringify(shadowMode), __VERSION__: JSON.stringify(version) },
  logLevel: "warning",
});

await Promise.all([
  writeFile(`${outdir}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`),
  cp("config.example.json", `${outdir}/config.json`),
  cp("src/popup/popup.html", `${outdir}/popup.html`),
  cp("src/popup/popup.css", `${outdir}/popup.css`),
  cp("src/options/options.html", `${outdir}/options.html`),
  cp("src/options/options.css", `${outdir}/options.css`),
]);
console.log(`${outdir}/ に出力しました。`);

// 製品のURLなどを書いた config.json が dist/ から公開されないように、自分用は分けて出す
if (!test) {
  const ownDir = "dist-local";
  await rm(ownDir, { recursive: true, force: true });
  const ownConfig = await readFile("config.json", "utf8").catch(() => null);
  if (ownConfig !== null && ownConfig !== (await readFile("config.example.json", "utf8"))) {
    await cp(outdir, ownDir, { recursive: true });
    await writeFile(`${ownDir}/config.json`, ownConfig);
    console.log(`config.json の設定を入れたものを、${ownDir}/ に出力しました。`);
  }
}
