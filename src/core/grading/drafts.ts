import type { Standing } from "../moodle/grading";
import { flag, number, record, text } from "../moodle/parse";
import type { JsonFile } from "../storage/json-file";

/** Unpublished grading of one participant or team. */
export interface Draft {
  readonly courseId: number;
  readonly assignmentId: number;
  /** The participant it was written at. */
  readonly userId: number;
  /** As typed; null leaves the grade as it is. */
  readonly grade: string | null;
  /** Markdown; null leaves the comment as it is. */
  readonly comment: string | null;
  /** Whether it applies to the whole team. */
  readonly team: boolean;
  /** What Moodle held for each participant when the draft was begun. */
  readonly bases: Readonly<Record<string, Standing>>;
  readonly savedAt: number;
}

interface AccountDrafts {
  readonly drafts: Readonly<Record<string, Draft>>;
  /** Whether the note about personal data has been accepted. */
  readonly warned: boolean;
}

/** The content of the drafts file, by account. */
export interface DraftFile {
  readonly owners: Readonly<Record<string, AccountDrafts>>;
}

export const NO_DRAFTS: DraftFile = { owners: {} };

/** The key of one participant's own draft, or of the team draft begun at them. */
export function draftKey(assignmentId: number, userId: number, team = false): string {
  return team ? `${assignmentId}:team:${userId}` : `${assignmentId}:${userId}`;
}

function standing(value: unknown): Standing {
  const entry = record(value);
  return {
    grade: typeof entry["grade"] === "number" ? entry["grade"] : null,
    modified: number(entry["modified"]),
    comment: text(entry["comment"]),
    attempt: number(entry["attempt"]),
    submissionModified: number(entry["submissionModified"]),
  };
}

function draft(value: unknown): Draft | null {
  const entry = record(value);
  const assignmentId = number(entry["assignmentId"]);
  const userId = number(entry["userId"]);
  if (!assignmentId || !userId) return null;
  const optional = (name: string) => (typeof entry[name] === "string" ? entry[name] : null);
  return {
    courseId: number(entry["courseId"]),
    assignmentId,
    userId,
    grade: optional("grade"),
    comment: optional("comment"),
    team: flag(entry["team"]),
    bases: Object.fromEntries(
      Object.entries(record(entry["bases"])).map(([id, base]) => [id, standing(base)]),
    ),
    savedAt: number(entry["savedAt"]),
  };
}

/** Reads a drafts file; null when it is not one, so that it is kept aside. */
export function parseDrafts(value: unknown): DraftFile | null {
  const owners = record(value)["owners"];
  if (typeof owners !== "object" || owners === null) return null;
  return {
    owners: Object.fromEntries(
      Object.entries(record(owners)).map(([owner, stored]) => {
        const account = record(stored);
        const drafts = Object.entries(record(account["drafts"])).flatMap(([key, item]) => {
          const found = draft(item);
          return found ? [[key, found] as const] : [];
        });
        return [
          owner,
          { drafts: Object.fromEntries(drafts), warned: flag(account["warned"]) },
        ] as const;
      }),
    ),
  };
}

/** The drafts of one account. */
export class DraftStore {
  constructor(
    private readonly file: JsonFile<DraftFile>,
    private readonly owner: string,
  ) {}

  async load(): Promise<AccountDrafts> {
    return this.of(await this.file.load());
  }

  /** Keeps `draft`, or forgets it when it no longer changes anything. */
  async put(draft: Draft): Promise<void> {
    const key = draftKey(draft.assignmentId, draft.userId, draft.team);
    if (draft.grade === null && draft.comment === null) return this.remove(key);
    await this.change((account) => ({
      ...account,
      drafts: { ...account.drafts, [key]: draft },
    }));
  }

  remove(key: string): Promise<void> {
    return this.change((account) => ({
      ...account,
      drafts: Object.fromEntries(Object.entries(account.drafts).filter(([each]) => each !== key)),
    }));
  }

  warn(): Promise<void> {
    return this.change((account) => ({ ...account, warned: true }));
  }

  private of(file: DraftFile): AccountDrafts {
    return file.owners[this.owner] ?? { drafts: {}, warned: false };
  }

  private async change(update: (account: AccountDrafts) => AccountDrafts): Promise<void> {
    await this.file.update((file) => ({
      owners: { ...file.owners, [this.owner]: update(this.of(file)) },
    }));
  }
}
