import { Library } from "../../core/files/library";
import type { Host } from "../host";
import type { App } from "../state/app.svelte";

const libraries = new WeakMap<Host, Library>();

/**
 * The one manifest of downloaded files. It outlives sign outs and follows renames from the
 * moment it exists, so call it once when the plugin loads.
 */
export function libraryOf(app: App): Library {
  let library = libraries.get(app.host);
  if (!library) {
    const created = new Library(app.host.vault, app.host.dataFile("files.json"));
    libraries.set(app.host, (library = created));
    app.host.onRename((from, to) => void created.moved(from, to).catch(app.report));
  }
  return library;
}
