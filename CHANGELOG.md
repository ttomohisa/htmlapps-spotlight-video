# Spotlight Video changelog

## 1.0.0

First release candidate for the Browser Kitty single-file video editor.

- Show loading status before the controls. In the readable file, enable video selection, playback and the sample as their data arrives. Support cancellation, stalled transfers and a one-time pattern tracker during setup. The self-extractor shows download and unpacking states.
- Paint the first frame before thumbnails and defer the encoder check. Decode the sample in a worker so seeks and playback leave the phone controls responsive. Recover the current frame locally if the worker stops.
- Jump to the next weak frame from the timeline and to the relevant setting from Export. Put a preview action in the tracking notification on phones.
- Use the Browser Kitty template's header palette, typography, margins and icon dimensions on both the landing page and the editor. Include a Windows launcher for the local HTML.
- Follow a dancer through two crossings in the eight-second stage sample. Decode the included clip locally for stills, playback, tracking and export so black device video surfaces cannot blank the timeline and previews.
- Read the stage clip directly from memory and embed its verified decoder binary at build time. Retry once after a transient error, including in the self-extracting HTML.
- Give more weight to distinctive outfit colours in pattern tracking. Show the first tap hint beside the timeline on phones.
- Let phones without WebCodecs open supported videos with the native player and export through a local H.264 encoder. Provide offline alternatives for gzip expansion and source matching.
- Keep the language control in the header only, open Help directly at the instructions and use matching green-and-white video and subject icons in both builds.
- Follow a performer from any frame with local person, face, appearance and motion analysis. Choose pattern-only tracking for other subjects.
- Inspect uncertain intervals, correct frames, retrack an interval and undo edits. Mark jumps, search for returns and specify how to handle an absence.
- Render a moving close-up together with the whole scene. Switch to a solo crop or change aspect, zoom, framing lock, movement speed, stabilization and optional face blur without repeating the main track.
- Adjust the crop directly on the full view, including immediately after switching phone views or changing the aspect ratio.
- Create a short trial or individual H.264 MP4s for multiple performers. Preserve compatible audio and verify encoded results before download. Save and reopen source-bound project JSON.
- Ship Japanese and English, an original example, models, runtime, notices and Help in each offline HTML.
- Test direct file opening, a simulated hosted page, touch, keyboard, local processing and MP4 downloads across browser engines.

See [release notes](docs/releases/v1.0.0.md) and [validation](docs/VALIDATION.md).
