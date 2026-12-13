const ACTIVITIES: Readonly<Record<string, string>> = {
  assign: "clipboard-check",
  book: "book-open",
  chat: "message-circle",
  choice: "vote",
  data: "database",
  feedback: "message-square",
  folder: "folder",
  forum: "messages-square",
  glossary: "book-a",
  h5pactivity: "square-play",
  lesson: "graduation-cap",
  lti: "puzzle",
  page: "file-text",
  quiz: "list-checks",
  resource: "file",
  scorm: "package",
  survey: "chart-column",
  url: "link",
  wiki: "network",
  workshop: "users",
};

const FILES: readonly (readonly [RegExp, string])[] = [
  [/\.(png|jpe?g|gif|webp|svg|bmp|avif|heic)$/i, "file-image"],
  [/\.(mp4|webm|mov|mkv|ogv)$/i, "file-video"],
  [/\.(mp3|wav|m4a|ogg|flac)$/i, "file-audio"],
  [/\.(zip|7z|rar|tar|gz)$/i, "file-archive"],
  [/\.(csv|xlsx?|ods)$/i, "file-spreadsheet"],
  [/\.(java|py|c|h|cpp|js|ts|rs|go|sql|json|xml|html?|css|ipynb)$/i, "file-code"],
  [/\.(pdf|md|txt|docx?|odt|pptx?|odp|tex)$/i, "file-text"],
];

export function activityIcon(kind: string): string {
  return ACTIVITIES[kind] ?? "square-arrow-out-up-right";
}

export function fileIcon(name: string): string {
  return FILES.find(([pattern]) => pattern.test(name))?.[1] ?? "file";
}
