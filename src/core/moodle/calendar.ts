import { plainText } from "./assignments";
import type { MoodleClient } from "./client";
import { MoodleError } from "./errors";
import { list, number, record, text } from "./parse";

/** Something in the Moodle calendar that asks the user to act, e.g. a quiz closing. */
export interface ActionEvent {
  readonly id: number;
  readonly name: string;
  readonly activityName: string;
  /** `assign`, `quiz`, `choice`, …; empty for events without an activity. */
  readonly module: string;
  readonly time: number;
  readonly courseId: number;
  readonly courseName: string;
  /** The page in Moodle where it is done. */
  readonly url: string;
}

const PAGE = 50;
const PAGES = 4;

function event(value: unknown): ActionEvent | null {
  const entry = record(value);
  const id = number(entry["id"]);
  if (!id) return null;
  const course = record(entry["course"]);
  const name = plainText(text(entry["name"]));
  return {
    id,
    name,
    activityName: plainText(text(entry["activityname"])) || name,
    module: text(entry["modulename"]),
    time: number(entry["timesort"]),
    courseId: number(course["id"]),
    courseName: plainText(text(course["fullname"])),
    url: text(record(entry["action"])["url"]) || text(entry["url"]),
  };
}

/** The action events between `from` and `to` (Unix seconds), soonest first. */
export async function fetchActionEvents(
  client: MoodleClient,
  from: number,
  to: number,
): Promise<ActionEvent[]> {
  const found: ActionEvent[] = [];
  let after = 0;
  for (let page = 0; page < PAGES; page += 1) {
    const answer = record(
      await client.call("core_calendar_get_action_events_by_timesort", {
        timesortfrom: from,
        timesortto: to,
        aftereventid: after,
        limitnum: PAGE,
      }),
    );
    if (!Array.isArray(answer["events"])) throw new MoodleError("not-moodle");
    const events = list(answer["events"]);
    found.push(...events.flatMap((entry) => event(entry) ?? []));
    after = number(answer["lastid"]);
    if (events.length < PAGE || !after) break;
  }
  return found;
}
