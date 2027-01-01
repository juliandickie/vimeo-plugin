export function planTextTrackUpsert (existingTracks, target) {
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase()
  const matches = (Array.isArray(existingTracks) ? existingTracks : [])
    .filter((t) => t && same(t.language, target.language) && same(t.type, target.type))
  // The one that viewers see comes first. Another one can be a draft.
  const old = matches.find((t) => t.active) ?? matches[0]
  return { action: old ? 'replace' : 'create', old: old ?? null }
}
