# Spotlight Video architecture

## Source and build

`src/index.template.html` owns the Browser Kitty header, footer, Help, dialogs, toast, asset API and editor markup. The PowerShell builder inserts the application styles and scripts at explicit markers. The distribution contains no development file references. Edit the sources and run the syntax checks and repository build to refresh all generated HTML files.

| File | Responsibility |
| --- | --- |
| `src/startup.html`, `src/startup.css` | Early status, language preference, reduced motion and recovery in both distributions |
| `src/delivery.js` | Dependency order, payload progress, editor handoff and cancellable waits |
| `src/spotlight.css` | Light desktop editor, single-view phone editor, fixed mobile tabs, reduced motion and expanded view |
| `src/translations.js` | Japanese and English labels, notes, errors, plural counts and keyboard help |
| `src/app.js` | DOM bindings, source lifetime, seek and playback, operations, editing, preferences and downloads |
| `src/project.js` | Immutable snapshots, portable edit validation, intervals, history and naming |
| `src/engine.js` | One factory containing the geometry and media code, also serialized into the export worker |
| `src/geometry.js` | Time-based camera, source-to-view transforms, stabilization, masks, overview and crop renderer |
| `src/media.js` | Container reading, packet timestamps, playback stills, WebCodecs encoder, audio and MP4 verification |
| `src/compatibility.js` | Native video seeks, the decoder for the included sample and the optional WebAssembly H.264 packet encoder |
| `src/tracker.js` | Sampling, appearance matching, neural inference, confidence, camera motion and worker lifecycle |
| `src/export-worker.js` | Offscreen rendering and encoding, progress thumbnails and window fallback |

The scripts share a lexical scope in the page. The general `StandaloneAssets`, `AppToast` and `AppConfirm` interfaces stay available. A classic library wrapped as a blob ES module supplies Mediabunny privately in the window. Workers get source and bytes from the page. They do not fetch imports. The in-memory ONNX loader adaptations are documented in [third-party notices](../THIRD_PARTY_NOTICES.md).

## Progressive startup

The first inline guard runs before the application controller, licence texts and large assets. It fills the shared brand, uses the saved language when available and keeps unbound controls out of the tab order and off screen. The readable version exposes the controls after the small index, poster and controller arrive. The licence texts follow as a template which moves into Help. The packed version needs its full gzip payload first. Its ASCII bootstrap embeds the same guard and styles, measures encoded bytes, then switches to an indeterminate indicator while unpacking.

The build writes one inert Base64 element per remaining asset in dependency order. A short inline marker dispatches `spotlight:part` after each complete element. This forces a parser checkpoint even in Firefox when a transfer pauses between assets. The controller validates the part name, encoded length and character set before exposing it through `StandaloneAssets`. It removes consumed nodes. During transfer, the meter counts committed lengths and the current text nodes' lengths, avoiding repeated copies of a growing multi-megabyte string. Its denominator covers the embedded payload, so the figure can differ slightly from the browser's page progress. No additional requests are made.

The file-opening job waits for the video tools through `avc/simd`. The example also needs the local decoder and `spotlight/demo`. A face scan waits through `spotlight/yunet`, person detection through `spotlight/nanodet` and face matching through `spotlight/sface`. Jobs wait on their own abort signal. A one-run pattern choice changes only the analysis input. A requested mask excludes this shortcut. Changes to a video or a tab never restart the document transfer.

`body[data-starting]` covers initial parsing and the guard. After handoff, `body[data-assets]` moves from `loading` to `ready` or `failed` independently of editor jobs. A 12-second stall exposes Reload, which disappears on further progress. An incomplete document at DOM readiness leaves a recovery message and keeps already available features usable. Reloading with an open source requires confirmation.

## Editor state

The controller owns a single source. Replacement increments `generation`, invalidates pending seeks, capability probes and jobs, disposes media sources, revokes result URLs and clears previews, thumbnails, detections, history and controls. A phase on the body identifies empty, loading, ready, processing, result and error. A cancelled analysis keeps the last committed track. A synchronous manual tap is its own edit, so it survives cancellation. In a batch, each finished MP4 is verified separately. Only fully completed files become downloadable, including when a later encode fails or is cancelled.

Projects refer to a source by displayed dimensions, file size, presentation frame count and a sampled file digest. Restoration validates known fields and timing before replacing the editor. Subject paths and camera data are immutable between edits. Up to 40 history entries share unchanged data. Slider motion records one history action per adjustment. Actual media remains separate. Session and preference storage are optional and can throw in a local file or private tab.

## Coordinates and time

The encoded track can be rotated and its pixels can be non-square. Read the track's display width and height, apply rotation through the video sink and build the preview from the displayed image. Native playback draws the video at its intrinsic displayed orientation. Source pixels, the preview backing canvas and the CSS rectangle may all differ. Pointers use the actual visible rectangle. Position, size, mask and camera data are fractional displayed coordinates independent of device pixel ratio. The preview's overview hit area excludes letterbox bars and maps through the stabilized full rectangle.

All edits are seconds relative to the first video presentation time. Frame stepping uses sorted packet timestamps. The end of a user-selected final frame is the next presentation timestamp or the source end. Intervals are half-open. A gap that cuts time is subtracted from the selected interval before encoding. Each kept span has an output offset shared by video and audio. The trial limits the resulting duration to three seconds.

The preview uses one decoded picture for both views. Seek requests are coalesced, and generation and serial checks reject late stills. Playback prefers native audio and video with a video frame callback and falls back to paced silent decoded canvases if needed. The strip uses a bounded set of centre crops. It is resampled after substantial size changes. The first thumbnail pass runs after the editor has had a chance to paint. A generation check prevents a deferred pass from replacing a newer timeline. The first anchor, an explicit output setting change or a restored project starts the encoder check. Opening the sample alone does not start a video encoder.

Only the sample button can select the embedded H.264 decoder. Some mobile devices supply black pixels for video surfaces without reporting a decode error. The silent dance clip takes a separate path from input through export. Its MP4 contains baseline AVC in presentation order, four-byte NAL lengths and an AVC configuration record containing the sequence and picture parameter sets. The reader attaches these parameters at each keyframe, rewrites length prefixes to Annex B start codes, decodes from a nearby keyframe and converts limited-range BT.709 I420 to RGBA at the display dimensions. It shares one decoder between consumers and retains one converted frame. The clip and poster are hash-checked build inputs. A replacement clip must also pass the pixel and seek checks in `tests/media-roundtrip.browser.cjs`.

On supported browsers, a dedicated worker receives the compiled module and the compressed packets on its first request. A serialized queue gives one consumer at a time access to a transferable RGBA buffer. A refused worker, a failed transfer or a missing reply after four seconds releases the worker and rebuilds the same frame in the page with the same decoder. Cancellation during open terminates the worker immediately. Source disposal terminates it and clears the packet list.

The sample button passes the embedded bytes to a Mediabunny BufferSource. User files always go through a BlobSource, even if their name and bytes match the sample. Opening the sample commits the reader only after it has decoded the first frame. A failed start disposes the reader and retries once on a later task. Cancellation skips the retry. Failed asset loads are removed from the promise cache. When WebAssembly cannot start, the browser's own decoder remains available as a fallback.

For each thumbnail the sample reader prefers an independently decodable frame within that cell's time range. This reduces the work needed to populate the timeline on a phone. Sample playback uses elapsed time and can skip preview paints if the phone falls behind. Seeking, stepping, analysis and export still request specific source indices. Querying decoder support before encoder support also allows some WebKit builds to open the resulting local MP4 and the next user video.

If WebCodecs cannot decode the selected stream or read its first frame, try the local Blob with a separate, muted HTML video element. All consumers of that element share a seek queue so a thumbnail cannot move the playhead or capture an export frame. Select a point inside each indexed sample and wait for the browser to complete the seek. Native playback applies display rotation. Device seek precision varies and inter-frame decoding can make this path slower. Closing a file aborts pending reads and frees both players.

## Analysis

Sample displayed frames at approximately 10 Hz plus manual anchors and jumps. Analyse forward from the chosen anchor. For earlier footage, decode small groups in forward order and send them to the worker in reverse order. Only one frame is in flight to the worker at a time. The worker is terminated after completion, error or cancellation.

Automatic mode uses NanoDet person candidates, patch motion, colour and pattern information. YuNet detects faces. SFace can compare a sufficiently large face with the selected subject during ambiguous matches. Pattern-only mode skips person and identity models. Face blur can request a separate detection pass. Descriptors are never returned to the controller. Stored detections are rectangles with times. A block-motion estimate separates rapid camera movement from the background pan.

At each manual anchor the tracker compares the distribution of colour differences around the tap with a coarse sample of the whole frame. When a distinctive colour is present, the tracker keeps those samples and a sparse set of surrounding texture points. For a tap near the head inside a person box, it can follow a distinctive patch of clothing below the tap and restore the vertical offset using the current person height. This helps when a dancer turns away. A distant, ambiguous person detection needs support from a face or pattern match during a brief overlap. The ordinary RGB patch is retained for neutral colours and colours shared with the background.

If person inference fails while masking is disabled, retry the selected range using the pattern tracker and report the change. Pattern and motion processing can run cooperatively on the page if a worker cannot start. Requests for face blurring require the detector. A failed analysis never turns off a selected mask.

The camera interpolates across uncertain observations when reliable positions are at most 1.65 seconds apart. Both endpoints must meet the same confidence threshold used by the review list. The raw path and review flags remain intact. Manual anchors constrain the path. Retracking replaces only the interval between neighbouring anchors or trim limits. A scene jump breaks smoothing and interpolation. A symmetric window sets the response speed. Framing lock uses a safe zone to reduce camera motion. Stabilization both moves the crop and reserves an edge margin. Detection and tracking are fallible. Low-confidence or absent subjects do not receive a face exemption.

## Rendering and output

A single renderer powers interactive previews, progress thumbnails and source-resolution export. The overview fits the full scene, adding a dimmed background when the aspect differs. Optional brackets project the current close-up into that fitted rectangle. Blur is applied to the working source before drawing either panel. The original editor view remains available for corrections.

Exports use an OffscreenCanvas worker if supported. WebKit on a file URL uses the original File in the page because cloned files can fail inside a worker. A wake lock is requested where available. Browsers can still suspend or terminate a tab. Cancellation terminates an export worker or cancels the active in-page output.

Mediabunny drives H.264 via WebCodecs where supported. Otherwise the app loads a pinned local h264-mp4-encoder WebAssembly module (SIMD or scalar) in the window. It supplies RGBA frames to its native encoder, constructs an AVC configuration record from the SPS and PPS and hands each encoded packet to Mediabunny. Frames follow the same original presentation times and variable durations on both paths. The phone remains responsive to cancellation between frames.

Some devices accept a codec query and then reject the real encoder configuration. If the window encoder fails before its first packet, discard that output and try the local encoder once. Remember the failed configuration for the current source, so a batch can reuse the fallback and another resolution can still use WebCodecs. Cancellation and errors after a successful packet do not trigger this retry.

Compatible AAC packets are selected by centre time, rebased per kept interval and copied. Other supported audio can be decoded, trimmed and encoded as AAC. An unsupported audio plan requires explicitly turning off audio. A seekable stream target stores two-MiB Blob chunks, including MP4 header patches. The completed Blob is reopened to check displayed dimensions, duration, packet count and the expected audio track. The user chooses when to download it. Long projects, encoder queues and finished Blobs still consume resources.

## Distribution and trust

The tinyh264 npm release wraps its WebAssembly binary in a JavaScript data URL. The builder extracts the binary and checks its SHA-256 against `extractInlineWasmSha256` after verifying the original tarball. The sample decoder is stored uncompressed and instantiated directly from the embedded bytes. It requires no additional module import or decompression during editor startup. The memory and function bindings in `createDemoDecoder` are specific to tinyh264 0.0.7. Check the imports, export symbols and frame comparisons before accepting a new binary.

If DecompressionStream is absent or rejects gzip, use the uncompressed embedded fflate module. The self-extracting bootstrap includes its own copy to open the application. If Web Crypto is unavailable, a scoped js-sha256 module calculates the same sampled file identifier so edits can be reopened across environments.

The builder verifies npm tarballs against `dependencies.lock.json`, local assets against `vendor/assets.json` and license texts against `src/app-info.json`. It emits the readable HTML, an identical root copy and a gzip self-extractor. The extractor stores the Base64 payload in an inert HTML element to avoid parsing a multi-megabyte script in WebKit. Both variants carry the canonical favicon, build information, source link and licenses. The build rejects an HTML above 25 MiB. The app uses a CSP with `connect-src 'none'`, inline scripts and local blobs for workers and media, plus WebAssembly compilation. See [privacy and safety](../SECURITY.md) and [verification](VALIDATION.md).
