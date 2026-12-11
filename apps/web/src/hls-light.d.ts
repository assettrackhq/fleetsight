// The light build of hls.js ships no types of its own; its API is the full build's
// minus alternate audio, subtitles and DRM, none of which a cab camera sends.
declare module 'hls.js/light' {
  export * from 'hls.js';
  export { default } from 'hls.js';
}
