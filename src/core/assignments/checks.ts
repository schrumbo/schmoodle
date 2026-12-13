const GROUPS: Readonly<Record<string, string>> = {
  archive: "7z bdoc cdoc ddoc gtar tgz gz gzip hqx rar sit tar zip",
  audio: "aac aif aiff aifc au flac m3u mp3 m4a oga ogg ra ram rm wav wma",
  document: "doc docx epub gdoc odt ott oth pdf rtf",
  html_audio: "aac flac mp3 m4a oga ogg wav",
  html_track: "vtt",
  html_video: "fmp4 mov mp4 m4v ogv webm",
  image: "ai bmp gdraw gif ico jpe jpeg jpg pct pic pict png svg svgz tif tiff",
  media_source: "m3u8 mpd",
  optimised_image: "gif jpe jpeg jpg png",
  presentation: "gslides odp otp pps ppt pptx pptm potx potm ppam ppsx ppsm pub sxi sti",
  spreadsheet: "csv gsheet ods ots xls xlsx xlsm",
  video:
    "3gp avi dv dif flv f4v fmp4 mov movie mp4 m4v mpeg mpe mpg ogv qt rmvb rv ts webm wmv asf",
  web_audio: "aac flac mp3 m4a oga ogg ra wav",
  web_file: "css html xhtml htm js scss",
  web_image: "gif jpe jpeg jpg png svg svgz",
  web_video: "avi flv f4v fmp4 mov mp4 m4v mpeg mpe mpg ogv qt ts webm",
};

/** `name` as Moodle will store it: it drops these characters from file names. */
export function moodleName(name: string): string {
  return name.replace(/[\p{Cc}&<>"`|':\\/]/gu, "");
}

function endings(type: string): string[] | null {
  if (Object.hasOwn(GROUPS, type)) return (GROUPS[type] ?? "").split(" ").map((e) => `.${e}`);
  return type.includes("/") ? null : [type];
}

/** Whether Moodle's accepted `types` allow `name`; a type this cannot judge allows it. */
export function typeAllowed(name: string, types: readonly string[]): boolean {
  if (!types.length || types.includes("*")) return true;
  const lower = name.trim().toLowerCase();
  return types.some((type) => endings(type)?.some((end) => lower.endsWith(end)) ?? true);
}

/** `types` as a reader understands them, e.g. `.pdf, .doc, .docx`. */
export function typeList(types: readonly string[]): string {
  return [...new Set(types.flatMap((type) => endings(type) ?? [type]))].join(", ");
}

/** Words the way a word limit counts them, near enough; Moodle has the last say. */
export function countWords(text: string): number {
  return text
    .replace(/<[^>]*>/g, " ")
    .split(/[\s–—]+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}
