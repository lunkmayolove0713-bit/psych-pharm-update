# 精神科薬物療法 最新論文レビュー

PubMedから精神科薬物療法に関する新着論文を集め、Gemini（抄録ベース）で「日本の精神科病院で働く病院薬剤師」の視点から評価・日本語要約して公開するサイトのデータとプログラムです。

- 毎日18:00（日本時間）にGitHub Actionsで収集・評価し、`static/data/` を更新します（評価は1日最大90件）。
- 評価軸：エビデンスの強さ／臨床（薬学的管理）への有用性／革新性／総合（各1〜5）。
- 分類：疾患分類・薬剤クラス・薬剤師テーマ・研究デザイン。
- 評価はAIによる自動生成です。処方提案や服薬指導に使う前に、必ず原著論文と添付文書を確認してください。

## 構成
- `collector.py` … PubMed E-utilitiesで収集し、Gemini REST（responseSchemaでJSON出力）で評価。SQLite `data.db` に保存。
- `export.py` … `static/data/papers.json` と `static/data/p/{pmid}.json` を書き出し。
- `static/` … バニラJSの静的サイト。データはこのリポジトリのrawファイルから読み、読めないときは同梱データを使う。
- `.github/workflows/daily.yml` … 毎日の収集・評価・コミット。手動実行では評価件数（limit）と収集日数（days）を指定できます。

## 設定
リポジトリの Settings → Secrets and variables → Actions に `GEMINI_API_KEY` を登録してください。未設定・無効なキーの場合、ジョブは失敗として表示されます。
