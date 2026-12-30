import { vi } from "vitest";

/** Deliberately allow an already queued callback after disconnect. */
export function inspectionViewport() {
  const callbacks = new Map<Element, (ratio: number) => void>();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(node: Element) {
      callbacks.set(node, (ratio) => this.callback(
        [{ isIntersecting: ratio > 0, intersectionRatio: ratio } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      ));
    }
    unobserve() {}
    disconnect() {}
  });
  return (node: Element, ratio = 1) => {
    const callback = callbacks.get(node);
    if (!callback) throw new Error("No observer for this element");
    callback(ratio);
  };
}
