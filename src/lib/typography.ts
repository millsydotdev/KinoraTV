export type TypographyWeight = 'light' | 'standard' | 'strong'

export interface TypographyConfig {
  version: 1
  textScale: number
  headingScale: number
  supportingScale: number
  lineHeight: number
  weight: TypographyWeight
  density: 'compact' | 'standard'
}

export const defaultTypography: TypographyConfig = {
  version: 1,
  textScale: 100,
  headingScale: 100,
  supportingScale: 100,
  lineHeight: 1.45,
  weight: 'standard',
  density: 'standard',
}

function bounded(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
}

export function sanitizeTypography(value: unknown): TypographyConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaultTypography
  const input = value as Partial<TypographyConfig>
  return {
    version: 1,
    textScale: bounded(input.textScale, defaultTypography.textScale, 85, 150),
    headingScale: bounded(input.headingScale, defaultTypography.headingScale, 85, 130),
    supportingScale: bounded(input.supportingScale, defaultTypography.supportingScale, 85, 150),
    lineHeight: bounded(input.lineHeight, defaultTypography.lineHeight, 1.3, 1.8),
    weight: ['light', 'standard', 'strong'].includes(input.weight ?? '') ? input.weight as TypographyWeight : defaultTypography.weight,
    density: input.density === 'compact' ? 'compact' : 'standard',
  }
}

export function resolveTypography(value: TypographyConfig, textSize: 'standard' | 'large') {
  const config = sanitizeTypography(value)
  const bodyScale = config.textScale / 100 * (textSize === 'large' ? 1.125 : 1)
  const headingScale = config.headingScale / 100 * (textSize === 'large' ? 1.05 : 1)
  const supportingScale = config.supportingScale / 100 * (textSize === 'large' ? 1.125 : 1)
  const weights = config.weight === 'light'
    ? { body: 400, heading: 600 }
    : config.weight === 'strong'
      ? { body: 500, heading: 700 }
      : { body: 450, heading: 650 }
  const tokens = {
    '--type-scale-body': String(bodyScale),
    '--type-scale-heading': String(headingScale),
    '--type-scale-supporting': String(supportingScale),
    '--type-line-body': String(config.lineHeight),
    '--type-weight-body': String(weights.body),
    '--type-weight-heading': String(weights.heading),
    '--type-scale-density': config.density === 'compact' ? '0.95' : '1',
  }
  return { config, bodyScale, headingScale, supportingScale, weights, tokens }
}
