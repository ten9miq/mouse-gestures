# 専用 Chrome で拡張機能を検証する

Windows の Google Chrome で、Plasmo が生成した拡張機能を読み込んで確認します。`chatgpt-toc-navigator` の専用 Chrome と MCP の構成を参考にし、ストア版との競合を避けるために、このリポジトリ専用のプロファイル `%LOCALAPPDATA%\Chrome-MCP-Mouse-Gestures` を使います。

## ビルドと起動

リポジトリのルートで実行します。依存関係が未導入の場合は、先に `pnpm install --frozen-lockfile` を実行します。

```powershell
npm run build
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start-chrome-test.ps1
```

手で操作するために Chrome を表示して起動する場合は `-Visible` を、Google Chrome のインストール先が異なる場合は `-ChromePath` を指定します。実行結果の `Browser`、`Executable`、`Profile`、`DebugUrl` を確認します。起動済みの専用 Chrome は再利用します。ポート `9223` が別のブラウザーに使われている場合は、起動スクリプトがエラーを返します。

## 拡張機能を読み込む

Codex の新しい接続では、信頼済みプロジェクトの [`.codex/config.toml`](../.codex/config.toml) を使用します。`%USERPROFILE%\git\ten9miq-mouse-gestures` 以外へチェックアウトした場合は、設定の `$repo` を実際のパスに合わせます。既存のセッションが参照リポジトリの設定で起動している場合は、このプロジェクトで Codex の接続を作り直してください。[Codex のプロジェクト設定](https://learn.chatgpt.com/docs/config-file/config-basic)

1. Chrome DevTools MCP の `list_extensions` で対象拡張機能の有無を確認します。
2. 初回は `install_extension` に、次のコマンドで表示される実パスを渡します。

   ```powershell
   (Resolve-Path -LiteralPath 'build/chrome-mv3-prod').Path
   ```

3. `list_extensions` で対象拡張機能の ID、バージョン、`enabled` を確認します。再ビルド後はその ID で `reload_extension` を呼び、検証ページも再読み込みします。

手で導入する場合は、専用 Chrome の `chrome://extensions` でデベロッパー モードを有効にし、「パッケージ化されていない拡張機能を読み込む」で同じフォルダーを指定します。MCP に `Access denied` が出た場合は、接続の起動設定と `--workspace` を確認します。[Chrome DevTools MCP の設定](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/configuration.md)

## ローカルページで確認する

別のターミナルでサーバーを起動します。表示された URL を専用 Chrome で開きます。既定のポートは `4173` です。空いていない場合は末尾に別のポート番号を指定できます。

```powershell
node scripts/serve-chrome-fixture.mjs
```

| 操作                                               | 期待する動作                                                               |
| -------------------------------------------------- | -------------------------------------------------------------------------- |
| `Click normally` を左クリックする                  | ボタン横の数字が1増える                                                    |
| 左側の枠で右ボタンを押しながら下へ動かす           | 既定設定では軌跡と候補が表示され、離すとページが下へスクロールする         |
| ページ上端に戻り、右側の iframe 内で同じ操作をする | 既定設定では軌跡が iframe の位置に合い、離すと親ページが下へスクロールする |

既定の下方向ジェスチャーを変更済みの場合は、専用プロファイルに登録した操作とコマンドに合わせて確認します。サーバーを止めるには起動したターミナルで `Ctrl+C` を押します。

軌跡は描かれるものの候補表示やスクロールが起きない場合は、対象拡張機能のサービスワーカーと、候補照合・確定実行のメッセージ応答を確認します。軌跡の描画とコマンド実行は別々に記録します。
