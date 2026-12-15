// Chrome keeps the popup bubble hidden (and throttles its renderer at
// background priority) until the document's `load` event fires. Deferring
// the Preact app import past `load` lets the sized, themed shell appear
// immediately while the UI evaluates at foreground priority.
window.addEventListener(
  'load',
  () => {
    void import('./main');
  },
  { once: true }
);
