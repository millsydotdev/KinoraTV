# Typography Standard

Kinora keeps its bundled Hanken Grotesk and Outfit variable families. Hanken Grotesk carries interface and reading text; Outfit remains the brand and display family. No remote font is required.

`src/lib/typography.ts` resolves profile-scoped version 1 preferences to body, heading, supporting text, line height, weight, and typography-density tokens. The previous Standard/Large setting remains supported and composes with the new scale. Bounds are 85% to 150% for body and supporting text, 85% to 130% for headings, and 1.3 to 1.8 for line height.

The role utilities in `src/styles/presentation.css` define brand, display, cinematic, page, section, panel, body, supporting, metadata, caption, and control styles. Existing page and detail title classes are connected to the heading scale. Player Control Hub and Broadcast Hub category labels now inherit supporting text scaling with a 12px floor. Numeric and timecode roles use tabular figures.

Typography density only affects metadata and captions. It does not change channel duration geometry or media aspect ratios. Larger text uses font sizing that participates in layout; no transform-based text zoom is used. The app must still be checked for clipping at narrow widths and high scale. Full assistive technology verification remains open.

Role mapping: Brand uses Outfit; Display and cinematic title use Outfit with balanced wrapping; page and section titles use Hanken Grotesk; panel, dialog, navigation, menu, control, body and supporting text use Hanken Grotesk; metadata, status, badge, caption, programme time, technical values and player timecode use Hanken Grotesk with tabular numerals where values align.
