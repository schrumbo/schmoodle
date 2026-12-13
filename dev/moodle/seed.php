<?php
/**
 * Fills the local test Moodle with accounts, a course, assignments and submissions.
 *
 * @package schmoodle
 */

define('CLI_SCRIPT', true);
require('/var/www/html/config.php');
require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->dirroot . '/mod/assign/locallib.php');

set_config('enablewebservices', 1);
set_config('enablemobilewebservice', 1);
set_config('webserviceprotocols', 'rest');
$DB->set_field('external_services', 'enabled', 1, ['shortname' => 'moodle_mobile_app']);
assign_capability('webservice/rest:use', CAP_ALLOW, $CFG->defaultuserroleid, context_system::instance()->id, true);

\core\session\manager::set_user(get_admin());
$generator = new testing_data_generator();
$account = fn(string $name, string $first, string $last) =>
    $DB->get_record('user', ['username' => $name, 'deleted' => 0]) ?: $generator->create_user([
        'username' => $name,
        'password' => 'Test-1234!',
        'firstname' => $first,
        'lastname' => $last,
        'email' => "$name@example.org",
        'lang' => 'de',
    ]);

$teacher = $account('teacher', 'Toni', 'Beispiel');
$students = [
    $account('student1', 'Mika', 'Muster'),
    $account('student2', 'Jürgen', 'Müller-Öz'),
    $account('student3', 'Sam', 'Sample'),
];
$courses = [];
foreach ([['ALG1', 'Algorithmen und Datenstrukturen I', 3], ['MED', 'Medientheorie: Übung', 2]] as [$short, $full, $sections]) {
    $courses[$short] = $DB->get_record('course', ['shortname' => $short])
        ?: $generator->create_course(['fullname' => $full, 'shortname' => $short, 'numsections' => $sections]);
    $generator->enrol_user($teacher->id, $courses[$short]->id, 'editingteacher');
    foreach ($students as $student) {
        $generator->enrol_user($student->id, $courses[$short]->id, 'student');
    }
}

$course = $courses['ALG1'];
foreach ([1 => 'Folien 01: Grundlagen', 2 => 'Übungsblatt 1'] as $section => $name) {
    if (!$DB->record_exists('resource', ['course' => $course->id, 'name' => $name])) {
        $generator->create_module('resource', ['course' => $course->id, 'name' => $name], ['section' => $section]);
    }
}
foreach ([['Blatt 1: Sortieren', -2], ['Blatt 2: Suchbäume', 5], ['Projektbericht', 30]] as [$name, $days]) {
    $existing = $DB->get_record('assign', ['course' => $course->id, 'name' => $name]);
    $module = $existing ?: $generator->create_module('assign', [
        'course' => $course->id,
        'name' => $name,
        'intro' => "<p>Gib deine Lösung zu <strong>$name</strong> als Datei oder Text ab.</p>",
        'duedate' => time() + $days * DAYSECS,
        'submissiondrafts' => 0,
        'allowsubmissionsfromdate' => time() - 14 * DAYSECS,
        'assignsubmission_onlinetext_enabled' => 1,
        'assignsubmission_file_enabled' => 1,
        'assignsubmission_file_maxfiles' => 3,
        'assignsubmission_file_maxsizebytes' => 1048576,
        'assignfeedback_comments_enabled' => 1,
        'grade' => 100,
    ], ['section' => 2]);
    if ($days > 5 || $DB->record_exists('assign_submission', ['assignment' => $module->id, 'status' => 'submitted'])) {
        continue;
    }
    [$record, $cm] = get_course_and_cm_from_instance($module->id, 'assign');
    foreach (array_slice($students, 0, 2) as $student) {
        \core\session\manager::set_user($student);
        $assign = new assign(context_module::instance($cm->id), $cm, $record);
        $draft = file_get_unused_draft_itemid();
        get_file_storage()->create_file_from_string([
            'contextid' => context_user::instance($student->id)->id,
            'component' => 'user',
            'filearea' => 'draft',
            'itemid' => $draft,
            'filepath' => '/',
            'filename' => "Lösung {$student->lastname}.md",
        ], "# $name\n\nLösung von {$student->firstname}.\n");
        $notices = [];
        $assign->save_submission((object) [
            'onlinetext_editor' => ['text' => '<p>Siehe Datei.</p>', 'format' => FORMAT_HTML, 'itemid' => file_get_unused_draft_itemid()],
            'files_filemanager' => $draft,
        ], $notices);
    }
    \core\session\manager::set_user(get_admin());
}
