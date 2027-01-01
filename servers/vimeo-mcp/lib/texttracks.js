export function planTextTrackUpsert (existingTracks, target) {
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase()
  const matches = (Array.isArray(existingTracks) ? existingTracks : [])
    .filter((t) => t && same(t.language, target.language) && same(t.type, target.type))
  // The one that viewers see comes first. Another one can be a draft.
  const old = matches.find((t) => t.active) ?? matches[0]
  return { action: old ? 'replace' : 'create', old: old ?? null }
}

// Vimeo reads text as SRT only when the track's name ends in .srt, and takes VTT under any name.
// Its SRT reader leaves font tags out, and needs no empty line between captions.
export function asVtt (contents) {
  const vtt = /^\s*WEBVTT\b/.test(contents)
    ? contents
    : 'WEBVTT\n\n' + contents.trimStart().replace(/<\/?font\b[^>\r\n]*>/gi, '')
      .replace(/(\S[ \t]*(\r\n?|\n))(?=\d+[ \t]*(?:\r\n?|\n).*-->)/g, '$1$2')
  return vtt.replace(/^.*-->.*$/gm, (times) => times.replace(/(:\d\d),(?=\d)/g, '$1.'))
}
