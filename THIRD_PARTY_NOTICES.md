# Spotlight Video — third-party notices

The application code is MIT licensed. This distribution includes the following
separately licensed materials. The complete license texts are in licenses/ and
in the offline Help panel. The dependency and vendor manifests pin the inputs.

## Mediabunny 1.66.8

Copyright (c) Vanilagy and contributors. Mozilla Public License 2.0.
https://github.com/Vanilagy/mediabunny
Source for the bundled library is available in the npm release, including src/
https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz
The standalone build omits external source map directives. No library logic
is changed. See licenses/mediabunny.txt.

## tinyh264 0.0.7

Erik De Rijcke and h264bsd contributors. Apache License 2.0.
Copyright (C) 2009 The Android Open Source Project.
https://github.com/udevbe/tinyh264
https://github.com/oneam/h264bsd
https://registry.npmjs.org/tinyh264/-/tinyh264-0.0.7.tgz
The build extracts the unmodified WebAssembly decoder from es/TinyH264.js.
Spotlight Video supplies its own memory and decoder bindings for the
included dance clip. See licenses/apache-2.0.txt.

## h264-mp4-encoder 2.0.0

Copyright (c) 2020 Trevor Sundberg. MIT License.
https://github.com/TrevorSundberg/h264-mp4-encoder
The two unmodified WebAssembly binaries in the npm distribution contain
minih264 and runtime code. See licenses/avc.txt for the MIT and CC0 terms,
component sources and patent note. Spotlight Video calls the encoder
directly and passes the encoded samples to Mediabunny for MP4 packaging.

## fflate 0.8.4

Copyright (c) 2026 Arjun Barrett. MIT License.
https://github.com/101arrowz/fflate
The unmodified browser ES module expands embedded gzip data on browsers
without DecompressionStream. See licenses/fflate.txt.

## js-sha256 1.1.0

Copyright (c) 2014-2026 Chen, Yi-Cyuan. MIT License.
https://github.com/emn178/js-sha256
The minified npm build is wrapped in a private module at runtime when
Web Crypto is unavailable. See licenses/sha256.txt.

## ONNX Runtime Web 1.22.0

Copyright (c) Microsoft Corporation. MIT License.
https://github.com/microsoft/onnxruntime/tree/v1.22.0
See licenses/onnxruntime.txt and licenses/ort-notices.txt. The WASM runtime
and loader are embedded from the npm release. The in-memory Emscripten
bootstrap uses a placeholder filename when wasmBinary has already been
provided. This avoids resolving a relative URL against a blob URL.
For offline WebKit compatibility the worker links the Emscripten factory
directly (no module wrapper or pthread entry point), resolves import.meta.url
to the worker location and replaces the loader's dynamic module import with
that factory. Inference is single threaded. The original bundles stay pinned.

## NanoDet person detector

OpenCV Zoo, object_detection_nanodet_2022nov.onnx. Apache License 2.0.
https://github.com/opencv/opencv_zoo/tree/main/models/object_detection_nanodet
https://github.com/RangiLyu/nanodet
The unmodified model is stored as vendor/nanodet.onnx.

## YuNet face detector

Copyright (c) Shiqi Yu. MIT License. See licenses/yunet.txt.
https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet
The unmodified face_detection_yunet_2026may.onnx is stored as vendor/yunet.onnx.

## SFace face representation

OpenCV Zoo, face_recognition_sface_2021dec_int8.onnx. Apache License 2.0.
https://github.com/opencv/opencv_zoo/tree/main/models/face_recognition_sface
The copy in vendor/sface.onnx is the static-graph variant distributed by
https://github.com/ttomohisa/htmlapps-popup-face-check-in
It omits 144 redundant graph input declarations for constant initializers.
The weights, operations and outputs are unchanged. The two Apache models
are covered by licenses/apache-2.0.txt.

## Stage Dance

The silent 3D animation and its poster were rendered for Spotlight Video.
The staging, lighting, costumes and camera were created in Blender. The
three performers use retargeted motion from CMU subject 94, take 01, from
the BVH conversion by Bruce Hahne.

The data used in this project was obtained from mocap.cs.cmu.edu. The
database was created with funding from NSF EIA-0196217.
https://github.com/una-dinosauria/cmu-mocap/blob/09a07f54f3bbb58797325f009282d0b2048a2871/READMEFIRST.txt
https://github.com/una-dinosauria/cmu-mocap/blob/09a07f54f3bbb58797325f009282d0b2048a2871/data/094/94_01.bvh

The characters were adapted from MakeHuman's CC0 base mesh, default rig,
weights and adult character targets. Credits include Manuel Bastioni,
Data Collection AB, Joel Palmius and Jonas Hauquier.
https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data
https://creativecommons.org/publicdomain/zero/1.0/

Only the rendered clip and poster are included in the app.
