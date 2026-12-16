# Spacing Standard

Spacing is owned by semantic CSS variables in `src/styles/presentation.css`. The roles cover page margins, section separation, panel padding, menu padding and rows, navigation, controls, icon labels, metadata, artwork, grids, dialogs, player controls, dense information, touch targets, and television layouts.

Legacy `--gutter`, `--gap`, and `--section-gap` remain aliases for page, grid, and section roles. Compact, Comfortable, and Spacious density adjust internal spacing and guide row height. Compact, Standard, Wide, and TV layout settings remain separate: layout chooses the page width and TV overscan; density chooses internal spacing. Television receives larger spacing and hit-area tokens.

Library Overview uses one layout-owned section gap. It replaces the unused local gap rule and inherited stack margins with the same semantic spacing role, preserving the effective Comfortable rhythm and density overrides. Guide density changes row pitch, not the duration-to-width mapping.

Spacing does not modify EPG duration mapping, aspect ratios, player coordinates, scroll boundaries, or virtualized item estimates. The source inventory records declarations and their selector, and marks likely functional geometry for review. It cannot determine whether an unmounted component is used at runtime.
