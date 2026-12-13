import { setIcon } from "obsidian";

/** Puts the Obsidian icon `name` into an element: `{@attach icon("x")}`. */
export function icon(name: string) {
  return (node: Element) => setIcon(node as HTMLElement, name);
}
