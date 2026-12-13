import type { SendDeps } from "../../src/core/assignments/submit";
import type { Assignment, MoodleFile } from "../../src/core/moodle/assignments";
import type { MoodleClient, Upload } from "../../src/core/moodle/client";
import { MoodleError } from "../../src/core/moodle/errors";
import type { Params } from "../../src/core/moodle/params";
import { bytes, vault } from "../stubs/storage";

export const ROOT = "http://m.test";

export interface Stored {
  name: string;
  path: string;
  content: string;
  modified: number;
}

const decode = (data: ArrayBuffer) => new TextDecoder().decode(data);

export function assignment(change: Partial<Assignment> = {}): Assignment {
  return {
    id: 7,
    cmid: 70,
    courseId: 2,
    courseName: "Algorithms",
    courseShortName: "ALG1",
    name: "Sheet 1",
    allowFrom: 0,
    dueDate: 0,
    cutoffDate: 0,
    gradingDueDate: 0,
    intro: "",
    activity: "",
    attachments: [],
    grade: { kind: "points", max: 100 },
    files: { maxFiles: 3, maxBytes: 100, types: [] },
    onlineText: { wordLimit: 0 },
    submissionDrafts: false,
    requiresStatement: false,
    statement: "",
    teamSubmission: false,
    requireAllMembers: false,
    preventNotInGroup: false,
    blindMarking: false,
    markingWorkflow: false,
    maxAttempts: -1,
    timeLimit: 0,
    ...change,
  };
}

export const stored = (name: string, content: string, path = "/"): Stored => ({
  name,
  path,
  content,
  modified: 1,
});

export class FakeMoodle {
  state: "new" | "draft" | "submitted" = "new";
  modified = 100;
  files: Stored[] = [];
  text = "";
  textFiles: Stored[] = [];
  canEdit = true;
  drafts = false;
  maxFiles = 3;
  calls: string[] = [];
  saved: Params[] = [];
  areas = new Map<number, Stored[]>();
  private next = 1;
  fail: Partial<Record<"download" | "upload" | "save" | "saveAfter" | "status", boolean>> = {};
  objection = "";
  beforeStatus: (count: number) => void = () => undefined;
  private statuses = 0;

  get client(): MoodleClient {
    return {
      call: (name: string, params: Params = {}) => this.call(name, params),
      download: (url: string) => this.download(url),
      upload: (files: readonly Upload[]) => this.upload(files),
      emptyDraft: () => Promise.resolve(this.area([])),
    } as unknown as MoodleClient;
  }

  listed(area: string, file: Stored): MoodleFile & Record<string, unknown> {
    const url = `${ROOT}/${area}${file.path}${file.name}`;
    return {
      name: file.name,
      path: file.path,
      size: bytes(file.content).byteLength,
      url,
      modified: file.modified,
    };
  }

  status(): unknown {
    const wire = (area: string, list: Stored[]) =>
      list.map((file) => ({
        filename: file.name,
        filepath: file.path,
        filesize: bytes(file.content).byteLength,
        fileurl: this.listed(area, file).url,
        timemodified: file.modified,
      }));
    return {
      lastattempt: {
        submission: {
          id: 5,
          userid: 4,
          attemptnumber: 0,
          timecreated: 1,
          timemodified: this.modified,
          status: this.state,
          groupid: 0,
          plugins: [
            {
              type: "onlinetext",
              fileareas: [{ area: "submissions_onlinetext", files: wire("text", this.textFiles) }],
              editorfields: [{ name: "onlinetext", text: this.text, format: 1 }],
            },
            {
              type: "file",
              fileareas: [{ area: "submission_files", files: wire("files", this.files) }],
            },
          ],
        },
        submissionsenabled: true,
        locked: false,
        graded: false,
        canedit: this.canEdit,
        cansubmit: this.drafts && this.state === "draft",
        gradingstatus: "notgraded",
      },
      warnings: [],
    };
  }

  private area(files: Stored[]): number {
    const id = this.next++;
    this.areas.set(id, files);
    return id;
  }

  private download(url: string): Promise<ArrayBuffer> {
    this.calls.push(`download ${url}`);
    if (this.fail.download) return Promise.reject(new MoodleError("offline"));
    for (const [area, list] of [
      ["files", this.files],
      ["text", this.textFiles],
    ] as const) {
      const found = list.find((file) => this.listed(area, file).url === url);
      if (found) return Promise.resolve(bytes(found.content));
    }
    return Promise.reject(new MoodleError("gone"));
  }

  private upload(files: readonly Upload[]): Promise<number> {
    this.calls.push("upload");
    if (this.fail.upload) return Promise.reject(new MoodleError("offline"));
    return Promise.resolve(
      this.area(
        files.map((file) => stored(file.filename, decode(file.data), file.filepath ?? "/")),
      ),
    );
  }

  private call(name: string, params: Params): Promise<unknown> {
    this.calls.push(name);
    if (name === "mod_assign_get_submission_status") {
      this.statuses += 1;
      this.beforeStatus(this.statuses);
      if (this.fail.status && this.saved.length) {
        return Promise.reject(new MoodleError("offline"));
      }
      return Promise.resolve(this.status());
    }
    if (name === "core_files_get_files") {
      const id = params["itemid"] as number;
      return Promise.resolve({
        files: [{ url: `${ROOT}/draftfile.php/9/user/draft/${id}/x.png` }],
      });
    }
    if (name === "mod_assign_save_submission") return this.save(params);
    if (name === "mod_assign_submit_for_grading") {
      this.state = "submitted";
      this.modified += 1;
      return Promise.resolve([]);
    }
    if (name === "mod_assign_remove_submission") {
      this.state = "new";
      this.files = [];
      this.text = "";
      this.textFiles = [];
      this.modified += 1;
      return Promise.resolve({ status: true, warnings: [] });
    }
    throw new Error(name);
  }

  private save(params: Params): Promise<unknown> {
    if (this.fail.save) return Promise.reject(new MoodleError("offline"));
    this.saved.push(params);
    if (this.objection) {
      return Promise.resolve([{ item: this.objection, warningcode: "couldnotsavesubmission" }]);
    }
    const data = params["plugindata"] as {
      files_filemanager?: number;
      onlinetext_editor?: { text: string; itemid: number };
    };
    if (data.files_filemanager !== undefined) {
      this.files = (this.areas.get(data.files_filemanager) ?? []).slice(0, this.maxFiles);
    }
    const editor = data.onlinetext_editor;
    const base = editor ? `${ROOT}/draftfile.php/9/user/draft/${editor.itemid}/` : "";
    this.textFiles = editor
      ? (this.areas.get(editor.itemid) ?? []).filter((file) =>
          editor.text.includes(`${base}${file.name}`),
        )
      : [];
    this.text = editor ? editor.text.replaceAll(base, "@@PLUGINFILE@@/") : "";
    this.state = this.drafts ? "draft" : "submitted";
    this.modified += 1;
    if (this.fail.saveAfter) return Promise.reject(new MoodleError("offline"));
    return Promise.resolve([]);
  }
}

export function sendDeps(moodle: FakeMoodle, files: Record<string, string> = {}): SendDeps {
  const disk = vault();
  for (const [path, content] of Object.entries(files)) disk.files.set(path, content);
  return {
    client: moodle.client,
    userId: 4,
    vault: disk,
    render: (markdown) => Promise.resolve(`<p>${markdown}</p>`),
  };
}
