# Material presets

All presets preserve the selected theme, accent and environmental tint. These are optical profiles, not colour themes.

| Preset | Intended difference |
|---|---|
| Spatial Glass | Balanced opacity, blur and restrained edge lighting; default. |
| Liquid Glass | Lower opacity with more saturation, blur, reflection and depth. |
| Frosted Glass | High opacity and stronger blur with subdued reflections. |
| Crystal Glass | Lighter fill with stronger edge, highlight and reflection. |
| Smoked Glass | High opacity, reduced saturation and deeper tint and shadow. |
| Satin Glass | Shorter blur and restrained highlights. |
| Matte | Opaque, no blur, minimal optical effects. |
| Minimal | Near-opaque with short blur and low depth. |
| OLED-oriented material | Near-opaque, black-canvas friendly, no blur. |
| High Contrast | Opaque, no blur and stronger edge definition. |
| Performance | Near-opaque, no blur, low depth and simple effects. |

Global controls allow opacity (35-100% requested), blur (0-32 px requested), saturation (75-130%), and bounded 0-100% tint, edge, highlight, reflection, shadow, elevation, depth and ambient illumination. Effective opacity uses a surface-specific legibility limit; the Settings editor shows requested and effective values. Balanced caps blur at 12px, Full at 32px, and Lightweight and Solid disable backdrop sampling. Matte and High Contrast enforce Solid; OLED and Performance enforce Lightweight. Selecting a preset resets global values to that preset and retains independent surface overrides.
