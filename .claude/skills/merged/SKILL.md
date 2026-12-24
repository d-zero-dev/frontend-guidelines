---
name: merged
metadata:
  internal: true
argument-hint: '[PR 番号] [--wait-for-queue]'
allowed-tools: Bash(node ${CLAUDE_SKILL_DIR}/scripts/wait-merged.mjs *)
description: このリポジトリの PR のマージ後手順。外部作者への完了コメント、owner 以外が立てた issue への報告、デフォルトブランチ以外へのマージで閉じなかった issue のクローズ。CI が通った PR を開いた直後に pr スキルが起動し、マージの操作を検知して自動で進む。ユーザーが「マージした」と言ったときや、`/merged <n>` でも起動する
---

PR: $ARGUMENTS

# ルール

- **見せずに GitHub へ書き込まない。** コメントもクローズも 1 件ずつユーザーに見せ、`AskUserQuestion`で同意を得てから行う。応答の本文に書いた質問はターンを終わらせ、残りの手順が失われる
- **owner** はこのセッションを動かしているメンテナー。`gh api user --jq .login`で 1 回取得し、`gh pr view <n> --json author --jq .author.login`/`gh issue view <m> --json author --jq .author.login`と比べる。このログインは、いま使っている`gh`のトークンの持ち主で、メンテナー本人とは限らない（`GH_TOKEN`、bot、別アカウント）。投稿文を見せるときに、解決したログインも明示する。`gh repo view --json owner`は組織を返すので使わない。bot 作者（`--jq .author.is_bot`が`true`。Renovate 等）は owner と同じ扱い。誰もコメントを待っていない

# 手順

1. **マージを待つ。** 上に PR 番号が無ければユーザーに聞く。同じ PR の見張りがこのセッションで動いていれば、起動せずにその終了を待つ。動いていなければ、`node ${CLAUDE_SKILL_DIR}/scripts/wait-merged.mjs <n>`を Bash ツールの`run_in_background`で起動し、終了の通知を待つ（出力をポーリングしない）。スクリプトは 30 秒待ってから PR を見始め、その後は 30 秒ごとに、マージされるかキューから外れるまで見張る。「マージした」はたいてい merge queue に入れただけで、押した直後はキューへの登録が API にまだ出ず、すぐに見るとキューに無い開いた PR に見えるため

   上に`--wait-for-queue`があれば、同じフラグをスクリプトにも付ける。マージの操作（キュー入り、自動マージの設定、マージ）がされるまで最長 12 時間待ち、そのままマージまで見張る

   終了コードで分ける

   - `0`（マージされた）: 次に進む
   - `3`（開いたままで、キューにも自動マージにも入っていない）: キューの CI が落ちたか、マージ結果に競合が出てキューから外れた（または入れていない）。`gh pr checks <n>`と`gh pr view <n> --json mergeable,mergeStateStatus`で原因を調べ、ユーザーに伝えて止まる
   - `2`（マージされずに閉じた）、`1`（エラー）: 出力を見せて止まる
   - `4`（時間切れ）: 60 分たってもまだマージを待っているなら、最後の状態を伝え、もう一度起動するかをユーザーに聞く。12 時間たってもマージの操作がされていないなら、そう伝えて止まる（「マージした」と言われたら、フラグなしで起動する）

   マージされたら`gh pr view <n> --json state,mergedAt,baseRefName,author,closingIssuesReferences`を実行する

2. **owner を解決し**、PR 作者と各 linked issue の起票者が owner かどうかを判定する
3. **PR の作者が owner 以外のときだけ、完了コメントを PR に付ける**: 何が入ったか、意図的に外したもの、計画と結果が違う点。PR 本文はレビュー前に書かれたもので、このコメントはマージされた PR が実際に何かを記録する。owner 自身の PR には付けない（PR 本文と会話に記録がある）
4. **linked issue の起票者が owner 以外のときだけ、その issue に報告コメントを付ける**: 何をどの PR で行ったか。owner が立てた issue には報告しない（PR がすでに言っており、owner は返事を待っていない）
5. **デフォルトブランチ以外への PR（本文だけの変更を送る`main`等）では、すべての linked issue のクローズを確かめる**: `Fixes #N`が issue を閉じないので、起票者にかかわらず`gh issue view <m> --json state`を確認し、開いていれば`gh issue close <m> --reason completed`で閉じる。手順 4 で報告コメントを付ける issue では、`--comment "Fixed by #<n> (merged into <base>)."`としてクローズに畳み込む
6. **報告する。** 投稿したコメントと閉じた issue
