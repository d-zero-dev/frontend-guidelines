---
name: pr
description: プルリクエストの作成とプッシュ（プリフライトチェック、base 追従、コンフリクト検知、PR 本文の節構成、CI 監視。マージ後は merged スキルへ）
---

本文だけの変更（Markdown、`src/public/`の画像、`skills/`の Markdown、`README.md`、`src/.vitepress/config.js`のサイドバー）は、`main`から切ったブランチで、base を`main`にして PR を送る。マージすると、すぐ公開される（CLAUDE.md の「公開の流れ」）。それ以外の変更は、`dev`から切って`dev`に送る。

1. `dev`・`main`ではないトピックブランチにいることを確認する。以下、`<base>`は PR の base（上の送り先。本文だけの変更は`main`、それ以外は`dev`）。
2. **base 追従（コンフリクト予防）**: `git fetch origin <base>`を実行し、`git log HEAD..origin/<base> --oneline`で base が進んでいないか確認する。進んでいれば push 前に`git rebase origin/<base>`する。ドキュメント系のコンフリクトは機械的に解決せず、base 側で追加された内容を方針（sidebar 構成・見出し構造）に沿って取り込むこと。
3. **プリフライトチェック（必須 — 省略不可）:**
   - `yarn lint`、`yarn build`がこのセッション内でまだ実行・成功していない場合、続行する前に**今すぐ実行**する。base を取り込んだ場合は取り込み後に再実行する。
   - このリポジトリに`yarn test`は存在しない。
   - 全てがパスしなければならない。失敗があれば続行前に修正する。
   - **`yarn lint`の書き換え**: CI は`yarn lint:check`で検査し、作業ツリーの差分は見ない。自分の変更と無関係な再整形は取り込まず、ユーザーに報告する。
4. 適切な`git`コマンドを使って現在のトピックブランチの変更をレビューする。
   - **機密・案件情報とサンプル慣例のダブルチェック**: base branch との全 diff（`git diff origin/<base>...HEAD`）に対して、`.claude/skills/git/SKILL.md`の「機密・案件情報の検出」と「サンプル値の慣例チェック」を再実行する。コミット単位のチェックをすり抜けた企業名・顧客情報・実在ドメイン・未取得ドメイン・案件識別子・実データ断片がないかを PR 全体で確認する。検出したら汎用値へ書き換えて追加コミットする。
5. **PR body を一時ファイルに保存する**: scratchpad ディレクトリに PR body（markdown）を書き出す。タイトルは英語、本文は日本語で書く。**PR body は diff の要約であり会話の要約ではない** — セッション中に出てきた顧客名・案件名・社外秘情報は、diff 自体に含まれていない限り書き込まない。以下の節は見出しの文字列をこのとおりに書く。

   - **`## 意図的に変更しないもの`**: 変更しないという決定と、そのユーザーの理由。無ければ省く。
   - スコープ外の残件は Issue にせずユーザーに報告する。

6. **push と PR 作成**: このリポジトリをプロジェクトルートにしたセッションでは、push と PR 作成はユーザーが`!`で実行する（`.claude/settings.json`で deny されている）。プロジェクトルートがオーケストレーションディレクトリ（`d-zero-dev/repos-manager`）のときだけは Claude が行ってよく、その前に diff と PR 本文の全文を見せて同意を得る。ユーザーが実行するときは、そのまま実行できる`!`付きコマンドを提示する。ファイルパス引数は必ずダブルクオーテーションで囲む。

   ```
   ! git push -u origin <branch>
   ! gh pr create --base <base> --title "<title>" --body-file "<PR body の一時ファイルパス>"
   ```

7. **マージ可能性の確認（CI watch では捕捉できない）:**
   - ユーザーから PR 作成の報告を受けたら、まず`gh pr view <number> --json mergeable,mergeStateStatus`で **`CONFLICTING` / `DIRTY`を検知**する。`gh pr checks --watch`はステータスチェックしか見ないため、コンフリクトは黙って素通りする。
   - `CONFLICTING`なら CI を待たずにステップ 2 の base 追従（rebase + 方針に沿った解決）に戻り、解決後に push する（rebase したので`--force-with-lease`）（手順 6 と同じ主体が行う。Claude が行うときは、追加の diff を見せて同意を得てから）。
8. **CI 監視:**
   - `gh pr checks --watch`を**バックグラウンド実行**で起動して CI の完了を待機する（フォアグラウンド実行はターン内タイムアウトで出力が欠損する）。
   - チェックが途中で失敗した場合は完了を待たずに修正作業に戻る。
   - 全チェックが通ったら、`gh pr view <number> --json mergeable,mergeStateStatus`で再度`CONFLICTING`/`DIRTY`になっていないか確認する（CI 実行中に base が進んで新たにコンフリクトが発生している可能性があるため）。
   - `CONFLICTING`ならステップ 7 の対処に戻る。問題なければ`gh pr view <number> --web`でブラウザを開き、マージ可能であることをユーザーに報告してマージを促す。
   - **merge queue**: base が`dev`なら merge queue に入れる。キューの CI が落ちたら PR はキューから外れる。base が`main`の本文の PR にはキューが無く、承認 1 人と CI（`release-pr-verified`を含む）の後にマージする。ユーザーが GitHub の「Merge when ready」を押すか、`! gh pr merge <number> --auto`を実行する。キューは PR のマージ結果で CI をもう一度回すので、外れたら原因を直して入れ直す。
   - **merge queue**: base が`dev`か次メジャー系列（`v<番号>`）なら merge queue に入れる。キューの CI が落ちたら PR はキューから外れる。旧系列にはキューが無い。ユーザーが GitHub の「Merge when ready」を押すか、`! gh pr merge <number> --auto`を実行する。キューは PR のマージ結果で CI をもう一度回すので、外れたら原因を直して入れ直す。
9. **ユーザーから「マージした」と聞いたら**: Skill ツールで`merged`スキルを PR 番号付きで起動する。マージ後の手順（マージを待つ、完了コメント、linked issue への報告、デフォルトブランチ以外へのマージで閉じなかった issue のクローズ）はすべてそちらにある。CI 待ちの間ずっと持ち回るのではなく、実行する瞬間に読むため。
