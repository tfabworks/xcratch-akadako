# xcratch-akadako

AkaDako などを使う授業のための Xcratch エディターです。
[xcratch/scratch-editor](https://github.com/xcratch/scratch-editor) の `xcratch.github.io` ブランチ
（公式 https://xcratch.github.io/editor/ のビルド元）に、独自の変更を足しています。
本家の新しい版（スタート画面・実行時に読む先読み拡張・ファイルの合成など）を取りこんであります。

2026-12-30 に [tfabworks/xcratch-st](https://github.com/tfabworks/xcratch-st) の `xcratch-st2` ブランチから分けました。
今後の保守はこのリポジトリで行います。`xcratch-st` は、現行の https://xcratch.699.jp/st/ を出しているリポジトリです。

公開 URL:
- https://xcratch.699.jp/ （学校で使うのはこちら。CloudFront 経由。2026-12-31 に切り替え。設定は `scripts/setup-root-path.sh`）
- https://tfabworks.github.io/xcratch-akadako/ （GitHub Pages。上記の配信元。github.io は学校で止められることがあるので案内しない）

## 本家からの変更点

| URL パラメータ | 内容 |
| --- | --- |
| （bpa 未指定） | `?bpa=1` と同じ |
| `?bpa=0` | ブロックパレットの表示/非表示ボタンを出さない（常に表示） |
| `?bpa=1` | ブロックパレットの表示/非表示ボタンを有効化（初期状態は表示） |
| `?bpa=2` | ブロックパレットの表示/非表示ボタンを有効化（初期状態は非表示） |
| `?ss=1` | ステージを小さいサイズで開始 |
| `#<sb3 の URL>` | 指定したプロジェクトをロード（xcratch 標準機能） |
| `?title=<名前>` | `#<sb3 の URL>` で開いたプロジェクトの名前（100 文字まで）。日本語や空白は URL エンコードする。無いときは「Scratchのプロジェクト」。共有 URL では、共有時の名前より優先 |

`bpa` はブラウザー内保存（IndexedDB）のプロジェクトヘッダーにも保存され、
スタート画面やプロジェクト一覧から開いたとき、`#<id>` の付いた URL を開いたときに URL へ復元されます
（保存時点の URL の値をそのまま写すので、`bpa` 無しで保存すれば消えます）。
書き出した .sb3 ファイルには含まれません。ブラウザー内保存のバックアップ（ZIP）には含まれます。

URL に `#` も `?project=` も無いときは、本家と同じスタート画面（ブラウザーに保存したプロジェクトの一覧）が
最初に出ます（以前は、前回のプロジェクトを自動で再開していました）。

例: `https://xcratch.699.jp/st/?bpa=2#https://699.jp/d/xcratch/xxxx.sb3`

変更ファイル（すべて `packages/scratch-gui/` 配下）:
- `src/lib/xcratch-st-bpa.ts` — `bpa` の読み書きヘルパー
- `src/containers/blocks.jsx` — パレット表示/非表示ボタン
- `src/lib/local-project-db.ts`, `src/lib/local-project-storage.ts` — ヘッダーへの `bpa` 保存
- `src/containers/project-library.jsx`, `src/playground/render-gui.jsx` — 開くときの `bpa` 復元
- `src/reducers/stage-size.js` — `?ss=1`
- `src/playground/index.ejs` — Google Analytics タグ
- `src/lib/local-project-backup.ts` — バックアップへの `bpa` の書き出しと読みこみ
- `scripts/preload-rules.json`, `scripts/preload-mirror.mjs`, `src/lib/preload-manifest.js`, `src/lib/preload-extensions.js`,
  `packages/scratch-vm/src/extension-support/extension-manager.js` — 先読み拡張（下の節）
- `static/favicon.ico` — 公式サイトの favicon

## 先読み拡張

拡張機能の一覧に最初から出す拡張は `packages/scratch-gui/scripts/preload-rules.json` に書きます。一覧に出る順は、このファイルの順です。

- `approved` には、拡張の**元の URL**（`https://<owner>.github.io/<repo>/…`）を書きます。
  ビルドのあとに `npm run preload` がここからファイルを取り、`build/preload/files/<ホスト>/<パス>` にコピー（ミラー）を置いて、
  一覧 `build/preload/preload.json` を作ります。エディターは起動時にこの一覧を読みます（本家の方式）。
- `publicURL` は、元の URL を「エディターが拡張の URL として扱うもの」に書き換える規則です。
  `https://<owner>.github.io/<rest>` を `https://xcratch.699.jp/ext/?url=<owner>/<rest>` にしています。
  プロジェクトに保存される URL と、コピーが読めなかったときに取りにいく先は、こちらになります
  （github.io は学校のフィルタリングで止められることがあり、`/ext/` のプロキシは通るため。現行の `/st/` で保存したプロジェクトと同じ URL です）。
  元の URL は別名（`aliases`）として一覧に入り、github.io の URL で保存されたプロジェクトもコピーから読みます。
- 本家は「元の URL を先に試し、だめならコピー」の順ですが、ここでは**コピーを先に読みます**（`--mirror-first`、一覧の `mirrorFirst`）。
  学校では元の URL が止められていて、拡張ごとに待たされるのを避けるためです。
- CDN（jsdelivr など）から別のファイルを読みこむ拡張は入れません。

## デプロイ

`main` ブランチへ push すると GitHub Actions（`.github/workflows/deploy-pages.yml`）がビルドし、
先読み拡張のコピーを作り、`gh-pages` ブランチの直下に置きます（約 10 分）。
先読み拡張が 1 つでも取れなかったときは、公開せずに失敗します。

`https://xcratch.699.jp/` で見えるようにする CloudFront の設定は `bash scripts/setup-root-path.sh`
（既定の配信元をこのリポジトリの GitHub Pages に向けます。2026-12-31 に実行済み。`--dry-run` で試し、`--rollback <バックアップ>` で戻せます）。
切り替えの前に使っていた `https://xcratch.699.jp/st2/…` は、同じパスの `/…` に転送されます。
共有の短縮 URL（`/share/e/<id>`・`/share/p/<id>`）は、このエディターの `/` と `/player.html` に着地します（`setup-share-path.sh`）。

`xcratch.699.jp` の CloudFront まわりのスクリプトは、このリポジトリの `scripts/` に置いています。
現行の `/st/`（`setup-st-path.sh`）と共有（`setup-share-*.sh`）は `xcratch-st` と同じものです。
切り替え前に `/` で出していた旧エディターは `https://xcratch.699.jp/2026/` で開けます（`bash scripts/setup-2026-path.sh`、1 回だけ）。
CloudFront の関数が外れて `/st/` が 404 になったときは `bash scripts/setup-reattach-functions.sh` で付け直します。

## 公開したあとの確認

公開先をヘッドレスの Chromium で開いて、独自に足した部分が動いているかを確かめます（1〜2 分）。

```bash
npm run check:site -w packages/scratch-gui              # https://xcratch.699.jp/
npm run check:site -w packages/scratch-gui -- st        # https://xcratch.699.jp/st/
npm run check:site -w packages/scratch-gui -- 2026      # https://xcratch.699.jp/2026/（旧エディター）
npm run check:site -w packages/scratch-gui -- root --load all                     # 先読みの拡張を全部読みこむ
npm run check:site -w packages/scratch-gui -- http://localhost:8601/ --profile new   # 手元のビルド
```

`/` で見るもの: 配信元とファイルが同じか、スタート画面、「クラウド共有(β)」ボタン、先読みの拡張の件数と順番、
拡張機能がコピーから読まれて `/ext/` や外部のホストに行かないこと、保存される URL の形、`bpa`、ロゴの行き先、エラーや 404 が無いこと。
不合格があると終了コードが 1 になります。公開の直後は、キャッシュ（最大 10 分）で「配信元と同じ」が不合格になることがあります。

確かめられないもの: AkaDako の実物、共有のアップロード、iPad・Scrub・Chromebook、学校のフィルタリング下。
CI には入れていません（外部の拡張機能が一時的に取れないだけで公開が止まるのを避けるため）。

## 本家の更新を取り込む

```bash
git remote add upstream https://github.com/xcratch/scratch-editor.git   # 初回のみ
git fetch upstream
git merge upstream/xcratch.github.io
```

## ローカルで確認

```bash
NODE_ENV=development npm ci
npm run build            # 全パッケージをビルド（初回は必須）
npm run preload -w packages/scratch-gui   # 先読み拡張のコピーを build/preload に作る（ビルドのあと。build を作り直したらもう一度）
python3 -m http.server 8601 -d packages/scratch-gui/build   # http://localhost:8601/
```

---

以下は scratch-editor 本家の README です。

# scratch-editor: The Scratch Editor Monorepo

If you'd like to use Scratch, please visit the [Scratch website](https://scratch.mit.edu/). You can build your own
Scratch project by pressing "Create" on that website or by visiting <https://scratch.mit.edu/projects/editor/>.

This is a source code repository for the packages that make up the Scratch editor and a few additional support
packages. Use this if you'd like to learn about how the Scratch editor works or to contribute to its development.

## What's in this repository?

The `packages` directory in this repository contains:

- `scratch-gui` provides the buttons, menus, and other elements that you interact with when creating and editing a
  project. It's also the "glue" that brings most of the other modules together at runtime.
- `scratch-render` draws backdrops, sprites, and clones on the stage.
- `scratch-svg-renderer` processes SVG (vector) images for use with Scratch projects.
- `scratch-vm` is the virtual machine that runs Scratch projects.

_Please add to this list as more packages are migrated to the monorepo._

Each package has its own `README.md` file with more information about that package.

## Monorepo migration

### What's going on?

We're migrating the Scratch editor packages into this monorepo. This will allow us to manage all the packages that
make up the Scratch editor in one place, making  it easier to manage dependencies and make changes that affect
multiple packages.

### Why are there only a few packages in this repo?

We're migrating packages in stages. The current plan, which is subject to change, has us migrating repositories in
four batches. We plan to complete the migration within 2025.

### What will happen to the existing repositories?

The existing repositories will be archived and made read-only. Those repositories contain valuable work and
information, including but not limited to issues and pull requests. We plan to keep that information available for
reference, and to selectively migrate it to this new repository.

## Thank you!

Scratch would not be what it is today without help from the global community of Scratchers and open-source
contributors. Thank you for your contributions and support. _[Scratch on!](https://scratch.mit.edu/projects/65347738/fullscreen/)_

## Donate

We provide [Scratch](https://scratch.mit.edu) free of charge, and want to keep it that way! Please consider making a
[donation](https://secure.donationpay.org/scratchfoundation/) to support our continued engineering, design, community,
and resource development efforts. Donations of any size are appreciated. Thank you!
