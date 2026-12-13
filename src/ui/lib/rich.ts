import { sanitizeHTMLToDom } from "obsidian";
import { webLink } from "../../core/news/html";
import { t } from "../../i18n";

const DROPPED = "script, style, link, meta, base, form, input, button, select, textarea, template";
const MEDIA = "iframe, video, audio, object, embed";
const ATTRIBUTES =
  /^(style|class|id|name|tabindex|autofocus|contenteditable|background|poster|ping|download|srcset|usemap|data-.*)$/i;

/** Where Moodle HTML comes from. */
export interface Origin {
  /** The site address, for relative links. */
  readonly site: string;
  /** The Moodle page showing this content, for what is not loaded here. */
  readonly page: string;
}

/** Takes out whatever would load something, on a document that loads nothing itself. */
function defused(html: string, origin: Origin): string {
  const inert = new DOMParser().parseFromString(html, "text/html");
  const link = (label: string) => {
    const anchor = inert.createElement("a");
    anchor.setAttribute("href", origin.page);
    anchor.textContent = label;
    return anchor;
  };
  const { body } = inert;
  body.querySelectorAll(DROPPED).forEach((node) => node.remove());
  body.querySelectorAll(MEDIA).forEach((node) => node.replaceWith(link(t("fileInMoodle"))));
  body.querySelectorAll("source, track, svg image, svg use").forEach((node) => node.remove());
  body.querySelectorAll("*").forEach((node) => {
    for (const { name } of [...node.attributes]) {
      if (ATTRIBUTES.test(name)) node.removeAttribute(name);
    }
  });
  body.querySelectorAll("img").forEach((img) => {
    const source = img.getAttribute("src") ?? "";
    if (/^data:image\//i.test(source)) return;
    const found = webLink(source, origin.site);
    const alt = img.getAttribute("alt")?.trim() ?? "";
    if (!found || found.href.startsWith("mailto:")) return img.replaceWith(alt);
    const label = alt || t("imageInMoodle");
    img.replaceWith(img.closest("a") ? label : link(label));
  });
  return body.innerHTML;
}

/** Untrusted Moodle HTML as safe nodes: no styles, no scripts, nothing loaded from anywhere. */
export function richContent(html: string, origin: Origin): DocumentFragment {
  const content = sanitizeHTMLToDom(defused(html, origin));
  content.querySelectorAll("a, area").forEach((anchor) => {
    const found = webLink(anchor.getAttribute("href") ?? "", origin.site);
    anchor.removeAttribute("xlink:href");
    if (!found) {
      anchor.replaceWith(...anchor.childNodes);
      return;
    }
    anchor.setAttribute("href", found.file ? origin.page : found.href);
    anchor.setAttribute("target", "_blank");
    anchor.setAttribute("rel", "noopener noreferrer");
  });
  return content;
}

/** The same content as an HTML string, to turn into Markdown. */
export function richHtml(html: string, origin: Origin): string {
  const holder = createDiv();
  holder.append(richContent(html, origin));
  return holder.innerHTML;
}

/** Fills an element with Moodle HTML: `{@attach rich(html, origin)}`. */
export function rich(html: string, origin: Origin) {
  return (node: Element) => node.replaceChildren(richContent(html, origin));
}
