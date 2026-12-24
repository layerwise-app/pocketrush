// Layerwise Analytics: published apps load a tracker that records pageviews
// and sends custom events with `window.layerwise.track()`. The tracker never
// runs in the local preview or on the server, so app behavior must not depend
// on it.

/**
 * At most 10 properties per event. Keys are 1-40 characters of letters,
 * digits, `_`, `.`, or `-`. Strings are at most 200 characters. Events that
 * break a limit are dropped.
 */
export type AnalyticsEventProps = Record<string, string | number | boolean>;

declare global {
  interface Window {
    /** Set by the Layerwise tracker on the published site; call it with `?.`. */
    layerwise?: {
      /** Sends a custom event. `name` is 1-64 characters, like `signup_completed`. */
      track(name: string, props?: AnalyticsEventProps): void;
      /** Calls queued before the tracker loads; it sends them when it starts. */
      q?: unknown[][];
    };
  }
}

/** Sends a custom event, queueing it until the tracker loads. */
export function track(name: string, props?: AnalyticsEventProps): void {
  if (typeof window === 'undefined') return;
  window.layerwise ??= {
    q: [],
    track(...args) {
      this.q?.push(args);
    }
  };
  window.layerwise.track(name, props);
}
