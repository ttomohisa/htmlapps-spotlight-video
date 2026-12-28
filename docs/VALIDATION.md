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

Browser OS libraries must also be installed. The built-in sample has its own decoder and must open even when the browser lacks H.264 support. The separate file-picker test allows a format warning only on hosts that cannot play the original file. Check the log for a completed encode and download.

The entry point `tests/component-contracts.test.cjs` includes `tests/spotlight.test.cjs` in both workflows. The two browser entry points retain their filenames for CI and exercise Spotlight Video directly. Run `node scripts/capture-screenshots.cjs` to refresh the README images from the built example with Japanese fonts available. The screenshot process performs normal edits and leaves the app UI unchanged.

For additional media coverage, install FFmpeg 7 with libx264 and FFprobe and run `node tests/media-roundtrip.browser.cjs`. This optional local test generates two temporary files from the original stage video and a test tone. It verifies variable-rate scrubbing, retention of a completed batch member after cancellation, portrait orientation, cuts, audio timing and the downloaded AVC files. It cleans up its own temporary directory.

## Browser Kitty checks

The review uses the [Browser Kitty Guide](https://github.com/ttomohisa/browser-kitty-apps/blob/b71886048da48dbdbe10b6188b4472317597669f/standards/BROWSER_KITTY_GUIDE.md) and the [shared app template](https://github.com/ttomohisa/htmlapps-template/blob/747ec88990a87a3f5078ad6874ca00a47622f651/src/index.template.html). The template supplies the header colours, dimensions and spacing. The guide defines the placement and behaviour of the controls.

| Guide sections | Checks |
| --- | --- |
| 5, 6, 26 | Compare the computed header styles and positions with the template at widths 320, 390, 414, 520, 521, 680, 740, 820, 821 and 1360. Check the warm grey background, dark text, icon radius, heading size, EN/JA and Help order, 44 px targets and 820 px footer boundary. Check the brand and favicon against the same SVG in both variants. |
| 7–10, 13–18, 36 | Open the sample without selecting a file. Seek on the timeline and tap a subject in Original. Check that a new source cannot silently replace an unsaved edit. Review uncertain points, undo and redo a correction, cancel processing and reopen a saved project. |
| 20–23 | Check keyboard operation, focus return, Japanese and English, licence scrolling, version copying and the manual fallback. Inspect the model, example and library notices in Help. |
| 3, 4, 24–28, 30, 38, 47 | Open the HTML offline, block post-load requests, check the CSP, embedded models, WebAssembly, screenshots, notices, version, source archive and byte-identical readable output. The Windows launcher opens an existing local build without a web server. |

### Slow and interrupted startup

`tests/starter-behavior.browser.cjs` runs `tests/startup.browser.cjs` in all three engines. To isolate these checks, build first and run `node tests/startup.browser.cjs` with the corresponding `BK_BROWSER`. A loopback server writes the single document in controlled increments. The tests intercept no media or asset requests and assert that the only HTTP request is the navigation.

1. Pause at 70,000 bytes and check the brand, loading state and absence of unlabelled actions. Advance the wall clock to test the 12-second recovery action. At 2% of the readable file, check the poster, video picker, language switch and Help. Cancel an early sample request.
2. At 8%, check video support and open a queued user file in Chromium. At 26%, use the sample while the page is still loading. At 80%, check the measured payload percentage, pattern shortcut, unchanged tracker preference, preview and reload confirmation. Complete the document and check that the edit survives.
3. In another transfer, queue the sample early and allow it to open without a second tap. Interrupt a face scan before the detector arrives. Check that the mask remains off, that the video is available and that the reload action has focus. Test a saved English preference in the packed loader and recovery from three truncated documents.
4. With a completed file, activate Review by keyboard and check that it moves to the weakest frames and wraps. Verify shortcuts to the subject, shake control and trim range, plus the next export action above the mobile navigation in both languages.

### Android black-screen regression

1. In Chromium, emulate a Pixel 7 using a 414 × 786 viewport and a 2.2 device scale factor. Load one HTTPS document and go offline. `tests/black-video.cjs` makes every video element or VideoFrame drawn onto a canvas produce black pixels without throwing. This reproduces the reported symptom on the previous build. The exact failure on the physical phone remains unconfirmed.
2. `tests/starter-behavior.browser.cjs` samples brightness and colour in the original, close-up and each timeline cell on load, during playback, at frame 68 (00:02.26), and after seeking away and back. Switch from Original to Preview during playback and pause. Compare both pictures with a fresh seek to the same frame. Check that both tracking modes follow the turquoise costume through both crossings. Test the native player separately by opening a local MP4 after exporting the sample.
3. `tests/media-roundtrip.browser.cjs` compares 12 forward and backward sample reads to FFmpeg with the black video simulation active. It then decodes all 90 frames of the downloaded 720 × 1280 trial. Compare each overview to its input and check both light and dark areas in every close-up.
4. In all three browser engines, open the self-extracting HTML with storage blocked. Validate the embedded decoder binary. Close the sample and reopen it with the first decoder load deliberately rejected and device video surfaces blacked out. Verify a second start, zero device video draws, and visible pictures and thumbnails at 00:02.26. Unit tests cover a failed first frame, two consecutive failures and cancellation during the first attempt.
5. In the Chromium black-frame test, withhold the first worker reply, cancel opening and start again. Verify that the worker returns pixels and no video encoder was queried for first paint. After tracking, drop a frame reply after buffer transfer and compare both views at 00:02.26 with the original worker output.
6. To check responsiveness, reduce Chromium CPU speed to one quarter and stream the gzipped HTML at 8 Mbps over loopback. Queue the sample, start playback, switch between Original and Preview twice, then pause before the download completes. Verify that playback stays paused as the remaining data arrives. Device performance varies.

### Tracking the dancers

In the first frame, tap the turquoise, rose and amber costumes at normalized positions (0.50, 0.525), (0.215, 0.48) and (0.765, 0.49). At about 6.2 seconds the dancer in rose passes behind the dancer in turquoise. Confirm that the close-up stays on the left even when an unrelated costume on the right looks similar. A brief overlap should remain available for review. Use a manual position or a scene jump to override the camera.

As a separate development check in mobile-sized Chromium, select each face at (0.506, 0.334), (0.213, 0.344) and (0.766, 0.339). For the three uncorrected tracks, the head centres projected by the 3D camera stayed inside the predicted close-up at all 240 frame times. This measures framing on this animation only. A dancer may still be partly hidden by another person.

## Local checks for 1.0.0

The development environment used Linux, Node.js 24.22.3, PowerShell 7.4.19 and Playwright 1.58.2 with Chromium 145, Firefox 146 and WebKit 26.0. Browser tests use simulated viewports, mouse, keyboard and touch events. WebKit here is the Linux build.

- Direct local file access for both HTML variants. Japanese and English layout and Help, manual and automatic clipboard paths, scrolling to the license text, matching icons, footer and focus restoration. Widths include 320, 390, 820, 821 and 1360 CSS pixels and 740 × 360 landscape.
- Stage Dance uses 240 distinct rendered frames at 30 fps. The 3,072,978-byte embedded MP4 has one 960 × 540 constrained baseline AVC track with BT.709 colour, no B-frames and a keyframe every 0.5 seconds. Check the SHA-256 against `vendor/assets.json` when replacing it.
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
| Stage Dance, 3 tracked costumes, stacked layout, 1.30× zoom and corner marks, reloaded from the readable HTML into the self-extracting HTML with black video surfaces simulated | 3 separate 1080 × 1920 AVC files, each silent, 240 distinct frames at 30 fps over 8 s. The rose track has two additional position anchors at frames 48 and 183. The other two tracks use only the first tap. |
| Earlier development fixture (1920 × 1080 animated cats), automatic tracking, stacked overview with corner marks | 1080 × 1920, 240 frames in 8 s, silent |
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

For Stage Dance, a local comparison decoded the three downloads in FFmpeg and checked every presentation time against the source. It scaled each output to 270 × 480 and compared the top 152 rows to the full source and the lower 328 rows to the crop calculated from the saved project. Across 720 output frames the largest frame-mean absolute RGB differences were 6.26 for the overview and 5.13 for the close-up on a scale from 0 to 255. These checks cover blank pictures and incorrect crops. They cannot establish identity in an occlusion.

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
