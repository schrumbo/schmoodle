import type { Http } from "../../src/core/moodle/http";
import { MoodleClient } from "../../src/core/moodle/client";
import { parseSite } from "../../src/core/moodle/site";
import { form, response } from "../stubs/http";

/** A request of `wsfunction` is lost before or after Moodle acts on it, or refused. */
export interface Fault {
  readonly wsfunction: string;
  readonly mode: "before" | "after" | "refuse";
  times: number;
}

export const ME = 7;

export function fakeMoodle() {
  let ids = 100;
  const state = {
    faults: [] as Fault[],
    calls: [] as string[],
    discussions: [] as { discussion: number; name: string; userid: number; numunread: number }[],
    messages: [] as { id: number; useridto: number; smallmessage: string }[],
    events: [] as { id: number; name: string; courseid: number; timestart: number }[],
    notices: [] as { id: number; subject: string; read: boolean; contexturl: string }[],
    refused: new Set<number>(),
    teacher: true,
    functions: [
      "mod_forum_get_forums_by_courses",
      "mod_forum_get_forum_discussions",
      "mod_forum_add_discussion",
      "message_popup_get_popup_notifications",
      "core_message_send_instant_messages",
      "core_calendar_create_calendar_events",
    ],
    brokenForum: 0,
  };
  const people = [
    { id: ME, fullname: "Toni Beispiel", roles: [{ shortname: "editingteacher" }] },
    { id: 11, fullname: "Mika Muster", roles: [{ shortname: "student" }] },
    { id: 12, fullname: "Jürgen Müller-Öz", roles: [{ shortname: "student" }] },
    { id: 13, fullname: "Sam Sample", roles: [{ shortname: "teacher" }] },
  ];
  const error = (errorcode: string, message = errorcode) => ({
    exception: "x",
    errorcode,
    message,
  });

  function answer(name: string, params: URLSearchParams): unknown {
    const get = (key: string) => params.get(key) ?? "";
    switch (name) {
      case "core_webservice_get_site_info":
        return {
          userid: ME,
          sitename: "Uni",
          fullname: "Toni Beispiel",
          functions: state.functions.map((each) => ({ name: each, version: "1" })),
          advancedfeatures: [{ name: "messaging", value: 1 }],
        };
      case "core_enrol_get_users_courses":
        return [
          { id: 1, fullname: "Algorithms", shortname: "ALG" },
          { id: 2, fullname: "Media", shortname: "MED" },
        ];
      case "mod_forum_get_forums_by_courses":
        return [
          {
            id: 5,
            course: 1,
            type: "news",
            numdiscussions: 2,
            cancreatediscussions: state.teacher,
          },
          { id: 6, course: 2, type: "news", numdiscussions: 1, cancreatediscussions: false },
          { id: 9, course: 1, type: "general", numdiscussions: 3, cancreatediscussions: true },
        ];
      case "mod_forum_can_add_discussion":
        return { status: state.teacher, warnings: [] };
      case "mod_forum_get_forum_discussions":
        if (Number(get("forumid")) === state.brokenForum) return error("nopermissions");
        return {
          discussions:
            get("forumid") === "5"
              ? state.discussions.map((each) => ({
                  ...each,
                  message: "<p>x</p>",
                  userfullname: "Toni Beispiel",
                  created: 1000,
                  timemodified: 1000,
                }))
              : [],
          warnings: [],
        };
      case "mod_forum_view_forum_discussion":
        return { status: true, warnings: [] };
      case "mod_forum_add_discussion": {
        const discussion = ++ids;
        state.discussions.unshift({ discussion, name: get("subject"), userid: ME, numunread: 0 });
        return { discussionid: discussion, warnings: [] };
      }
      case "core_enrol_get_enrolled_users":
        return people;
      case "core_message_send_instant_messages": {
        if (params.has("messages[1][touserid]")) return error("formatnotsupported");
        const to = Number(get("messages[0][touserid]"));
        if (state.refused.has(to)) return [{ msgid: -1, errormessage: "Cannot be messaged" }];
        const id = ++ids;
        state.messages.push({ id, useridto: to, smallmessage: get("messages[0][text]") });
        return [{ msgid: id }];
      }
      case "core_message_get_messages":
        return {
          messages: [...state.messages].reverse().slice(0, Number(get("limitnum"))),
          warnings: [],
        };
      case "core_calendar_get_allowed_event_types":
        return { allowedeventtypes: state.teacher ? ["user", "course"] : ["user"], warnings: [] };
      case "core_calendar_create_calendar_events": {
        const id = ++ids;
        state.events.push({
          id,
          name: get("events[0][name]"),
          courseid: Number(get("events[0][courseid]")),
          timestart: Number(get("events[0][timestart]")),
        });
        return { events: [{ id }], warnings: [] };
      }
      case "core_calendar_get_calendar_events":
        return { events: state.events, warnings: [] };
      case "message_popup_get_popup_notifications":
        return {
          notifications: state.notices.map((each) => ({
            ...each,
            fullmessagehtml: "<p>n</p>",
            timecreated: 2000,
          })),
          unreadcount: 0,
        };
      case "core_message_mark_notification_read": {
        const found = state.notices.find((each) => each.id === Number(get("notificationid")));
        if (found) found.read = true;
        return { notificationid: found?.id ?? 0, warnings: [] };
      }
      case "core_message_mark_all_notifications_as_read":
        for (const each of state.notices) each.read = true;
        return true;
      default:
        return error("accessexception");
    }
  }

  const http: Http = (request) => {
    if (request.url.includes("service.php")) {
      return Promise.resolve(
        response(
          '[{"data":{"sitename":"Uni","enablewebservices":1,"enablemobilewebservice":1,"typeoflogin":1}}]',
        ),
      );
    }
    if (request.url.endsWith("token.php")) {
      return Promise.resolve(response('{"token":"the-key"}'));
    }
    const params = form(request);
    const name = params.get("wsfunction") ?? "";
    state.calls.push(name);
    const fault = state.faults.find((each) => each.wsfunction === name && each.times > 0);
    if (fault) fault.times -= 1;
    if (fault?.mode === "before") return Promise.reject(new Error("offline"));
    if (fault?.mode === "refuse") {
      return Promise.resolve(response(JSON.stringify(error("nopermissions", "Not allowed"))));
    }
    const body = JSON.stringify(answer(name, params));
    if (fault?.mode === "after") return Promise.reject(new Error("offline"));
    return Promise.resolve(response(body));
  };

  return {
    state,
    http,
    client: new MoodleClient(http, parseSite("moodle.example.org"), "the-key"),
    writes: (name: string) => state.calls.filter((each) => each === name).length,
    lose: (wsfunction: string, mode: Fault["mode"], times = 1) =>
      state.faults.push({ wsfunction, mode, times }),
  };
}
