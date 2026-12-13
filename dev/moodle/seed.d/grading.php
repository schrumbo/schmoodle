<?php
/**
 * Data for the grading feature in its own course, so grading never touches the other courses:
 * an editing teacher, a non-editing tutor, three pupils and one assignment of each kind.
 * Every run recreates the assignments, so no grades survive between runs.
 *
 * @package schmoodle
 */

define('CLI_SCRIPT', true);
require('/var/www/html/config.php');
require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->dirroot . '/course/lib.php');
require_once($CFG->dirroot . '/mod/assign/locallib.php');
require_once($CFG->dirroot . '/group/lib.php');
require_once($CFG->dirroot . '/grade/grading/lib.php');

\core\session\manager::set_user(get_admin());
$generator = new testing_data_generator();

$course = $DB->get_record('course', ['shortname' => 'GRD1']);
if (!$course) {
    $course = $generator->create_course(['shortname' => 'GRD1', 'fullname' => 'Bewertungslabor']);
}

$person = function (string $username, string $first, string $last, string $role) use ($DB, $generator, $course) {
    $user = $DB->get_record('user', ['username' => $username]);
    if (!$user) {
        $user = $generator->create_user([
            'username' => $username,
            'password' => 'Test-1234!',
            'firstname' => $first,
            'lastname' => $last,
            'email' => "$username@example.invalid",
        ]);
    }
    $generator->enrol_user($user->id, $course->id, $role);
    return $user;
};

$person('grader', 'Greta', 'Lehmann', 'editingteacher');
$person('tutor', 'Timo', 'Tutor', 'teacher');
$anna = $person('pupil1', 'Anna', 'Albers', 'student');
$ben = $person('pupil2', 'Ben', 'Brandt', 'student');
$cleo = $person('pupil3', 'Cleo', 'Curtis', 'student');

$grouping = $DB->get_record('groupings', ['courseid' => $course->id, 'idnumber' => 'cd-grading']);
if (!$grouping) {
    $groupingid = groups_create_grouping((object) [
        'courseid' => $course->id,
        'name' => 'Teams',
        'idnumber' => 'cd-grading',
    ]);
    $groupid = groups_create_group((object) ['courseid' => $course->id, 'name' => 'Team Blau']);
    groups_assign_grouping($groupingid, $groupid);
    groups_add_member($groupid, $anna->id);
    groups_add_member($groupid, $ben->id);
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

foreach (get_fast_modinfo($course)->get_instances_of('assign') as $cm) {
    course_delete_module($cm->id);
}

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

$create = function (string $name, int $days, array $options) use ($generator, $course) {
    return $generator->create_module('assign', $options + [
        'course' => $course->id,
        'name' => $name,
        'intro' => "<p>$name</p>",
        'duedate' => time() + $days * DAYSECS,
        'allowsubmissionsfromdate' => time() - 30 * DAYSECS,
        'submissiondrafts' => 0,
        'assignsubmission_onlinetext_enabled' => 1,
        'assignsubmission_file_enabled' => 1,
        'assignsubmission_file_maxfiles' => 3,
        'assignsubmission_file_maxsizebytes' => 1048576,
        'assignfeedback_comments_enabled' => 1,
        'grade' => 20,
    ]);
};

$submit = function (stdClass $module, stdClass $user, string $text, array $files = []) use ($draft) {
    global $DB;
    [$instance, $cm] = get_course_and_cm_from_instance($module->id, 'assign');
    \core\session\manager::set_user($user);
    $assign = new assign(context_module::instance($cm->id), $cm, $instance);
    $data = ['onlinetext_editor' => [
        'text' => $text,
        'format' => FORMAT_HTML,
        'itemid' => file_get_unused_draft_itemid(),
    ]];
    $data['files_filemanager'] = $draft($user, $files);
    $notices = [];
    $assign->save_submission((object) $data, $notices);
    \core\session\manager::set_user(get_admin());
};

$essay = $create('Essay', -2, []);
$submit($essay, $anna, '<p>Sortieren ist <strong>Ordnen</strong>.</p>', [
    'essay.md' => "# Essay\n\nQuicksort.\n",
]);
$submit($essay, $ben, '<p>Mergesort teilt und vereint.</p>', ['notes.txt' => "Mergesort\n"]);

$talk = $create('Talk', -1, ['grade' => -$scale->id]);
$submit($talk, $anna, '<p>Folien folgen.</p>');

$team = $create('Team project', 5, ['teamsubmission' => 1, 'teamsubmissiongroupingid' => $grouping->id, 'grade' => 10]);
$submit($team, $anna, '<p>Unser gemeinsamer Stand.</p>');

$create('Team talk', 10, ['teamsubmission' => 1, 'teamsubmissiongroupingid' => $grouping->id, 'grade' => 10]);

$blind = $create('Blind exam', 6, ['blindmarking' => 1]);
$submit($blind, $ben, '<p>Anonyme Antwort.</p>');

$rubric = $create('Rubric report', 7, ['grade' => 100]);
$submit($rubric, $anna, '<p>Bericht von Anna.</p>');
$submit($rubric, $ben, '<p>Bericht von Ben.</p>');
$context = context_module::instance($rubric->cmid);
$manager = get_grading_manager($context, 'mod_assign', 'submissions');
$manager->set_active_method('rubric');
$manager->get_controller('rubric')->update_definition((object) [
    'name' => 'Bericht',
    'description_editor' => ['text' => '', 'format' => FORMAT_HTML, 'itemid' => file_get_unused_draft_itemid()],
    'status' => gradingform_controller::DEFINITION_STATUS_READY,
    'rubric' => [
        'criteria' => ['NEWID1' => [
            'sortorder' => 1,
            'description' => 'Inhalt',
            'levels' => [
                'NEWID1' => ['score' => 0, 'definition' => 'fehlt'],
                'NEWID2' => ['score' => 1, 'definition' => 'vorhanden'],
            ],
        ]],
        'options' => [],
    ],
]);
\core\session\manager::set_user($DB->get_record('user', ['username' => 'grader'], '*', MUST_EXIST));
[$instance, $cm] = get_course_and_cm_from_instance($rubric->id, 'assign');
$graded = new assign($context, $cm, $instance);
$controller = $manager->get_controller('rubric');
$criteria = $controller->get_definition()->rubric_criteria;
$criterion = reset($criteria);
$levels = array_keys($criterion['levels']);
$controller->set_grade_range(make_grades_menu(100), true);
$record = $graded->get_user_grade($anna->id, true);
$instanceid = $controller->get_or_create_instance(0, $USER->id, $record->id)->get_id();
$record->grade = $controller->get_or_create_instance($instanceid, $USER->id, $record->id)->submit_and_get_grade(
    ['criteria' => [$criterion['id'] => ['levelid' => end($levels), 'remark' => 'Gut']]], $record->id);
$record->grader = $USER->id;
$graded->update_grade($record);
\core\session\manager::set_user(get_admin());

$workflow = $create('Workflow paper', 8, ['markingworkflow' => 1]);
$submit($workflow, $anna, '<p>Entwurf.</p>');

$probe = $create('Tutor sheet', 9, []);
$submit($probe, $anna, '<p>Blatt von Anna.</p>');
$submit($probe, $ben, '<p>Blatt von Ben.</p>');

rebuild_course_cache($course->id, true);
