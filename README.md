# BugBark

Webページの上に複数人で吹き出しを貼り、指摘の場所と内容をチーム内で共有するChrome拡張機能です。

要件は [docs/requirements.md](docs/requirements.md) にあります。いまは段階1（端末内の下書き）まで実装しています。

## 動かし方

Node.js 24.15以上（または26以上）とChrome 121以上が必要です。

```sh
npm install
npm run build
```

1. Chromeで `chrome://extensions` を開き、「デベロッパー モード」をオンにします。
2. 「パッケージ化されていない拡張機能を読み込む」で `dist` フォルダを選びます。
3. 指摘したいページを開き、BugBarkのアイコンから「このサイトで使う」を押して許可します。
4. もう一度アイコンを押し、「指摘を貼る」を選びます。複数の要素をまとめて指摘するときは、入力欄の「＋ 要素を追加」で選び足します。

コードや設定を変えたら、`npm run build` のあと、`chrome://extensions` でBugBarkの更新ボタンを押します。

## 設定

最初の `npm run build` で、`config.example.json` から `config.json` を作ります。`config.json` はGitに入りません。

`pageKeys` は、URLのどの部分を残してページを区別するかを決めます。書いていない部分は保存しません。

- `query`: 「?」以降で残す項目の名前。`email` のような個人情報や、ログイン用の項目は書かないでください。
- `hashRoute`: `true` なら、`#/cart` のように「#/」で始まる部分を残します。

## 確認

```sh
npm run typecheck
npm test
```
