// Minimal SSR build entry -- just needs to exist so `vite build --ssr` has a
// rollup input. The federation plugin emits the SSR container/exposes output
// as additional entries on top of whatever this file does.
export {};
