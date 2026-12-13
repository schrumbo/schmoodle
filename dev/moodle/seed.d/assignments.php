<?php
/**
 * Extra assignments for the assignments feature: drafts with a statement, limited file types,
 * team, scale and graded work with feedback. Safe to run again; refreshes the due dates.
 *
 * @package schmoodle
 */

define('CLI_SCRIPT', true);
require('/var/www/html/config.php');
require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->dirroot . '/mod/assign/locallib.php');
require_once($CFG->dirroot . '/mod/assign/lib.php');
require_once($CFG->dirroot . '/group/lib.php');

\core\session\manager::set_user(get_admin());
$generator = new testing_data_generator();
$course = $DB->get_record('course', ['shortname' => 'ALG1'], '*', MUST_EXIST);
$teacher = $DB->get_record('user', ['username' => 'teacher'], '*', MUST_EXIST);
$student1 = $DB->get_record('user', ['username' => 'student1'], '*', MUST_EXIST);
$student2 = $DB->get_record('user', ['username' => 'student2'], '*', MUST_EXIST);

$grouping = $DB->get_record('groupings', ['courseid' => $course->id, 'idnumber' => 'cd-assignments']);
if (!$grouping) {
    $groupingid = groups_create_grouping((object) [
        'courseid' => $course->id,
        'name' => 'Projektteams',
        'idnumber' => 'cd-assignments',
    ]);
    $groupid = groups_create_group((object) ['courseid' => $course->id, 'name' => 'Team Rot']);
    groups_assign_grouping($groupingid, $groupid);
    groups_add_member($groupid, $student1->id);
    groups_add_member($groupid, $student2->id);
    $grouping = $DB->get_record('groupings', ['id' => $groupingid], '*', MUST_EXIST);
}

$scale = $DB->get_record('scale', ['courseid' => $course->id, 'name' => 'Vortragsnote']);
if (!$scale) {
    $scale = $generator->create_scale([
        'courseid' => $course->id,
        'name' => 'Vortragsnote',
        'scale' => 'Noch nicht bestanden,Bestanden,Gut,Ausgezeichnet',
    ]);
}

$file = [
    'assignsubmission_file_enabled' => 1,
    'assignsubmission_file_maxfiles' => 3,
    'assignsubmission_file_maxsizebytes' => 1048576,
];
$text = ['assignsubmission_onlinetext_enabled' => 1];

$specs = [
    'Essay mit Erklärung' => [10, 0, [
        'submissiondrafts' => 1,
        'requiresubmissionstatement' => 1,
        'intro' => '<p>Schreibe einen kurzen Essay zu <strong>Sortierverfahren</strong>.</p>'
            . '<ul><li>höchstens zwei Dateien</li><li>oder direkt als Text</li></ul>',
        'assignsubmission_file_maxfiles' => 2,
        'grade' => 100,
    ] + $file + $text],
    'Nur ein PDF' => [3, 0, [
        'assignsubmission_onlinetext_enabled' => 0,
        'assignsubmission_file_enabled' => 1,
        'assignsubmission_file_maxfiles' => 1,
        'assignsubmission_file_maxsizebytes' => 102400,
        'assignsubmission_file_filetypes' => '.pdf',
        'grade' => 20,
    ]],
    'Gruppenprojekt' => [20, 0, $file + $text + [
        'teamsubmission' => 1,
        'teamsubmissiongroupingid' => $grouping->id,
        'grade' => 50,
    ]],
    'Vortrag (Skala)' => [-6, 0, $text + ['grade' => -$scale->id]],
    'Messprotokoll' => [-5, 0, $file + $text + ['grade' => 100]],
    'Reflexion zur Vorlesung' => [-1, 0, $text + ['grade' => 10]],
    'Abgabe mit Frist' => [-9, -8, $file + ['grade' => 10]],
];

$created = [];
foreach ($specs as $name => [$days, $cutoff, $options]) {
    $record = $DB->get_record('assign', ['course' => $course->id, 'name' => $name]);
    if (!$record) {
        $module = $generator->create_module('assign', $options + [
            'course' => $course->id,
            'name' => $name,
            'intro' => "<p>$name: Gib deine Lösung hier ab.</p>",
            'allowsubmissionsfromdate' => time() - 30 * DAYSECS,
            'assignfeedback_comments_enabled' => 1,
            'assignfeedback_file_enabled' => 1,
            'submissiondrafts' => 0,
        ], ['section' => 3]);
        $record = $DB->get_record('assign', ['id' => $module->id], '*', MUST_EXIST);
        $created[$name] = true;
    }
    $DB->set_field('assign', 'submissiondrafts', $options['submissiondrafts'] ?? 0, ['id' => $record->id]);
    $DB->set_field('assign', 'duedate', time() + $days * DAYSECS, ['id' => $record->id]);
    $DB->set_field('assign', 'cutoffdate', $cutoff ? time() + $cutoff * DAYSECS : 0, ['id' => $record->id]);
}
assign_refresh_events($course->id);
$DB->set_field('assign_plugin_config', 'value', 2, [
    'assignment' => $DB->get_field('assign', 'id', ['course' => $course->id, 'name' => 'Essay mit Erklärung']),
    'plugin' => 'file',
    'subtype' => 'assignsubmission',
    'name' => 'maxfilesubmissions',
]);

$load = function (string $name) use ($DB, $course) {
    $record = $DB->get_record('assign', ['course' => $course->id, 'name' => $name], '*', MUST_EXIST);
    [$instance, $cm] = get_course_and_cm_from_instance($record->id, 'assign');
    return new assign(context_module::instance($cm->id), $cm, $instance);
};

$draft = function (stdClass $user, array $files): int {
    $itemid = file_get_unused_draft_itemid();
    foreach ($files as $filename => $content) {
        get_file_storage()->create_file_from_string([
            'contextid' => context_user::instance($user->id)->id,
            'component' => 'user',
            'filearea' => 'draft',
            'itemid' => $itemid,
            'filepath' => '/',
            'filename' => $filename,
        ], $content);
    }
    return $itemid;
};

$submit = function (assign $assign, stdClass $user, array $data) {
    \core\session\manager::set_user($user);
    $notices = [];
    $assign->save_submission((object) $data, $notices);
    \core\session\manager::set_user(get_admin());
};

$graded = [
    'Messprotokoll' => [85, '<p>Saubere Messreihe. Die <strong>Fehlerrechnung</strong> fehlt noch.</p>', [
        'Korrektur.txt' => "Seite 2: Einheit prüfen.\n",
    ]],
    'Vortrag (Skala)' => [3, '<p>Ruhig vorgetragen, gute Beispiele.</p>', []],
];
foreach ($graded as $name => [$grade, $comment, $files]) {
    $assign = $load($name);
    $DB->set_field('assign_submission', 'status', 'submitted', [
        'assignment' => $assign->get_instance()->id,
        'userid' => $student1->id,
        'status' => 'draft',
    ]);
    if ($assign->get_user_grade($student1->id, false)) {
        continue;
    }
    $data = ['onlinetext_editor' => [
        'text' => '<p>Mein Beitrag.</p>',
        'format' => FORMAT_HTML,
        'itemid' => file_get_unused_draft_itemid(),
    ]];
    if ($name === 'Messprotokoll') {
        \core\session\manager::set_user($student1);
        $data['files_filemanager'] = $draft($student1, ['Protokoll Muster.md' => "# Messung\n\n1,2 s\n"]);
    }
    $submit($assign, $student1, $data);
    \core\session\manager::set_user($teacher);
    $assign = $load($name);
    $assign->save_grade($student1->id, (object) [
        'grade' => $grade,
        'attemptnumber' => -1,
        'assignfeedbackcomments_editor' => ['text' => $comment, 'format' => FORMAT_HTML],
        "files_{$student1->id}_filemanager" => $draft($teacher, $files),
    ]);
    \core\session\manager::set_user(get_admin());
}

if (!$DB->record_exists('choice', ['course' => $course->id, 'name' => 'Termin für die Sprechstunde'])) {
    $generator->create_module('choice', [
        'course' => $course->id,
        'name' => 'Termin für die Sprechstunde',
        'option' => ['Montag', 'Freitag'],
        'timeopen' => time() - DAYSECS,
        'timeclose' => time() + 6 * DAYSECS,
    ], ['section' => 3]);
}
$choice = $DB->get_record('choice', ['course' => $course->id, 'name' => 'Termin für die Sprechstunde'], '*', MUST_EXIST);
$DB->set_field('choice', 'timeclose', time() + 6 * DAYSECS, ['id' => $choice->id]);
require_once($CFG->dirroot . '/mod/choice/lib.php');
choice_refresh_events($course->id);
rebuild_course_cache($course->id, true);
