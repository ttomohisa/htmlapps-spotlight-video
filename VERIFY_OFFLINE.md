# Verify Spotlight Video offline

## Local file

1. Download either `spotlight-video.html` or `spotlight-video.self-extract.html`. For a release, verify the matching entry in `SHA256SUMS`. Put the HTML alone in a new directory. Disconnect the network and open the file in a browser. Allow a moment for the self-extractor.
2. Open Help, check version and bundled licenses, then close it with Escape. Choose **Try the sample**. Check every thumbnail, play the dance, pause and seek to 00:02.26. Verify that Original and Preview both show the stage. Step backward and forward to confirm that the picture updates. Return to the start and tap the dancer in turquoise. Confirm that the crop follows the dancer through the crossing and any uncertain intervals appear in amber.
3. Step one frame, adjust the position, undo, switch languages and change the framing. In Full + close-up, tap the preview's full panel. Verify that the close-up moves with it. Try turning the corner marks off.
4. Select 720p and **Try first 3 seconds**. Devices without WebCodecs may show a compatibility note and take longer. Play the saved MP4 in an independent player. The example is intentionally silent. For sound, use a local video you can share with AAC and check the Keep audio setting.
5. Save a project and close the video. Reopen the same source, load the saved JSON and check both the positions and output settings. A different source must be rejected without replacing edits.
6. Repeat with the other standalone variant. A file viewer that strips JavaScript cannot run the app. Local storage may be unavailable on a file URL, so keep your exported JSON.

## Hosted HTML

Use a clean browser context with no extensions or cached files. In the Network panel, record requests before navigation. Load the HTML once. For a hosted build there should be one document response and no requests to obtain scripts, fonts, media, models, WebAssembly or analytics. After loading, block HTTP and HTTPS. Repeat the sample, review and export steps without clicking the optional GitHub source link. Local `blob:` and `data:` resources stay within the browser.

The developer tools' Offline setting can block access to local blobs in some WebKit builds. Blocking HTTP(S) separately preserves local file access. JavaScript in the app cannot bypass a browser that blocks local files or decoders.

## Automated checks

[Validation](docs/VALIDATION.md) covers direct file URLs, an intercepted HTTPS document served from a subdirectory, network request logging, unsupported codec messages and disabled storage. No production site is needed to run the tests.
