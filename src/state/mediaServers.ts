/**
 * React State Hook for Media Servers in Kinora.
 *
 * Provides reactive access to connected Jellyfin, Emby, and Plex servers,
 * cached library items, and playback synchronization.
 *
 * Strictly adheres to the zero em-dash typography standard.
 */

import { useState, useEffect, useCallback } from 'react'
import {
  mediaServerManager,
  type MediaServerConfig,
  type MediaServerItem,
} from '../lib/mediaServer'

export function useMediaServers() {
  const [servers, setServers] = useState<MediaServerConfig[]>(() => mediaServerManager.loadServers())
  const [items, setItems] = useState<MediaServerItem[]>(() => mediaServerManager.getCachedItems())
  const [isLoading, setIsLoading] = useState(false)

  const reload = useCallback(() => {
    setServers(mediaServerManager.loadServers())
    setItems(mediaServerManager.getCachedItems())
  }, [])

  useEffect(() => {
    void mediaServerManager.hydrateCredentials().then(reload, reload)
  }, [reload])

  const syncAll = useCallback(async () => {
    setIsLoading(true)
    try {
      const activeServers = mediaServerManager.loadServers().map(server=>mediaServerManager.captureSyncOwner(server))
      for (const owner of activeServers) {
        await mediaServerManager.syncServer(owner.id,owner)
      }
    } finally {
      reload()
      setIsLoading(false)
    }
  }, [reload])

  const syncServer = useCallback(async (serverId: string) => {
    setIsLoading(true)
    try {
      await mediaServerManager.syncServer(serverId)
    } finally {
      reload()
      setIsLoading(false)
    }
  }, [reload])

  return {
    servers,
    items,
    isLoading,
    reload,
    syncAll,
    syncServer,
  }
}
