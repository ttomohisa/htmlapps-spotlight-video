# Security and privacy

Security fixes target the latest Spotlight Video on the default branch. Report sensitive problems privately to the repository owner. Include the app version, browser, operating system and reproduction steps with a synthetic example. Do not attach people's footage, project files or face data to a public issue. The Help panel copies only build information.

## Where data goes

- The HTML contains the player code, example, WebAssembly runtime and models. No account, external API, tracking beacon, camera or microphone is needed. The runtime policy uses `connect-src 'none'`. Media, worker and module URLs are local blobs or embedded data. The optional source link opens GitHub only when activated.
- File and drag-and-drop access starts with the user's selection. The app reads local slices, decodes frames, and creates new MP4 or JSON files when requested. It does not change the source. Download handling, local browser caches and storage retention are controlled by the browser and OS.
- Tracking can compare face features within one analysis. Disable face matching in Tracking options or use Pattern only to avoid comparison. Optional blur still runs face detection. Temporary descriptors and visual templates are held in the analysis worker, then discarded by terminating the worker. The app does not create a reusable identity gallery.
- The in-memory edit can contain names, face rectangles, time ranges and subject locations. The same data, current frame, output stem, settings and a source identifier may be written to tab session storage and to a user-saved project. The identifier combines display dimensions, byte length, frame count and a SHA-256 digest of five sampled sections. It helps catch accidental use with a different source. It does not authenticate a file.
- Video bytes, face descriptors and decoded pictures are excluded from edit JSON and browser storage. Language and non-media settings can persist in local storage. Session recovery is best effort, including during browser session restore. Closing the video with the app's close button clears the tab draft. Clear site data and remove downloads on shared devices.
- Review the entire result before sharing. Blur can miss faces or spare the wrong face. A cropped person can remain identifiable by clothing, movement or audio. The overview includes the surrounding scene. Verify permissions and remove audio when appropriate.

## Trust boundary

The readable file can accept a selection while other parts of that same HTML are arriving. Only the original document supplies the decoder, sample and model data. Each part must match the expected order, Base64 alphabet and encoded length. These structural checks detect incomplete delivery. Use the release checksums to verify the integrity of the full file. A cancelled wait cannot open a video or start analysis later. The optional early pattern tracker is unavailable for operations requiring face blur.

The embedded H.264 decoder reads only the bundled silent stage example. Its input comes from the checked asset behind **Try the sample**. Opening a file with the same name, picking a file with the same content or importing an edit cannot route user bytes through that decoder. Its dedicated worker receives the compiled decoder, the prepackaged sample packets and one transferable pixel buffer. A failed worker returns control to the same decoder in the page. Closing the sample terminates the worker and releases its blob URL.

The compatibility path plays the selected local Blob in a separate muted video element and reads frames using a canvas. The bundled software encoder and local gzip and SHA-256 libraries do not require a network connection. A browser lacking AI support can fall back to tracking patterns. This fallback never disables an active face mask.

Use builds from the repository or verify the matching release checksums. A modified HTML file can execute arbitrary scripts. The application requires inline scripts and local blob workers, and WebAssembly compilation is explicitly allowed. Runtime code comes from the build and pinned assets. Editing data is parsed as JSON, mapped to known fields and ranges and rendered as text. Source-bound projects over 128 MiB are rejected. Use trusted inputs and a current browser. Media decoding and very large files can still exhaust resources.

Builds access the npm registry when the dependency cache is cold. Tarballs, repository models, sample assets and bundled licenses have pinned hashes. See [third-party notices](THIRD_PARTY_NOTICES.md) and [the build design](docs/ARCHITECTURE.md). Preview and release automation are independent of the app's runtime.
