# Release workflow / リリース手順

## Maintainers

1. Use a new stable `X.Y.Z` in `app.config.json` with a matching non-empty `docs/releases/vX.Y.Z.md`. Keep the repository owner, name, slug and both build paths accurate. Update the changelog, both READMEs, Help, notices and validation notes.
2. Run the [checks](VALIDATION.md). Refresh screenshots when visible behavior changes. After staging the source, use `python scripts/package-template-source.py` and `python scripts/package-template-source.py --check` to refresh and verify `spotlight-video-source.zip`. The archive includes tracked source assets and excludes itself and generated standalone HTML.
3. Commit the sources, rerun the two PowerShell checks from the committed source and commit the generated `spotlight-video.html`. Verify a local release with `node scripts/package-release.cjs`. Check `release/SHA256SUMS` against both files in that directory.
4. Open a PR against `main`. [Standalone validation](../.github/workflows/build-standalone.yml) and [release validation](../.github/workflows/release.yml) run the common and application tests. Check the actual logs for codec availability. A PR has read-only permissions for release validation. Leave the merge to the owner.
5. For a configured version and matching repository, the main-branch release workflow validates the tested commit and assets before tagging and publishing. It refuses to move existing tags or overwrite a published version. A manual run on main can publish a prepared version. Keep preview and Pages workflows separate.

A missing notes file can skip release-specific checks for a push or PR. An empty note is invalid. The mocked publisher tests exercise retry and immutable-release safeguards. They do not verify repository permissions.

## 日本語

1. `app.config.json` に新しい安定版の番号を指定し、`docs/releases/vX.Y.Z.md` に変更点、検証結果、制約を書きます。両言語のREADME、変更履歴、ヘルプとライセンスを確認します。
2. [検証手順](VALIDATION.md)に従って検査します。実画面の画像を更新し、ソースのステージ後に `python scripts/package-template-source.py` でソースZIPを作り、`--check` で確認します。
3. ソースをコミットし、PowerShellの構文検査とリポジトリ検査を再実行します。生成された `spotlight-video.html` をコミットし、`node scripts/package-release.cjs` で両形式とハッシュを確認します。
4. PRでビルドとブラウザ検査のログを確認します。マージは所有者が行います。正式なタグ付け・公開はマージ後に検証済みのメインブランチを対象として行います。既存のタグや公開済みリリースは上書きしません。
