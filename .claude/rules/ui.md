# UI

Looks like Obsidian, behaves like Figma.

- Colors, sizes, radii, durations and layers come from Obsidian CSS variables. Icons come from `setIcon`, never emoji.
- Use Obsidian's own controls and patterns (modals, menus, notices, settings) before building one.
- Every control has normal, hover, pressed, focus, selected and disabled. Every data view has loading, empty with a next step, one item, dense, offline and error with a way out.
- Every action has a mouse path and a command; lists work with arrows and Enter, Escape steps back.
- Targets are at least 24 px on desktop and 44 px on mobile. Nothing depends on hover.
- Layout follows the view's own width (container queries): the same view fits a sidebar, a tab and a phone.
- Cached data shows at once and refreshes in place; the screen never blanks or jumps.
- Anything that writes to Moodle names course, target and content before sending, and reports success only after reading it back.
- Typed text survives closing, reloading and failure.
