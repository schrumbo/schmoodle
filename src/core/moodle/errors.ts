/** Why a request to Moodle failed; the UI words each kind for the user. */
export type MoodleErrorKind =
  | "address"
  | "insecure"
  | "offline"
  | "wrong-login"
  | "blocked"
  | "unavailable"
  | "denied"
  | "gone"
  | "key-invalid"
  | "not-moodle"
  | "sign-in-link"
  | "policy-required"
  | "profile-incomplete"
  | "moodle";

/** A failed request. `detail` is Moodle's own wording and never carries a secret. */
export class MoodleError extends Error {
  readonly kind: MoodleErrorKind;
  readonly detail: string;

  constructor(kind: MoodleErrorKind, detail = "") {
    super(detail ? `${kind}: ${detail}` : kind);
    this.name = "MoodleError";
    this.kind = kind;
    this.detail = detail;
  }
}

const KINDS: Record<string, MoodleErrorKind> = {
  invalidlogin: "wrong-login",
  invalidtoken: "key-invalid",
  invalidtokenaccess: "key-invalid",
  tokenexpired: "key-invalid",
  invalidtimedtoken: "key-invalid",
  enablewsdescription: "blocked",
  servicenotavailable: "blocked",
  webservicesnotenabled: "blocked",
  mobileappnotenabled: "blocked",
  accessexception: "unavailable",
  nopermissions: "denied",
  nopermission: "denied",
  requireloginerror: "denied",
  invalidrecord: "gone",
  invalidrecordunknown: "gone",
  invalidcoursemodule: "gone",
  sitepolicynotagreed: "policy-required",
  usernotfullysetup: "profile-incomplete",
};

const MAX_DETAIL = 240;

/** `text` without the given secrets or token parameters, short enough for one line. */
export function scrub(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length < 4) continue;
    out = out.replaceAll(secret, "•••").replaceAll(encodeURIComponent(secret), "•••");
  }
  out = out.replace(/((?:ws|private)?token)=[^&\s"'<>]+/gi, "$1=•••");
  const chars = [...out];
  return chars.length > MAX_DETAIL ? `${chars.slice(0, MAX_DETAIL).join("")}…` : out;
}

/** The error Moodle reports with `code`. */
export function errorFromCode(
  code: string,
  message: string,
  secrets: readonly string[],
): MoodleError {
  const kind = Object.hasOwn(KINDS, code) ? (KINDS[code] ?? "moodle") : "moodle";
  return new MoodleError(kind, scrub(message.trim() || code, secrets));
}
