import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  getMediaPermissionStatus,
  getMediaThumbnailUri,
  isNativeModuleAvailable,
  queryDeviceAlbums,
  queryDeviceMediaPage,
  queryTrashedMediaItems,
  reconcileMediaIndex,
  removeTrashRecords,
  requestDeleteMediaUris,
  requestMediaPermissions,
  requestTrashMediaItems,
  shareMediaUris,
  subscribeToMediaStoreChanges,
  toggleFavoriteRust,
  type TrashedMediaEntry,
} from '@/native/pocketGalleryNative';
import type {
  AlbumItem,
  MediaItem,
  PermissionAccessLevel,
} from '@/types/media';

const PAGE_SIZE = 120;
const THUMB_CACHE_LIMIT = 1500;

export interface CustomAlbumRecord {
  id: string;
  name: string;
  mediaIds: string[];
  createdAt: number;
}

interface GalleryContextValue {
  nativeAvailable: boolean;
  permissionStatus: PermissionAccessLevel;
  isLoadingInitial: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  mediaItems: MediaItem[];
  albums: AlbumItem[];
  customAlbums: CustomAlbumRecord[];
  trashItemsList: TrashedMediaEntry[];
  favoriteIds: Set<string>;
  viewerQueueIds: string[];
  setViewerQueueIds: (ids: string[]) => void;
  requestPermissions: () => Promise<PermissionAccessLevel>;
  refreshLibrary: () => Promise<void>;
  refreshTrash: () => Promise<void>;
  loadMoreMedia: () => Promise<void>;
  loadAlbumMedia: (albumId: string) => Promise<MediaItem[]>;
  getThumbnailUri: (item: MediaItem) => Promise<string | null>;
  toggleFavorite: (mediaIds: string[]) => void;
  shareItems: (items: MediaItem[]) => Promise<boolean>;
  trashItems: (items: MediaItem[]) => Promise<boolean>;
  restoreTrashedItems: (items: TrashedMediaEntry[]) => Promise<boolean>;
  permanentlyDeleteTrashedItems: (items: TrashedMediaEntry[]) => Promise<boolean>;
  deleteItems: (items: MediaItem[]) => Promise<boolean>;
  createCustomAlbum: (name: string, initialMediaIds?: string[]) => CustomAlbumRecord;
  addToCustomAlbum: (albumId: string, mediaIds: string[]) => void;
  findMediaById: (id: string) => MediaItem | undefined;
}

const GalleryContext = createContext<GalleryContextValue | null>(null);

export function GalleryProvider({ children }: { children: React.ReactNode }) {
  const nativeAvailable = isNativeModuleAvailable();
  const [permissionStatus, setPermissionStatus] =
    useState<PermissionAccessLevel>('undetermined');
  const [isLoadingInitial, setIsLoadingInitial] = useState<boolean>(true);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [hasMore, setHasMore] = useState<boolean>(true);
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [albums, setAlbums] = useState<AlbumItem[]>([]);
  const [customAlbums, setCustomAlbums] = useState<CustomAlbumRecord[]>([]);
  const [trashItemsList, setTrashItemsList] = useState<TrashedMediaEntry[]>([]);
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(() => new Set());
  const [viewerQueueIds, setViewerQueueIds] = useState<string[]>([]);

  const thumbMemoryCache = useRef<Map<string, string>>(new Map());
  const inflightThumbs = useRef<Map<string, Promise<string | null>>>(new Map());
  const activeThumbTasks = useRef<number>(0);
  const thumbQueue = useRef<Array<() => void>>([]);
  const offsetRef = useRef<number>(0);

  const hydrateFavorites = useCallback(
    (rawItems: Omit<MediaItem, 'isFavorite'>[], favSet: Set<string>): MediaItem[] =>
      rawItems.map((item) => ({
        ...item,
        isFavorite: favSet.has(item.id),
      })),
    []
  );

  const refreshLibrary = useCallback(async () => {
    if (!nativeAvailable) {
      setIsLoadingInitial(false);
      return;
    }

    const status = await getMediaPermissionStatus();
    setPermissionStatus(status);
    if (status !== 'granted' && status !== 'limited') {
      setMediaItems([]);
      setAlbums([]);
      setHasMore(false);
      setIsLoadingInitial(false);
      return;
    }

    setIsLoadingInitial(true);
    try {
      const [page, deviceAlbums, trashed] = await Promise.all([
        queryDeviceMediaPage(PAGE_SIZE, 0, null, null),
        queryDeviceAlbums(),
        queryTrashedMediaItems(),
      ]);
      const trashedIdSet = new Set(trashed.map((t) => t.id));
      offsetRef.current = page.items.length;
      setHasMore(page.hasMore);
      setTrashItemsList(trashed);
      setMediaItems(
        hydrateFavorites(
          page.items.filter((item) => !trashedIdSet.has(item.id)),
          favoriteIds
        )
      );
      setAlbums(deviceAlbums);
      reconcileMediaIndex().catch(() => {});
    } finally {
      setIsLoadingInitial(false);
    }
  }, [favoriteIds, hydrateFavorites, nativeAvailable]);

  const refreshTrash = useCallback(async () => {
    if (!nativeAvailable) return;
    const trashed = await queryTrashedMediaItems();
    setTrashItemsList(trashed);
  }, [nativeAvailable]);

  const loadMoreMedia = useCallback(async () => {
    if (!nativeAvailable || isLoadingMore || !hasMore) return;
    if (permissionStatus !== 'granted' && permissionStatus !== 'limited') return;

    setIsLoadingMore(true);
    try {
      const page = await queryDeviceMediaPage(
        PAGE_SIZE,
        offsetRef.current,
        null,
        null
      );
      offsetRef.current += page.items.length;
      setHasMore(page.hasMore);
      if (page.items.length > 0) {
        setMediaItems((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          const merged = [...prev];
          for (const raw of page.items) {
            if (!seen.has(raw.id)) {
              merged.push({ ...raw, isFavorite: favoriteIds.has(raw.id) });
              seen.add(raw.id);
            }
          }
          return merged;
        });
      }
    } finally {
      setIsLoadingMore(false);
    }
  }, [favoriteIds, hasMore, isLoadingMore, nativeAvailable, permissionStatus]);

  const loadAlbumMedia = useCallback(
    async (albumId: string): Promise<MediaItem[]> => {
      if (albumId === 'smart_favorites') {
        return mediaItems.filter((item) => favoriteIds.has(item.id));
      }
      if (albumId === 'smart_photos') {
        return mediaItems.filter((item) => item.mediaType === 'photo');
      }
      if (albumId === 'smart_videos') {
        return mediaItems.filter((item) => item.mediaType === 'video');
      }
      if (albumId === 'smart_recent') {
        return [...mediaItems]
          .sort((a, b) => b.dateAdded - a.dateAdded)
          .slice(0, 120);
      }
      const custom = customAlbums.find((a) => a.id === albumId);
      if (custom) {
        const idSet = new Set(custom.mediaIds);
        return mediaItems.filter((item) => idSet.has(item.id));
      }
      if (!nativeAvailable) return [];
      const page = await queryDeviceMediaPage(500, 0, albumId, null);
      return hydrateFavorites(page.items, favoriteIds);
    },
    [customAlbums, favoriteIds, hydrateFavorites, mediaItems, nativeAvailable]
  );

  const requestPermissions = useCallback(async () => {
    const status = await requestMediaPermissions();
    setPermissionStatus(status);
    if (status === 'granted' || status === 'limited') {
      await refreshLibrary();
    }
    return status;
  }, [refreshLibrary]);

  useEffect(() => {
    refreshLibrary().catch(() => {
      setIsLoadingInitial(false);
    });
  }, [refreshLibrary]);

  useEffect(() => {
    if (!nativeAvailable) return;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribeToMediaStoreChanges(() => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        refreshLibrary().catch(() => {});
      }, 600);
    });
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      unsubscribe();
    };
  }, [nativeAvailable, refreshLibrary]);

  const getThumbnailUri = useCallback(async (item: MediaItem) => {
    const cached = thumbMemoryCache.current.get(item.id);
    if (cached) return cached;

    const existingPromise = inflightThumbs.current.get(item.id);
    if (existingPromise) return existingPromise;

    const runBounded = async (): Promise<string | null> => {
      if (activeThumbTasks.current >= 6) {
        await new Promise<void>((resolve) => {
          thumbQueue.current.push(resolve);
        });
      }
      activeThumbTasks.current += 1;
      try {
        const uri = await getMediaThumbnailUri(item.contentUri, item.mediaType, 360);
        if (uri) {
          if (thumbMemoryCache.current.size >= THUMB_CACHE_LIMIT) {
            const oldestKey = thumbMemoryCache.current.keys().next().value;
            if (oldestKey) thumbMemoryCache.current.delete(oldestKey);
          }
          thumbMemoryCache.current.set(item.id, uri);
        }
        return uri;
      } finally {
        activeThumbTasks.current -= 1;
        const next = thumbQueue.current.shift();
        if (next) next();
      }
    };

    const task = runBounded().finally(() => {
      inflightThumbs.current.delete(item.id);
    });

    inflightThumbs.current.set(item.id, task);
    return task;
  }, []);

  const toggleFavorite = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    for (const id of ids) {
      toggleFavoriteRust(id).catch(() => {});
    }
    setFavoriteIds((prev) => {
      const next = new Set(prev);
      const allFavorited = ids.every((id) => next.has(id));
      for (const id of ids) {
        if (allFavorited) {
          next.delete(id);
        } else {
          next.add(id);
        }
      }
      setMediaItems((items) =>
        items.map((item) => ({
          ...item,
          isFavorite: next.has(item.id),
        }))
      );
      return next;
    });
  }, []);

  const shareItems = useCallback(async (items: MediaItem[]) => {
    if (items.length === 0) return false;
    const uris = items.map((i) => i.contentUri);
    const allPhotos = items.every((i) => i.mediaType === 'photo');
    const allVideos = items.every((i) => i.mediaType === 'video');
    const mimeType =
      items.length === 1
        ? items[0].mimeType
        : allPhotos
          ? 'image/*'
          : allVideos
            ? 'video/*'
            : '*/*';
    return shareMediaUris(uris, mimeType);
  }, []);

  const trashItems = useCallback(
    async (items: MediaItem[]) => {
      if (items.length === 0) return false;
      const ok = await requestTrashMediaItems(
        items.map((i) => ({
          id: i.id,
          contentUri: i.contentUri,
          filename: i.filename,
          mediaType: i.mediaType,
          mimeType: i.mimeType,
          sizeBytes: i.sizeBytes,
          durationMs: i.durationMs,
        })),
        true
      );
      if (ok) {
        const trashedIds = new Set(items.map((i) => i.id));
        setMediaItems((prev) => prev.filter((item) => !trashedIds.has(item.id)));
        setViewerQueueIds((prev) => prev.filter((id) => !trashedIds.has(id)));
        await refreshTrash();
      }
      return ok;
    },
    [refreshTrash]
  );

  const restoreTrashedItems = useCallback(
    async (items: TrashedMediaEntry[]) => {
      if (items.length === 0) return false;
      const ok = await requestTrashMediaItems(
        items.map((i) => ({
          id: i.id,
          contentUri: i.contentUri,
          filename: i.filename,
          mediaType: i.mediaType,
          mimeType: i.mimeType,
          sizeBytes: i.sizeBytes,
          durationMs: i.duration,
        })),
        false
      );
      if (ok) {
        await refreshLibrary();
      }
      return ok;
    },
    [refreshLibrary]
  );

  const permanentlyDeleteTrashedItems = useCallback(
    async (items: TrashedMediaEntry[]) => {
      if (items.length === 0) return false;
      const deleted = await requestDeleteMediaUris(items.map((i) => i.contentUri));
      if (deleted) {
        await removeTrashRecords(items.map((i) => i.id));
        await refreshTrash();
      }
      return deleted;
    },
    [refreshTrash]
  );

  const deleteItems = useCallback(
    async (items: MediaItem[]) => {
      if (items.length === 0) return false;
      const uris = items.map((i) => i.contentUri);
      const deleted = await requestDeleteMediaUris(uris);
      if (deleted) {
        const deletedIds = new Set(items.map((i) => i.id));
        setMediaItems((prev) => prev.filter((item) => !deletedIds.has(item.id)));
        setViewerQueueIds((prev) => prev.filter((id) => !deletedIds.has(id)));
        await refreshLibrary();
      }
      return deleted;
    },
    [refreshLibrary]
  );

  const createCustomAlbum = useCallback(
    (name: string, initialMediaIds: string[] = []): CustomAlbumRecord => {
      const cleanName = name.trim() || 'Untitled Album';
      const record: CustomAlbumRecord = {
        id: `custom_${Date.now()}`,
        name: cleanName,
        mediaIds: Array.from(new Set(initialMediaIds)),
        createdAt: Date.now(),
      };
      setCustomAlbums((prev) => [record, ...prev]);
      return record;
    },
    []
  );

  const addToCustomAlbum = useCallback((albumId: string, mediaIds: string[]) => {
    setCustomAlbums((prev) =>
      prev.map((album) => {
        if (album.id !== albumId) return album;
        const merged = Array.from(new Set([...album.mediaIds, ...mediaIds]));
        return { ...album, mediaIds: merged };
      })
    );
  }, []);

  const findMediaById = useCallback(
    (id: string) => mediaItems.find((item) => item.id === id),
    [mediaItems]
  );

  const value = useMemo<GalleryContextValue>(
    () => ({
      nativeAvailable,
      permissionStatus,
      isLoadingInitial,
      isLoadingMore,
      hasMore,
      mediaItems,
      albums,
      customAlbums,
      trashItemsList,
      favoriteIds,
      viewerQueueIds,
      setViewerQueueIds,
      requestPermissions,
      refreshLibrary,
      refreshTrash,
      loadMoreMedia,
      loadAlbumMedia,
      getThumbnailUri,
      toggleFavorite,
      shareItems,
      trashItems,
      restoreTrashedItems,
      permanentlyDeleteTrashedItems,
      deleteItems,
      createCustomAlbum,
      addToCustomAlbum,
      findMediaById,
    }),
    [
      addToCustomAlbum,
      albums,
      createCustomAlbum,
      customAlbums,
      deleteItems,
      favoriteIds,
      findMediaById,
      getThumbnailUri,
      hasMore,
      isLoadingInitial,
      isLoadingMore,
      loadAlbumMedia,
      loadMoreMedia,
      mediaItems,
      nativeAvailable,
      permanentlyDeleteTrashedItems,
      permissionStatus,
      refreshLibrary,
      refreshTrash,
      requestPermissions,
      restoreTrashedItems,
      shareItems,
      toggleFavorite,
      trashItems,
      trashItemsList,
      viewerQueueIds,
    ]
  );

  return (
    <GalleryContext.Provider value={value}>{children}</GalleryContext.Provider>
  );
}

export function useGallery(): GalleryContextValue {
  const ctx = useContext(GalleryContext);
  if (!ctx) {
    throw new Error('useGallery must be used within GalleryProvider');
  }
  return ctx;
}
