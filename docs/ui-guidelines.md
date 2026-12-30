# Webview UI guidelines

[Development](development.md) · [Menu labels](menu-labels.md)

## Match the workbench

Use the current VS Code display language, font, Codicons and theme variables. Use editor, sidebar or panel colors according to the view's location. Keep classic layouts flat with full-width highlights. Use Modern UI styling only when the workbench enables it. A theme name such as Light Modern does not determine the layout. Preserve visible focus and high-contrast borders. Respect reduced motion.

## Dropdowns

- Use `Dropdown` in `webviews/dropdown.tsx` for a choice menu with actions. Use `ScopeSelect` in `webviews/resourceControls.tsx` for the standalone resource scope selector in Monitor, Search and SSH Tunnels. Keep the four scope names and order consistent. Put **Manage Environments…** below a separator. Opening management leaves the selected scope unchanged.
- Use a 26 px trigger, 8 px horizontal padding, a trailing `chevron-down` and an ellipsis for long labels. Use the shared `--vscode-dropdown-*` colors, `--vscode-focusBorder` and available VS Code corner radii. Let the trigger shrink before it pushes other controls off screen.
- Match the menu width to the trigger when space permits. Constrain it to the viewport. Use the shared `Menu` and `MenuItem` components. Show a check next to the current option. On keyboard open, focus the current item. Support arrows, Home, End, Enter, Space and Escape. Return focus to the trigger after selection or cancellation.
- Native form selects and grouped location pickers retain their input semantics. Use the shared select styles in `webviews/style.css`. Keep page-specific rules limited to layout or documented density constraints. Avoid drawing an extra border around a control.

## Toolbars and rows

- Keep view actions in the title bar or toolbar. Put contextual actions at the right edge of their group or row. Reserve their space. Reveal them on hover and keyboard focus. Keep them reachable on touch devices.
- Paint a single hover background across the row, using `--vscode-list-hoverBackground`. Child buttons stay transparent on hover. Preserve independent focus outlines and the selected state.
- Use a disclosure button with `aria-expanded` and `aria-controls` for a collapsible group. Keep actions outside the disclosure button. Filtering may reveal matches temporarily. Clearing the filter restores the original folds.

## Forms and verification

Use the shared `Checkbox` and `CheckboxMark` from `webviews/common.tsx`. Preserve native keyboard behavior, labels, disabled and mixed states.

Test light, dark and high-contrast themes, mouse and keyboard interaction, long English and Chinese labels, and narrow layouts. Check both a closed and an open menu. Verify that passive UI actions never connect an environment or start monitoring.
