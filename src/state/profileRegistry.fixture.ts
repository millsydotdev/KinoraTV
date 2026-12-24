/** Test-owned, explicit admitted registry for pure server renders (no effects). */
export function seedProfileRegistryFixture(...peerIds: string[]) {
  const profile = { id: 'default', name: 'Primary User', isKids: false, avatarColor: '#e50914', avatarIcon: 'user', createdAt: 1 }
  localStorage.setItem('kinora.profiles.v1', JSON.stringify([profile, ...peerIds.map(id => ({ ...profile, id, name: id }))]))
  localStorage.setItem('kinora.active_profile.v1', 'default')
}

export function clearProfileRegistryFixture() {
  localStorage.removeItem('kinora.profiles.v1')
  localStorage.removeItem('kinora.active_profile.v1')
}
