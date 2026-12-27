// The builder inserts the geometry and media functions here once. Use the
// exact same source for main-thread previews and worker-based MP4 creation.
function sharedEngine() {
  'use strict';
  /* SPOTLIGHT CORE */
  return {
    clamp, lerp, EPS, times, asIs, byTime, lowerBound, nearest, sample, gapAt,
    outputSize, panels, cropFor, keptSpans, bridge, reviewRanges, buildCamera, fitRect, guideRect, overviewRect,
    canvasSize, newCanvas, facesAt, bystanders, renderer, fitDimensions, giveTime,
    abortIf, readStill, openMedia, frameSink, frameIndex, frameAfter, spanFrames, videoConfig, supportsMP4,
    spanDuration, encodeSubject
  };
}
const {
  clamp, EPS, times, asIs, byTime, lowerBound, nearest, gapAt, outputSize, cropFor, keptSpans,
  reviewRanges, buildCamera, canvasSize, newCanvas, renderer, fitDimensions, overviewRect, giveTime,
  abortIf, readStill, openMedia, frameSink, frameIndex, frameAfter, videoConfig, supportsMP4, spanDuration, encodeSubject
}=sharedEngine();
