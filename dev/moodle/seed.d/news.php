<?php
/**
 * Announcements in ALG1 and unread notifications for student1. Running it again makes the
 * notifications unread and the announcements recent again.
 *
 * @package schmoodle
 */

define('CLI_SCRIPT', true);
require('/var/www/html/config.php');
require_once($CFG->dirroot . '/mod/forum/lib.php');

$course = $DB->get_record('course', ['shortname' => 'ALG1'], '*', MUST_EXIST);
$teacher = $DB->get_record('user', ['username' => 'teacher'], '*', MUST_EXIST);
$student = $DB->get_record('user', ['username' => 'student1'], '*', MUST_EXIST);

\core\session\manager::set_user(get_admin());
$forum = forum_get_course_forum($course->id, 'news');

$announcements = [
    'Willkommen in ALG1' => '<p>Schön, dass ihr da seid. Fragen bitte <a href="https://example.org/faq">hier nachlesen</a>.</p>',
    'Klausurtermin steht' => '<p>Die Klausur ist am <strong>Freitag</strong>.</p><ul><li>Raum B 201</li><li>Ausweis mitbringen</li></ul>'
        . '<p><img src="' . $CFG->wwwroot . '/pluginfile.php/1/core/x/plan.png" alt="Sitzplan"></p>',
];
$age = 2 * DAYSECS;
foreach ($announcements as $subject => $message) {
    \core\session\manager::set_user($teacher);
    $discussion = $DB->get_record('forum_discussions', ['forum' => $forum->id, 'name' => $subject]);
    if (!$discussion) {
        $id = forum_add_discussion((object) [
            'course' => $course->id,
            'forum' => $forum->id,
            'name' => $subject,
            'subject' => $subject,
            'message' => $message,
            'messageformat' => FORMAT_HTML,
            'messagetrust' => 0,
            'mailnow' => 0,
            'groupid' => -1,
            'itemid' => 0,
        ]);
        $discussion = $DB->get_record('forum_discussions', ['id' => $id], '*', MUST_EXIST);
    }
    $time = time() - $age;
    $DB->set_field('forum_posts', 'created', $time, ['id' => $discussion->firstpost]);
    $DB->set_field('forum_posts', 'modified', $time, ['id' => $discussion->firstpost]);
    $DB->set_field('forum_discussions', 'timemodified', $time, ['id' => $discussion->id]);
    $age = HOURSECS * 3;
}

$notifications = [
    'Blatt 1 wurde bewertet' => '<p>Deine Abgabe zu <b>Blatt 1</b> hat jetzt eine Bewertung.</p>'
        . '<script>window.__hostile = 1</script><style>body{display:none}</style>'
        . '<img src="x:y" onerror="window.__hostile = 2" alt="kaputt">'
        . '<p><a href="obsidian://open?vault=x">Vault öffnen</a> <a href="javascript:window.__hostile=3">Klick</a></p>'
        . '<p><img src="' . $CFG->wwwroot . '/pluginfile.php/1/core/x/geheim.png?token=abc123" alt="Korrektur">'
        . '<a class="internal-link" style="position:fixed" href="' . $CFG->wwwroot . '/pluginfile.php/1/a.pdf?token=abc123">Datei</a></p>',
    'Frist rückt näher: Blatt 2' => '<p>Blatt 2 ist in wenigen Tagen fällig.</p>',
];
$offset = 0;
foreach ($notifications as $subject => $html) {
    $record = $DB->get_record('notifications', ['useridto' => $student->id, 'subject' => $subject]);
    if (!$record) {
        $record = (object) [
            'useridfrom' => $teacher->id,
            'useridto' => $student->id,
            'subject' => $subject,
            'fullmessage' => strip_tags($html),
            'fullmessageformat' => FORMAT_HTML,
            'fullmessagehtml' => $html,
            'smallmessage' => $subject,
            'component' => 'mod_assign',
            'eventtype' => 'assign_notification',
            'contexturl' => $CFG->wwwroot . '/mod/assign/index.php?id=' . $course->id,
            'contexturlname' => 'Zu den Aufgaben',
            'timecreated' => time() - $offset,
        ];
        $record->id = $DB->insert_record('notifications', $record);
        $DB->insert_record('message_popup_notifications', (object) ['notificationid' => $record->id]);
    }
    $DB->set_field('notifications', 'timecreated', time() - $offset, ['id' => $record->id]);
    $DB->set_field('notifications', 'timeread', null, ['id' => $record->id]);
    $offset += MINSECS;
}
echo "news seeded\n";
