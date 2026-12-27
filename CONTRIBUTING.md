# Contributing to Spotlight Video

Read [AGENTS.md](AGENTS.md), [the product specification](APP_SPEC.md), [architecture](docs/ARCHITECTURE.md) and the repository workflow first.

- Keep the app usable as a single local HTML. No runtime CDN, analytics, telemetry or server-side processing.
- Edit the files under `src/`, never the generated HTML. Keep the embedded favicon and header icon derived from `assets/favicon.svg`.
- Update Japanese, English and Korean strings and Help together. Preserve editing state and focus when changing language, layout or input method.
- Use displayed media coordinates and presentation times. Reuse the common camera for previews and exports. Confirm masks, cuts, audio and cancellation on actual encoded output.
- Guard all asynchronous work against source replacement. Keep raw images and face descriptors out of projects, preferences and logs.
- Pin new dependencies with the existing tooling. Verify provenance, notices and the size report. The in-memory WASM loader adaptation is version-specific.
- Use synthetic or permission-cleared fixtures. Do not commit user footage, exported projects or debugging artifacts.
- Run [validation](docs/VALIDATION.md) and follow [release preparation](docs/RELEASING.md). Document actual checks, unsupported devices and untested behavior in the PR.
