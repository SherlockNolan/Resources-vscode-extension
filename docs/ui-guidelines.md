# VS Code UI guidelines

[Core design](design.md) · [Development](development.md) · [Menu labels](menu-labels.md)

## Start with the native interaction

Before adding a control, identify the equivalent action in Explorer, Source Control, an editor tab or a VS Code picker. Prefer a supported workbench command, API or setting. When a webview needs its own tree, graph or multi-host view, match what the user selects, what the keyboard does and where focus returns. Check these behaviors in the Extension Development Host.

| Surface | Interaction to preserve |
| --- | --- |
| Files sidebar | Select, extend a selection and open the context menu on the intended items. Create and rename inline at the target row. Keep an invalid name editable. Respect IME composition, Enter and Escape. Use VS Code's file preview and Keep Open behavior. |
| Source Control | Use the selected working tree for changes, staging, the commit draft and the terminal. Honor applicable Git settings and preserve the draft when ownership changes. Avoid duplicate SCM entries for the same checkout. |
| Git editor | Preserve the independent [preview, keep-open and pin behaviors](design.md#git-and-editor-tabs). A single click to filter history or inspect a commit must leave the working tree unchanged. |
| Search | Keep the [scope of each entry point](files.md#search-by-name-or-content) visible. Leave native shortcuts available unless the user opts into Resources bindings. |

## Human factors

- **Make the target recognizable.** Show the current environment, folder or repository near the action. Disambiguate identical names using the shared tab label policy. A confirmation for a write, disconnect or transfer must identify the actual target even if its tab label is shortened.
- **Keep attention on the task.** Preserve focus, selection, scroll position and expanded groups through background updates. A passive reveal must not steal focus, replace an unrelated tab or interrupt inline editing. Ignore late responses for an older selection.
- **Give each state a distinct meaning.** Hover is temporary, selection persists, keyboard focus has a visible outline and the current branch has its own marker. Keep the commit graph's selected-row tint local to the graph. Pair meaningful colors with text or symbols.
- **Make actions easy to reach.** Give icon buttons accessible names, visible focus and a keyboard path. Keep their hit areas stable when adjacent text truncates. Give draggable controls a keyboard alternative. Avoid tooltips that only repeat nearby text.
- **Show progress and recovery.** Distinguish empty, loading, partial, offline and failed results. For long operations, show the affected target, progress and cancellation where supported. Keep useful input after an error and offer a specific next action.
- **Match interruption to risk.** Validate names at the field. Reserve disruptive prompts for decisions with consequences. For example, show both endpoints and the local relay before a large cross-server transfer. Explain what cancellation leaves in place.

## Match the workbench

Use the current VS Code display language, font, Codicons and theme variables. Use editor, sidebar or panel colors according to the view's location. Keep classic layouts flat with full-width highlights. Use Modern UI styling only when the workbench enables it. A theme name such as Light Modern does not determine the layout. Preserve visible focus and high-contrast borders. Respect reduced motion.

- Drive translations from `vscode.env.language`. Keep filenames, user labels, Git messages and command output intact. Follow the [menu naming and translation rules](menu-labels.md#update-and-verify).
- Read `workbench.experimental.modernUI` for the applicable layout and `window.density.layout` for density where supported. In classic mode, keep rows flush and separators thin. Test Light Modern with Modern UI off as well as on.
- Share navigation, toolbar, list-header and divider dimensions from `webviews/style.css` across Files, Git and Resources Manager. A single-line tree row and a worktree row with branch details can have different heights. Align their icons and first-line text.

## Dropdowns

- Use `Dropdown` in `webviews/dropdown.tsx` for a choice menu with actions. Use `ScopeSelect` in `webviews/resourceControls.tsx` for the standalone resource scope selector. Monitor and SSH Tunnels keep the four environment scopes in the same order with **Manage Environments…** below a separator. Search shows **Current Workspace** and **Custom Folders** in a borderless trigger. Place **+** immediately before the trigger in custom mode. Keep environment management in the search toolbar menu.
- Use a 26 px trigger, 8 px horizontal padding, a trailing `chevron-down` and an ellipsis for long labels. Use the shared `--vscode-dropdown-*` colors, `--vscode-focusBorder` and available VS Code corner radii. Let the trigger shrink before it pushes other controls off screen.
- Match the menu width to the trigger when space permits. Constrain it to the viewport. Use the shared `Menu` and `MenuItem` components. Show a check next to the current option. On keyboard open, focus the current item. Support arrows, Home, End, Enter, Space and Escape. Return focus to the trigger after selection or cancellation.
- Native form selects and grouped location pickers retain their input semantics. Use the shared select styles in `webviews/style.css`. Keep page-specific rules limited to layout or documented density constraints. Avoid drawing an extra border around a control.

## Toolbars and rows

- Keep view actions in the title bar or toolbar. Put contextual actions at the right edge of their group or row. Reserve their space. Reveal them on hover and keyboard focus. Keep them reachable on touch devices.
- Paint a single hover background across list rows using `--vscode-list-hoverBackground`. Child buttons stay transparent on hover. In toolbars such as **Search In**, give independent actions such as **Add Folders to Search…** their own toolbar hover and pressed states. Preserve keyboard focus outlines.
- For search mode tabs, use the panel title colors and a 1px indicator under the active label. Keep label widths stable and show a focus ring only for keyboard navigation.
- Use a disclosure button with `aria-expanded` and `aria-controls` for a collapsible group. Keep actions outside the disclosure button. Filtering may reveal matches temporarily. Clearing the filter restores the original folds.

## Forms and verification

Use the shared `Checkbox` and `CheckboxMark` from `webviews/common.tsx`. Preserve native keyboard behavior, labels, disabled and mixed states.

For each affected interaction, check the relevant cases below. Use [live development](development.md#live-development) for layout and [host tests](development.md#verify-a-change) for workbench behavior.

- Try a keyboard-only path including cancellation, then the pointer path. Check both closed and open menus and where focus lands after dismissal.
- Try long English and Simplified Chinese labels at narrow and wide widths. Shrink and expand the view. Check that actions stay reachable, hit areas do not overlap and columns remain aligned.
- Check light, dark and high-contrast themes, classic and Modern UI, and reduced motion for animated transitions.
- Try two same-named targets on different hosts, a slow response after switching targets, and a disconnected host. Verify that passive UI actions never connect an environment or start monitoring.
