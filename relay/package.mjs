// 中継を、Ubuntu / Debian 系で入れられる .deb にまとめる。Linuxで動かす。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// 入れる先にNode.jsがなくても動くよう、公式の実行ファイルを同梱する
const NODE_VERSION = "v24.24.0";
const NODE_SHA256 = "e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17";
const NODE_NAME = `node-${NODE_VERSION}-linux-x64`;

const { version } = JSON.parse(await readFile("package.json", "utf8"));
const output = `dist-relay/bugbark-relay_${version}_amd64.deb`;
const archive = `dist-relay/${NODE_NAME}.tar.xz`;
const run = (command, ...args) => execFileSync(command, args, { stdio: ["ignore", "ignore", "inherit"] });
const isValid = async () => {
  const data = await readFile(archive).catch(() => null);
  return data !== null && createHash("sha256").update(data).digest("hex") === NODE_SHA256;
};

run(process.execPath, "build.mjs", "--relay");
if (!(await isValid())) {
  console.log(`Node.js ${NODE_VERSION} をダウンロードしています…`);
  const response = await fetch(`https://nodejs.org/dist/${NODE_VERSION}/${NODE_NAME}.tar.xz`);
  if (!response.ok) throw new Error(`ダウンロードできませんでした（${response.status}）`);
  await writeFile(archive, Buffer.from(await response.arrayBuffer()));
  if (!(await isValid())) throw new Error("ダウンロードしたNode.jsが、公式のものと一致しません。");
}

// 権限を正しく付けるため、Windows側ではなくLinux側のフォルダで組み立てる
const root = await mkdtemp(join(tmpdir(), "bugbark-deb-"));
try {
  const app = join(root, "opt/bugbark-relay");
  const files = [
    ["relay/linux/bugbark-relay.service", "usr/lib/systemd/system/bugbark-relay.service", 0o644],
    ["relay/linux/bugbark-relay.desktop", "usr/share/applications/bugbark-relay.desktop", 0o644],
    ["dist-relay/relay.cjs", "opt/bugbark-relay/relay.cjs", 0o644],
    ...["postinst", "prerm", "postrm"].map((name) => [`relay/linux/${name}`, `DEBIAN/${name}`, 0o755]),
  ];
  for (const [from, to, mode] of files) {
    await mkdir(join(root, to, ".."), { recursive: true, mode: 0o755 });
    await cp(from, join(root, to));
    await chmod(join(root, to), mode);
  }
  run("tar", "-xJf", archive, "-C", app, "--strip-components=2", `${NODE_NAME}/bin/node`);
  run("tar", "-xJf", archive, "-C", app, "--strip-components=1", `${NODE_NAME}/LICENSE`);
  await chmod(join(app, "node"), 0o755);
  await writeFile(
    join(root, "DEBIAN/control"),
    [
      "Package: bugbark-relay",
      `Version: ${version}`,
      "Architecture: amd64",
      "Maintainer: BugBark",
      "Section: net",
      "Priority: optional",
      "Depends: libc6 (>= 2.28), libstdc++6",
      "Description: BugBark relay",
      " Shares BugBark annotations between PCs on the same network.",
      "",
    ].join("\n"),
  );
  await chmod(root, 0o755);
  run("dpkg-deb", "--build", "--root-owner-group", "-Zxz", "-z3", root, output);
} finally {
  await rm(root, { recursive: true, force: true });
}
console.log(`${output} を作りました。`);
