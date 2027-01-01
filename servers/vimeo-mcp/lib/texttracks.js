export function planTextTrackUpsert (existingTracks, target) {
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase()
  const matches = (Array.isArray(existingTracks) ? existingTracks : [])
    .filter((t) => t && same(t.language, target.language) && same(t.type, target.type))
  // The one that viewers see comes first. Another one can be a draft.
  const old = matches.find((t) => t.active) ?? matches[0]
  return { action: old ? 'replace' : 'create', old: old ?? null }
}

// Vimeo reads text as SRT only when the track's name ends in .srt, and takes VTT under any name.
export function asVtt (contents) {
  if (/^\s*WEBVTT\b/.test(contents)) return contents
  const cues = contents.trimStart().replace(/^.*-->.*$/gm, (times) => times.replace(/(:\d\d),/g, '$1.'))
  return `WEBVTT\n\n${cues}`
}
