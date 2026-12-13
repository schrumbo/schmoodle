import { MoodleError } from "../../core/moodle/errors";
import { t } from "../../i18n";

/** What to tell the user about `error`; unexpected ones are also reported. */
export function describe(error: unknown, report: (error: unknown) => void): string {
  if (error instanceof MoodleError) return t(`error.${error.kind}`, { detail: error.detail });
  report(error);
  return t("error.unexpected");
}
