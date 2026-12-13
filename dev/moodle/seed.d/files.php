<?php
/**
 * Adds a file, a folder activity with subfolders and awkward names, a page and a link to ALG1.
 *
 * @package schmoodle
 */

define('CLI_SCRIPT', true);
require('/var/www/html/config.php');
require_once($CFG->libdir . '/filelib.php');
require_once($CFG->libdir . '/testing/generator/lib.php');

\core\session\manager::set_user(get_admin());
$course = $DB->get_record('course', ['shortname' => 'ALG1'], '*', MUST_EXIST);
$generator = new testing_data_generator();

$missing = fn(string $table, string $name) => !$DB->record_exists($table, ['course' => $course->id, 'name' => $name]);

if ($missing('folder', 'Material [#1]: Übungen & Lösungen')) {
    $folder = $generator->create_module('folder', [
        'course' => $course->id,
        'name' => 'Material [#1]: Übungen & Lösungen',
    ], ['section' => 3]);
    $context = context_module::instance($folder->cmid);
    $files = [
        ['/', 'Übersicht [#].md', "# Übersicht\n\nAlle Blätter.\n"],
        ['/Woche 1/', 'Aufgabe #1 [alt].txt', "Sortiere die Liste.\n"],
        ['/Woche 1/', 'Größen.csv', "n;ms\n10;1\n"],
        ['/Woche 1/Lösungen/', 'Lösung.md', "# Lösung\n\nMergesort.\n"],
    ];
    foreach ($files as [$path, $name, $content]) {
        get_file_storage()->create_file_from_string([
            'contextid' => $context->id,
            'component' => 'mod_folder',
            'filearea' => 'content',
            'itemid' => 0,
            'filepath' => $path,
            'filename' => $name,
        ], $content);
    }
    rebuild_course_cache($course->id, true);
}

if ($missing('resource', 'Skript: Sortieren')) {
    $draft = file_get_unused_draft_itemid();
    get_file_storage()->create_file_from_string([
        'contextid' => context_user::instance($USER->id)->id,
        'component' => 'user',
        'filearea' => 'draft',
        'itemid' => $draft,
        'filepath' => '/',
        'filename' => 'Skript Sortieren.md',
    ], "# Sortieren\n\nStand 1.\n");
    $generator->create_module('resource', [
        'course' => $course->id,
        'name' => 'Skript: Sortieren',
        'files' => $draft,
    ], ['section' => 1]);
}

if ($missing('page', 'Ablauf & Termine')) {
    $generator->create_module('page', [
        'course' => $course->id,
        'name' => 'Ablauf & Termine',
        'content' => '<p>Jeden Dienstag.</p>',
    ], ['section' => 3]);
}

if ($missing('url', 'Sortieren visualisiert')) {
    $generator->create_module('url', [
        'course' => $course->id,
        'name' => 'Sortieren visualisiert',
        'externalurl' => 'https://visualgo.net/en/sorting',
    ], ['section' => 3]);
}
