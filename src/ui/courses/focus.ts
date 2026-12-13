let keyboard = false;

/** Focuses `target`, showing the ring only to someone who is using the keyboard. */
export function focusFor(target: HTMLElement, preventScroll = true): void {
  const loud = () => target.removeAttribute("data-quiet");
  target.toggleAttribute("data-quiet", !keyboard);
  target.addEventListener("keydown", loud, { once: true });
  target.addEventListener("blur", loud, { once: true });
  target.focus({ preventScroll });
}

/**
 * Puts the keyboard on `selector`, or on the first control, when a navigation dropped the focus.
 * Without this, arrows and Escape stop working after opening a page: `{@attach takeFocus()}`.
 */
export function takeFocus(selector = "") {
  return (node: HTMLElement) => {
    const document = node.ownerDocument;
    const pressed = () => (keyboard = true);
    const pointed = () => (keyboard = false);
    document.addEventListener("keydown", pressed, true);
    document.addEventListener("pointerdown", pointed, true);
    const timer = window.setTimeout(() => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      const wanted = selector ? node.querySelector<HTMLElement>(selector) : null;
      const target = wanted ?? node.querySelector<HTMLElement>("[data-row], a[href], button");
      if (target) focusFor(target, !wanted);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", pressed, true);
      document.removeEventListener("pointerdown", pointed, true);
    };
  };
}
