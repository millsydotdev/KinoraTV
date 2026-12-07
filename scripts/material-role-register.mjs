export function preserveMaterialRoleMetadata(previous, generated) {
  const priorSurfaces = new Map((previous.surfaces ?? []).map((surface) => [surface.id, surface]))
  const merged = { ...previous }
  for (const [key, value] of Object.entries(generated)) if (!(key in merged)) merged[key] = value
  merged.surfaces = generated.surfaces.map((surface) => priorSurfaces.get(surface.id) ?? surface)
  return merged
}
