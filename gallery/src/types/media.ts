export type MediaType = 'photo' | 'video';

export type ThemePreference = 'system' | 'light' | 'dark';

export type LibraryGrouping = 'all' | 'months' | 'years';

export type SortOrder = 'date_desc' | 'date_asc' | 'size_desc' | 'name_asc';

export type PermissionAccessLevel = 'granted' | 'limited' | 'denied' | 'undetermined';

export interface MediaItem {
  id: string;
  contentUri: string;
  filename: string;
  mediaType: MediaType;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  durationMs: number;
  dateAdded: number;
  dateModified: number;
  albumId: string;
  albumName: string;
  isFavorite: boolean;
  thumbnailUri?: string;
}

export type AlbumKind =
  | 'camera'
  | 'screenshots'
  | 'downloads'
  | 'whatsapp'
  | 'folder'
  | 'custom'
  | 'favorites'
  | 'recent';

export interface AlbumItem {
  id: string;
  name: string;
  kind: AlbumKind;
  folderUri: string;
  mediaCount: number;
  coverUri?: string;
  dateModified: number;
}

export interface StorageVolumeStats {
  label: string;
  path: string;
  isRemovable: boolean;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
}

export interface IndexedMediaBreakdown {
  photoCount: number;
  photoBytes: number;
  videoCount: number;
  videoBytes: number;
  otherCount: number;
  otherBytes: number;
}

export interface StorageSnapshot {
  internal: StorageVolumeStats;
  externalSd: StorageVolumeStats | null;
  indexedBreakdown: IndexedMediaBreakdown;
  largestMedia: MediaItem[];
  measuredAt: number;
}

export type ServerConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'offline'
  | 'error';

export interface ServerConnection {
  id: string;
  serverName: string;
  endpoint: string;
  certificateFingerprint: string;
  viaTailscale: boolean;
  lastConnectedAt?: number;
}
