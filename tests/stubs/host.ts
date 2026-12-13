import type { Host, Question } from "../../src/ui/host";
import { file, vault } from "./storage";

export function host(): Host & {
  vault: ReturnType<typeof vault>;
  files: Map<string, ReturnType<typeof file>>;
  asked: Question[];
  answer: boolean;
  opened: string[];
  notices: string[];
} {
  const files = new Map<string, ReturnType<typeof file>>();
  return {
    vault: vault(),
    signInBrowser: null,
    signInPassport: "passport",
    files,
    asked: [],
    answer: true,
    opened: [],
    notices: [],
    dataFile(name) {
      let found = files.get(name);
      if (!found) files.set(name, (found = file()));
      return found;
    },
    open(path) {
      this.opened.push(path);
      return Promise.resolve();
    },
    pickFile: () => Promise.resolve(null),
    activeNote: () => null,
    markdownToHtml: (markdown) => Promise.resolve(`<p>${markdown}</p>`),
    htmlToMarkdown: (html) => html.replace(/<[^>]+>/g, ""),
    onRename: () => undefined,
    confirm(question) {
      this.asked.push(question);
      return Promise.resolve(this.answer);
    },
    notice(message) {
      this.notices.push(message);
    },
  };
}
