// Shared real user path for existing Podcast acceptance operators, not a storage seed.
export async function openPodcastSources(page, activate) {
  await activate(page.getByRole('link',{name:'Manage podcast feeds in Sources',exact:true}))
  await page.waitForURL(u=>u.pathname==='/sources'&&u.searchParams.get('tab')==='my-sources')
  const feeds=page.getByRole('region',{name:'Podcast feeds',exact:true})
  await feeds.waitFor()
  return feeds
}

export async function subscribePodcastThroughSources(page, activate, address) {
  const feeds=await openPodcastSources(page,activate)
  await activate(feeds.getByRole('link',{name:'Add podcast feed',exact:true}))
  await page.waitForURL(u=>u.pathname==='/sources/add'&&u.searchParams.get('kind')==='podcast')
  await page.getByRole('textbox',{name:/^RSS Feed URL/}).fill(address)
  await activate(page.getByRole('button',{name:'Validate & Review',exact:true}))
  await activate(page.getByRole('button',{name:'Continue',exact:true}))
  await activate(page.getByRole('button',{name:'Add Source',exact:true}))
  await page.waitForURL(u=>u.pathname==='/sources'&&u.searchParams.get('tab')==='my-sources')
  await returnToPodcasts(page,activate)
}

export async function returnToPodcasts(page, activate) {
  const feeds=page.getByRole('region',{name:'Podcast feeds',exact:true})
  await activate(feeds.getByRole('link',{name:'Open Podcasts',exact:true}).first())
  await page.waitForURL(u=>u.pathname==='/podcasts')
}
