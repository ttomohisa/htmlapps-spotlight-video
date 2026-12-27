# Spotlight Video validation

## Reproduce the automated checks

Use PowerShell 7, tar, Git, Node.js 24 and Python 3. The Windows CI also parses the PowerShell files with Windows PowerShell. The build uses the SHA-256-locked npm archives. Install browser tooling separately from the application.

```powershell
pwsh -NoProfile -File scripts/check-powershell-syntax.ps1
pwsh -NoProfile -File scripts/check-repository.ps1
node --test tests/release.test.cjs tests/webrtc-scan-guide.test.mjs tests/webrtc-camera.test.mjs tests/webrtc-lifecycle.test.mjs tests/component-contracts.test.cjs tests/preview-cleanup.test.cjs tests/preview-browser.test.cjs
npm install --no-save --no-package-lock --ignore-scripts --no-audit --no-fund playwright@1.58.2
npx playwright install chromium firefox webkit
foreach ($engine in @('chromium','firefox','webkit')) {
  $env:BK_BROWSER = $engine
  foreach ($case in @('starter-layout','starter-behavior','components')) {
    node "tests/$case.browser.cjs"
    if ($LASTEXITCODE) { throw "$engine failed $case" }
  }
}
python scripts/package-template-source.py --check
node scripts/package-release.cjs
```

Browser OS libraries and codecs must also be installed. Read the log lines for the actual media path exercised. A browser without the necessary H.264 implementation is expected to show guidance and disable unsupported work. That branch alone does not verify an encode.

The entry point `tests/component-contracts.test.cjs` includes `tests/spotlight.test.cjs` in both workflows. The two browser entry points retain their filenames for CI and exercise Spotlight Video directly. Run `node scripts/capture-screenshots.cjs` to refresh the README images from the built example with Japanese fonts available. The screenshot process performs normal edits and leaves the app UI unchanged.

For additional media coverage, install FFmpeg 7 with libx264 and FFprobe and run `node tests/media-roundtrip.browser.cjs`. This optional local test generates two temporary files from the original stage video and a test tone. It verifies variable-rate scrubbing, retention of a completed batch member after cancellation, portrait orientation, cuts, audio timing and the downloaded AVC files. It cleans up its own temporary directory.

## Local checks for 1.0.0

The development environment used Linux, Node.js 24.22.3, PowerShell 7.4.19 and Playwright 1.58.2 with Chromium 145, Firefox 146 and WebKit 26.0. Browser tests use simulated viewports, mouse, keyboard and touch events. WebKit here is the Linux build.

- Direct local file access for both HTML variants. Japanese and English layout and Help, manual and automatic clipboard paths, scrolling to the license text, matching icons, footer and focus restoration. Widths include 320, 390, 820, 821 and 1360 CSS pixels and 740 × 360 landscape.
- Check that Help opens directly at the instructions and that only the header switches language. A saved, unsupported language must open in Japanese by default.
- At 390 × 844, remove VideoDecoder, VideoFrame, VideoEncoder, DecompressionStream, Web Crypto's digest service and Worker before loading. Exercise native frame reads, subject tracking, source hashing against Node's SHA-256 result, the offline H.264 encoder and the self-extracting bootstrap. An engine without native H.264 playback must show format guidance after selection. Chromium must complete the export.
- In mobile-sized Chromium, make gzip, digest and decoder checks reject at runtime, and let the video encoder report support but refuse configuration. Start the self-extracting app and save three-frame MP4s twice at 720p and once at 1080p. Verify that each distinct configuration tries the platform encoder just once.
- Switch a hidden phone preview back into view. Measure the overview target immediately, before a resize notification, including a ratio change while hidden. The target must match the fitted video and exclude the letterbox area.
- Real H.264 sample read, playback, frame steps, tracking through crossings, manual correction, review, jump, absence cut, undo, redo, cancellation, batch export, replacing a source, mismatched project rejection, project restore and denied storage.
- Saved files checked by a separate MP4 box reader. A three-second 720 × 720 trial has 90 AVC frames. Batch export ending on zero-based frame 12 produces two 13-frame files with different names. The tests check a user-edited filename and native playback metadata where supported.
- The application workflow exercises automatic ONNX tracking in Chromium and pattern-only tracking in the other engines. Models and sample are embedded. Tests block requests on file URLs. A separate intercepted HTTPS page permits one initial document and checks no other HTTP requests. WebKit blocks HTTP(S) via routing because its offline flag can also block local blobs.
- Project, confidence, jump, gap, interpolation and camera unit tests include 432 combinations of input dimensions, output resolution, ratio, layout and zoom. Common component and mocked release tests remain enabled.

## Additional media checks

Local exploratory runs used the actual Chromium editor and separately inspected downloads with FFprobe. They used the original example or generated variations unless otherwise noted. Large working fixtures and third-party footage are excluded from this repository.

| Input and edit | Observed output |
| --- | --- |
| Original 1920 × 1080 cat stage, automatic tracking, stacked overview with corner marks | 1080 × 1920, 240 frames in 8 s, silent |
| Synthetic 3840 × 2160 at 60 fps, high bitrate | 3840 × 2160, 60 frames in 1 s |
| Variable rate with 200 frames over 8 s, AAC | 1440 × 2560, 200 frames, 8 s on both tracks |
| Same variable-rate input, cancelled during the second subject | The completed first video remained downloadable with 200 frames and 8 s of AAC |
| 90-degree MOV rotation tag, 960 × 540 encoded | 540 × 960 displayed, 720 × 1280 export, 240 frames and AAC |
| Variable-rate portrait MOV, first 100 frames with 12 removed | 88 frames, 4.266667 s of video, 4.272000 s of AAC |
| H.264 and AAC with video and audio WebCodecs disabled in Chromium, 390 × 844 | Both the 200-frame batch cancellation and the 88-frame portrait MOV edit produced the same counts and track durations as normal mode. FFmpeg decoded the downloads. |
| Audio test with a trimmed range and three cuts | 134 frames, 4.466667 s of video and 4.457333 s of AAC |
| Two-second VP9 and Opus WebM without an AAC encoder | Warned and required explicit audio opt-out, then exported 60 silent AVC frames |
| 18,000-frame H.264 and AAC file, seek to frame index 13,453 and trim | 30 frames, 1 s, 720 × 1280 with AAC |
| Same 10-minute synthetic input, manual position, entire interval exported | 720 × 1280, 18,000 AVC frames, 601.580208 s on both video and AAC tracks, 377,312,094 bytes |
| Six-second excerpt of [OpenVINO test footage](https://storage.openvinotoolkit.org/data/test_data/videos/face-demographics-walking.mp4), two people walking | 1280 × 720, 72 frames. A sampled frame showed a blurred bystander. Some frames had no face detection. |

With the variable-rate fixture, the mouse and touch timeline checks reached presentation indices 10, 80 and 178 at 12.7%, 50.2% and 91% of the timeline in all three engines. The midpoint is important because a frame-number slider would seek to index 100.

The long export used the browser's rendering worker with other tests running at the same time. It took about 9 minutes 27 seconds in this environment. This exercised full-length encoding and AAC packet copying. Full-length neural tracking, physical phones and background survival require separate measurement. Matching track durations do not prove lip sync at every cut.

Check saved files independently with the following command. Compare track counts, rotation, frame count, presentation times and audible synchronization with the selected input ranges.

```sh
ffprobe -v error -show_entries stream=codec_name,width,height,duration,nb_frames,avg_frame_rate -of json output.mp4
```

## Remaining device and accuracy checks

- Test real iPhone Safari and Android Chrome file selection, local HTML opening, memory pressure, thermal limits, screen lock, tab suspension and downloads. Test physical Windows and macOS devices and representative hardware encoders.
- Review permission-cleared long recordings of dancers in similar clothing, occlusions, exits, lighting changes, distant faces and scene changes. Measure mistaken identity time, missed uncertainty flags and manual fixes per minute. The small sample checks do not establish an accuracy rate or parity with a native competitor.
- H.264, HEVC input, AAC encoding and 4K support vary with browser, operating system, device and current resources. No support guarantee is implied by a single successful export. Verify the whole video before sharing, including masking and sound.
