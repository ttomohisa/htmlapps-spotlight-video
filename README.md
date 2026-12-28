# Spotlight Video

Turn a wide shot of a rehearsal, performance or game into an MP4 with a moving close-up and a synchronized view of the whole scene.

[日本語](README.ja.md) · [Single HTML file](spotlight-video.html) · [Phone layout](assets/screenshot-mobile.png)

![Spotlight Video tracking the dancer in turquoise, with the full stage and a close-up in the portrait preview](assets/screenshot-en.png)

## Features

- **Full + close-up** stacks the two views in portrait and square videos and places them side by side in landscape. Optional corner marks show the crop on the full view. Switch to **Close-up only** without tracking again.
- **Subject tracking** works forward and backward from a frame you choose. Review uncertain sections, correct individual frames, retrack between manual positions and undo edits.
- **Camera controls** include 9:16, 16:9, 1:1, 1–5× zoom, smooth follow, framing lock, five response speeds and stabilization in 1% increments.
- **Scene changes** support instant jumps and interpolation through short occlusions. Search for a subject's return. During an absence, centre the shot, show the whole scene, hold the camera or cut the interval.
- **Multiple subjects** can each get their own MP4 from a single project. Optional face blur helps obscure other faces in both panels. Always check the result.
- **Output** supports 720p, 1080p, QHD and 4K, two bitrate presets and optional audio. No ads, watermark, payment or imposed time limit.

## How to use

1. Download [spotlight-video.html](spotlight-video.html) and open it in a browser. Select **Try the sample** and tap the dancer in turquoise at the center of the first frame. Follow the crossing and turn in the [eight-second dance clip](assets/stage-dance.mp4). Select **Choose video** to use your footage.
2. Trim the start and end if needed. Find a clear view, then tap the subject's face or clothing in **Original**. Try **Pattern only** for objects or costumes.
3. Select **Review** beside the timeline to visit uncertain sections in sequence. Check off correct sections in the list. Tap or drag to adjust a position. Use **Add** for another subject.
4. In **Framing**, choose the layout, aspect ratio and zoom. On phones, switch between **Original** and **Preview**. You can correct a position directly on the full view in Preview. Check the number of source pixels in the close-up.
5. In **Export**, name the file, choose the quality and **Try first 3 seconds**. Select **Create MP4**, review the completed video and choose **Save MP4**. With **All separately**, save each completed video individually.

**Save project** downloads a `.spotlight.json` file. To continue, choose the same original video and use **Open project**. Download completed MP4s before making further edits, which clear previous results. Open **?** for controls and notes in English or Japanese.

On phones, use **Preview** in the tracking notification to see the result. If Export still needs a subject or a shake analysis, the button beside the explanation takes you to the relevant control.

### While the app loads

In the readable version, choose a video or the sample as soon as the buttons appear. It opens automatically when ready. During tracker setup, **Track now by color and pattern** uses clothing or texture for this run only. Face blur always waits for detection.

If progress stalls, **Reload** appears. The app continues loading if the connection recovers. Save edits and finished videos before reloading, as you will need to select the video again. The self-extracting version opens after the entire file arrives.

## Privacy

Everything runs inside the browser. There are no accounts, uploads or analytics. You can disable face matching under Tracking options. Face descriptors are discarded when analysis finishes.

The browser stores language and settings and may keep a temporary edit in this tab. Saved projects include names, a sampled file identifier, positions and detected face boxes. They contain no footage or face descriptors. See [Security and privacy](SECURITY.md).

## Browser support

**Try the sample** reads a silent 3D performance with a decoder included in the HTML. Original, Preview and the timeline can show the dancers even if the device returns black video frames. Where supported, a worker reads the frames so the controls remain available for pausing and switching views. The formats you can open from your own files depend on your device.

Use a current desktop or phone browser. Start with an H.264 MP4 your device can play. The app opens MP4, MOV and WebM and writes H.264 MP4. Without WebCodecs it can read frames using the browser's video player and encode with the bundled WebAssembly module. If **Export** indicates compatibility mode, try a three-second 720p export first. Seek accuracy, processing time, codecs and audio support vary by device. See [tested environments](docs/VALIDATION.md).

## Limitations

- Overlap, low light, small faces and similar outfits can confuse tracking and masking. Review the whole video and check that you have permission to record and share it.
- Compatible AAC can be copied. Cuts can shift the audio slightly. If the device cannot save the audio, explicitly turn off **Keep audio** for a silent export.
- Upscaling cannot recover missing detail. Long clips and 4K require time and memory. Locking the device or switching apps may interrupt processing. Save your edits and keep the tab visible. Try a shorter clip or a lower resolution if needed.

## Offline use

Both the readable and self-extracting HTML files include the libraries, models and sample. Each works on its own. Some phone file viewers block scripts. Open the HTML in a browser that supports local files. See [offline verification](VERIFY_OFFLINE.md).

On Windows, run [start-local.bat](start-local.bat) from the repository to open the HTML in your default browser. Build first if you downloaded the source ZIP.

## Development

Use PowerShell 7, Git and tar. The first build downloads pinned npm archives.

```powershell
pwsh -NoProfile -File scripts/check-powershell-syntax.ps1
pwsh -NoProfile -File scripts/check-repository.ps1
```

[Specification](APP_SPEC.md) · [Architecture](docs/ARCHITECTURE.md) · [Tests](docs/VALIDATION.md) · [Releases](docs/RELEASING.md)

## License

The application uses the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for separate library and model terms.
