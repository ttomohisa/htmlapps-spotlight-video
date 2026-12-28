# Spotlight Video 1.0.0

Create a close-up and an optional synchronized view of the whole performance from one local video. The first-run example should demonstrate why seeing both views matters when performers cross. Follow the [Browser Kitty guide](https://github.com/ttomohisa/browser-kitty-apps/blob/main/standards/BROWSER_KITTY_GUIDE.md).

## Product scope

- Show the name and an accessible loading state before presenting any controls. In the readable file, let the user select a video or sample and open Help while the rest of the same document is arriving. Unlock local playback, the sample and detection in dependency order. The self-extracting file shows progress before unpacking. Both variants offer recovery for interrupted loads.
- During a wait, indicate what is being prepared. Show a percentage only when data can be measured. An early selection should proceed automatically when ready and stay cancelled after cancellation. Offer optional one-time pattern tracking while the full tracker loads. Never bypass face blur.
- A single light-theme HTML file contains the app, Japanese and English, models, runtime, Help, licenses and original silent example. The editor runs without an account, server, external font, tracking, runtime CDN, watermark, subscription or imposed video duration limit.
- Desktop shows the original beside the output preview. At 820 CSS px and below, use an original/preview switch and three bottom destinations for subject, framing and export. Keep transport and timeline next to the visible image. Offer a phone file picker fallback, desktop drop zone, visible keyboard focus, reduced motion, undo and accessible dialogs.
- Input is one MP4, MOV or WebM at a time, subject to the browser's codecs. Prefer H.264 MP4 with AAC. Use the primary video and audio tracks. Try WebCodecs and then native video playback before rejecting the actual file. Support loading embedded assets and checking the original even without DecompressionStream or Web Crypto. Automatic person tracking needs WebAssembly SIMD and a worker. Embedded viewers can block scripts.
- Preserve the Browser Kitty template's shared palette, header geometry, type and control order in the landing page and editor. Put the EN/JA switch only in the header. Ignore unsupported saved languages. Start Help with basic operations. Use the same green-and-white video and subject SVG for the app, favicon and self-extractor.
- Include an eight-second, silent 3D dance performance. The full scene, close-up, timeline, tracking and saved MP4 must show the same performance even when the browser's video decoder supplies black pictures. Do not select the bundled sample decoder based on a user file's name or project metadata.

## Editing contract

1. Choose a local file or open the built-in example. Show displayed dimensions, duration and average frame rate. Index real presentation times, including variable frame rates. Scrub the time axis, step by individual frame, preview at different rates, mute playback and trim with an inclusive final frame.
2. Tap a clear view of a subject at any time to analyse in both directions. Default analysis uses person detection, motion, a visual patch, clothing appearance and, when enabled and possible, face comparison. Provide a pattern-only option. Show progress, preview the current frame and support cancellation. Manual-only position selection must remain possible.
3. Mark uncertain intervals on the timeline and in a review list only when present. Jump to a weak frame, check an interval, tap or drag to correct the subject, undo or redo, and retrack up to neighbouring manual anchors. An explicit command reanalyses the full selection. A manual fix must not silently erase other manual positions.
4. Store independent paths and controls for up to 64 named subjects. Bridge short occlusions without hiding confidence warnings. A jump cut stops interpolation across the marked time. Mark the start and end of an absence manually, or seek a return candidate. During absence, centre the view, show the whole scene, hold position or remove that interval from both video and audio.
5. Choose a close-up alone or pair it with the overview, stacked for 9:16 and 1:1 and side by side for 16:9. The default full view shows optional corner marks indicating the current crop. Tapping or dragging inside the fitted overview updates the close-up. Ignore any letterbox padding. Preserve tracking across framing and quality changes.
6. Support 1–5× zoom in 0.05 increments, smooth follow or framing lock, five response speeds and background-motion stabilization in 1% increments. Show the source crop's pixel dimensions and flag enlargement. Optional face masking applies to both panels. No guarantee of identity, tracking or anonymization.
7. Save the edit as a source-bound `.spotlight.json` file and reopen it with the original video. Reject mismatched, malformed or over-128-MiB edit files before changing state. Persist language and settings when possible. Keep a best-effort draft in the tab. Neither edit JSON nor browser storage may contain video, photos or face descriptors. Document stored names, sampled source identifier and face rectangles.

## Export contract

- Let the user edit the name and sanitize path separators, unsafe characters, device names, excessive length and extensions. Use a separate test suffix and distinguish batch entries even for duplicate names.
- Write H.264 MP4 using 720, 1080, 1440 or 2160 pixels on the shorter edge. Select standard or high bitrate. Check encoder support for the actual dimensions and rate. Offer a trial of the first three retained seconds and a separate full export.
- When H.264 encoding through WebCodecs is unavailable, use the bundled WebAssembly encoder with the same MP4 muxer and timing checks. Indicate compatibility mode on the Export tab. Do not depend on live screen recording.
- Use original-resolution decoded frames for output. Preserve presentation timing. Copy compatible AAC packets with boundary rounding, or transcode supported audio to AAC. If audio cannot be saved, require explicit silent export. Playback mute and export audio are independent.
- Only offer verified MP4s. Open a single result for replay and download. For a batch, list separate downloads, distinguish failures and retain completed files if a later export is cancelled. Revoke obsolete URLs after edits and source changes.
- Processing is local and cancellable. Use a separate rendering worker where available, with a window fallback and best-effort screen wake lock. Suspension or process eviction may interrupt work. A restored edit can restart an export. Incomplete encodes cannot be resumed.

## State transitions

Document loading is independent of the editing phase. The first view shows only the brand and loading status. Once the controls are labelled and bound, the app can be empty or editing while data continues to arrive. An interrupted transfer must leave already usable features and edits intact. Offer a manual reload after 12 seconds without progress, with confirmation when a video is open.

| From | Operation | Outcome |
| --- | --- | --- |
| Empty | Select a source | Loading, then ready or recoverable error |
| Ready or result | Request tracking or encoding | Processing, then ready, result or recoverable error |
| Processing | Cancel | Preserve the last committed edit and any independently completed outputs |
| Result | Edit the camera or timeline | Ready with stale output cleared |
| Error | Dismiss or retry | Ready if a source exists, otherwise empty |
| Any open edit | Confirm close or replacement | Empty, then loading if another source was selected |

Each source change invalidates outstanding jobs, player callbacks, seeks, thumbnails and encoder probes. Playback, stills, review, masks, bracket placement and export must share displayed, rotation-corrected fractional coordinates. Validate against the actual visible canvas rectangle regardless of pixel density.

## Acceptance

- Pause delivery of the readable HTML at 2%, 8%, 26% and 80%. Check visible labels, help, cancellation, early video use and the sample before completion. Test the packed loader and interrupted documents. On phones, keep the next export action clear of the bottom bar. The timeline review shortcut should visit weak frames in sequence and wrap to the first.
- Show the first picture before reading thumbnails. Let the user pause and switch mobile views while the sample decodes. Keep opening cancellable and preserve the exact frame when the decoder worker fails. Defer the first video encoder check until an edit or output setting needs it.
- Keep the two distribution files below 25 MiB. The root `spotlight-video.html` is byte-identical to `dist/index.html`. The self-extractor recreates the same document and uses the same canonical SVG. Preserve version, build timestamp, source link, notices and clipboard fallback.
- Test direct file access, a single-document HTTPS scenario and blocked storage. No post-load HTTP(S) requests are allowed in the core workflow. Enforce `connect-src 'none'`.
- Check 320, 390, 820, 821 and 1360 CSS pixels and short landscape, keyboard and touch, language changes during editing, empty and corrupt input, cancellation, history, corrected tracking, output contents, edited filenames and project recovery. Run all three browser engines. Report physical-device and precision limits separately.
- Follow [the validation plan](docs/VALIDATION.md) and [release procedure](docs/RELEASING.md).
