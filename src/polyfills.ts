// The Mac app's window is WebKit (Safari's engine), which has no requestIdleCallback; the app
// uses it to defer heavy work past the first frames. A short timeout stands in. Android and
// Chrome have the real one, so this does nothing there.
type IdleGlobal = typeof globalThis & {
  requestIdleCallback?: (callback: IdleRequestCallback, options?: IdleRequestOptions) => number;
  cancelIdleCallback?: (handle: number) => void;
};

const g = globalThis as IdleGlobal;

if (typeof g.requestIdleCallback !== 'function') {
  g.requestIdleCallback = (callback) => {
    const start = Date.now();
    return setTimeout(
      () =>
        callback({
          didTimeout: false,
          timeRemaining: () => Math.max(0, 50 - (Date.now() - start)),
        }),
      1,
    ) as unknown as number;
  };
  g.cancelIdleCallback = (handle) => clearTimeout(handle);
}
