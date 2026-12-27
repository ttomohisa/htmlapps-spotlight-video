Spotlight Video 1.0.0

ブラウザで主役を追尾し、全景とアップを組み合わせたMP4を作ります。

1. 配布版の spotlight-video.html を保存し、対応ブラウザで開きます。
2. 「サンプルで試す」から緑の衣装の猫をタップします。
3. 「要確認」をチェックし、「構図」で倍率と枠を調整します。
4. 「書き出し」で3秒の試し書き出しを確認し、MP4を作成して保存します。

編集の再開には「編集を保存」で作るJSONと元動画の両方が必要です。
処理中は画面を開いたままにしてください。共有前に追尾と顔ぼかしを確認してください。
手順と動作条件は README.ja.md をご覧ください。

Open the downloaded spotlight-video.html in a browser with WebCodecs.
Choose Try the sample, tap the cat in green, check Review, then use Framing
and Export. Save the MP4 before editing further. Keep both the original video
and your saved project JSON for later. See README.md and VERIFY_OFFLINE.md.

The source archive contains development files. Run the PowerShell checks in
README.md to build both variants from source. The first build needs network
access for pinned npm packages. A built HTML works by itself.
