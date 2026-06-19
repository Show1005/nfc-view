# NFC View

NFC Setup で作成した NFC タグの内容を、ブラウザ内で表示するための静的ビューアです。

公開 URL: **https://show1005.github.io/nfc-view/**

## 目的 (Purpose)

NFC Setup は NFC タグに **URL レコードのみ** を書き込みます。タグを iPhone /
Android の標準 NFC 機能で読み取ると、このページが開き、URL の `#`（フラグメント）
以降に埋め込まれた内容を表示します。

```text
NFC タグ
  ↓
iPhone / Android の標準 NFC が URL を開く
  ↓
https://show1005.github.io/nfc-view/#...
  ↓
ブラウザがフラグメントをローカルで処理して表示
```

バックエンドや外部 API は使用しません。`#` 以降のデータはサーバーに送信されず、
ブラウザ内だけで処理されます。

## 対応する URL 形式 (Supported URL formats)

### Wi-Fi

```text
#w?s=SSID&p=PASS
#w?s=SSID&p=PASS&t=WEP
#w?s=SSID&t=OPEN
```

- `w` … Wi-Fi
- `s` … SSID
- `p` … パスワード
- `t` … セキュリティ種別（省略時は WPA/WPA2、`OPEN` の場合はパスワード不要）

SSID とパスワードを表示し、それぞれにコピーボタンを用意します。**自動接続は行いません。**

値は URL フラグメントとして RFC 3986 のパーセントエンコーディングで表現されます
（`+` は空白ではなく文字としてそのまま扱われます。空白は `%20`、`+` は `%2B`）。

### テキスト (Text)

```text
#t=BASE64URL
```

Base64URL を UTF-8 として復号し、テキストを表示します。コピーボタン付き。

### vCard（連絡先）

```text
#v=BASE64URL
```

Base64URL を UTF-8 の vCard として復号し、名前 / 電話番号 / メール / 組織の概要を
表示します。`連絡先に追加` ボタンから `contact.vcf` を生成してダウンロード /
オープンできます。

### その他

- 対応するフラグメントが無い場合:
  `NFC Setupで作成したタグを読み取ると、ここに内容が表示されます。`
- 未対応の形式の場合:
  `このNFCタグの形式には対応していません。`
- 復号に失敗した場合は、わかりやすいエラーメッセージを表示します。

## プライバシー (Privacy)

> このページはURLの # 以降をブラウザ内で処理します。入力内容はサーバーに送信されません。

- フラグメント (`#` 以降) はどこにも送信しません。
- ネットワークリクエスト・外部 API・解析 (analytics)・ログイン・サーバー保存は
  一切ありません。
- ページ自身（HTML / CSS / JS）以外のリソースを読み込みません。

## 制限事項 (Limitations)

- **iPhone では NFC から Wi-Fi へ自動接続できません。** SSID とパスワードをコピーして、
  Wi-Fi 設定から手動で接続してください。
- **大きな vCard は容量の小さい NFC タグに収まらない場合があります。** タグの容量に
  合わせて連絡先の項目を絞ってください。
- **iPhone（Safari）では vCard の連絡先インポートの挙動が一定しません。** 「連絡先に追加」
  をタップした後、表示される画面から手動で追加が必要な場合があります（実機での確認が必要です）。
- クリップボードへのコピーは安全なコンテキスト（HTTPS）で動作します。`file://` で
  開いた場合はフォールバック動作になります。

## 開発 / ローカル確認 (Development)

ビルド手順やフレームワークはありません。`index.html` / `style.css` /
`script.js` の静的ファイルのみで動作します。

ローカルで確認するには、ファイルを直接開くか簡易サーバーを使います。

```sh
# 例: Python の簡易サーバー
python3 -m http.server 8000
# → http://localhost:8000/#w?s=HomeWiFi&p=password123
```

確認用 URL の例:

```text
/#w?s=HomeWiFi&p=password123
/#w?s=Guest&t=OPEN
/#t=44GT44KT44Gr44Gh44Gv
/#v=<base64url-vcard>
```

## デプロイ (Deployment)

GitHub Pages（`main` ブランチのルート）で配信します。リポジトリの
**Settings → Pages → Build and deployment → Source: Deploy from a branch →
Branch: `main` / `/ (root)`** を設定すると、上記の公開 URL で配信されます。
