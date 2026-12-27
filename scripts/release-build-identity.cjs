// Compare publication metadata to the exact source selected by GitHub Actions.
function checkBuildIdentity(manifest, expectedSha, check) {
  const valid = typeof expectedSha === 'string' && /^[a-f0-9]{40}$/i.test(expectedSha)
  check(valid, 'A full expected GitHub source SHA is required.')
  if (!valid) return
  const commit = manifest?.build_commit
  check(typeof commit === 'string' && /^[a-f0-9]{8}$/i.test(commit) &&
    commit.toLowerCase() === expectedSha.slice(0, 8).toLowerCase(),
  'latest.json build_commit does not match the expected GitHub source SHA.')
}
module.exports = { checkBuildIdentity }
