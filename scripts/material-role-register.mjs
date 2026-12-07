export function preserveMaterialRoleMetadata(previous, generated) {
  const priorSurfaces = new Map((previous.surfaces ?? []).map((surface) => [surface.id, surface]))
  const merged = { ...previous, ...generated }
  merged.surfaces = generated.surfaces.map((surface) => priorSurfaces.get(surface.id) ?? surface)
  return merged
}
