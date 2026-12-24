// Keep updater publication on the same structured source used by the app.
// Development records are not published releases; do not fabricate fallback notes.
function renderUpdaterReleaseNotes(db, version) {
  if (db?.schemaVersion !== 1 || !Array.isArray(db.releases)) {
    throw new Error('Invalid structured release history.');
  }
  const matches = db.releases.filter(rel => rel.version === version);
  if (matches.length !== 1 || !['stable', 'prerelease'].includes(matches[0].channel)) {
    throw new Error('Updater release notes require an exact reviewed non-development release.');
  }
  const rel = matches[0];
  if (typeof rel.title !== 'string' || !rel.title.trim() || typeof rel.summary !== 'string' || !rel.summary.trim() || !Array.isArray(rel.entries) || !rel.entries.length) {
    throw new Error('Invalid structured release notes.');
  }
  const userEntries = rel.entries.filter(e => e.audience !== 'developer');
  const bullets = userEntries.map(e => {
    if (typeof e.title !== 'string' || !e.title.trim() || typeof e.description !== 'string' || !e.description.trim() || (e.details !== undefined && typeof e.details !== 'string')) {
      throw new Error('Invalid structured release entry.');
    }
    return `- ${e.title}: ${e.description}${e.details ? `\n  ${e.details}` : ''}`;
  });
  return [`Kinora v${version}: ${rel.title}`, rel.summary, ...bullets].join('\n\n');
}
module.exports = { renderUpdaterReleaseNotes };
