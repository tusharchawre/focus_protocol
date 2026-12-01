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

// The Mac window: feel like a Mac app, not a web page. Buttons show the pointer, labels don't
// highlight when dragged across (inputs and selectable text still do), and scrollbars are slim.
if (typeof document !== 'undefined' && !document.getElementById('fp-mac-css')) {
  const style = document.createElement('style');
  style.id = 'fp-mac-css';
  style.textContent = `
    body { user-select: none; -webkit-user-select: none; -webkit-font-smoothing: antialiased; }
    input, textarea, [contenteditable], [data-selectable], [style*="user-select: text"] {
      user-select: text; -webkit-user-select: text;
    }
    [role="button"], [role="tab"], [role="link"], [role="switch"], [role="checkbox"], [tabindex="0"], a, button {
      cursor: pointer;
    }
    [aria-disabled="true"] { cursor: default; }
    [data-fp-hover]:hover { background-color: #1F1F1F; }
    ::-webkit-scrollbar { width: 8px; height: 8px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: transparent; border-radius: 4px; }
    *:hover::-webkit-scrollbar-thumb { background: #2A2A2A; }
    ::-webkit-scrollbar-thumb:hover { background: #444444; }
    *:focus { outline: none; }
    *:focus-visible { outline: 2px solid #5B9BF5; outline-offset: 2px; }
  `;
  document.head.appendChild(style);
}
