import { plain } from "./contents";
import type { MoodleClient } from "./client";
import { MoodleError } from "./errors";
import { flag, number, record, text } from "./parse";

/** A course the user is enrolled in. */
export interface Course {
  readonly id: number;
  readonly name: string;
  readonly shortName: string;
  readonly hidden: boolean;
  readonly endDate: number;
}

/** Every course `userId` is enrolled in. */
export async function fetchCourses(client: MoodleClient, userId: number): Promise<Course[]> {
  const value = await client.call("core_enrol_get_users_courses", { userid: userId });
  if (!Array.isArray(value)) throw new MoodleError("not-moodle");
  return value.flatMap((entry) => {
    const course = record(entry);
    const id = number(course["id"]);
    if (!id) return [];
    const shortName = plain(text(course["shortname"]));
    return [
      {
        id,
        shortName,
        name: plain(text(course["fullname"])) || shortName,
        hidden: flag(course["hidden"]),
        endDate: number(course["enddate"]),
      },
    ];
  });
}
