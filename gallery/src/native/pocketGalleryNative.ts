import {
  PocketGalleryNative,
  PocketGalleryQrScannerView,
  PocketGalleryVideoView,
  PocketGalleryZoomImageView,
  type NativeMediaMetadata,
  type NativeMediaPage,
  type NativeMediaStorageSummary,
  type NativeNetworkState,
  type NativeQrScannerViewProps,
  type NativeStorageVolumes,
  type NativeThumbnailCacheStats,
  type NativeVideoStatusEvent,
  type NativeVideoViewProps,
  type NativeZoomImageViewProps,
  type PickedDeviceMediaItem,
} from '../../modules/pocketgallery-native';
import type { AlbumItem, PermissionAccessLevel } from '@/types/media';

export {
  PocketGalleryQrScannerView,
  PocketGalleryVideoView,
  PocketGalleryZoomImageView,
};
export type {
  NativeMediaMetadata,
  NativeMediaPage,
  NativeMediaStorageSummary,
  NativeNetworkState,
  NativeQrScannerViewProps,
  NativeStorageVolumes,
  NativeThumbnailCacheStats,
  NativeVideoStatusEvent,
  NativeVideoViewProps,
  NativeZoomImageViewProps,
  PickedDeviceMediaItem,
};

export function isNativeModuleAvailable(): boolean {
  return PocketGalleryNative !== null;
}

export async function getMediaPermissionStatus(): Promise<PermissionAccessLevel> {
  if (!PocketGalleryNative) return 'undetermined';
  return PocketGalleryNative.getMediaPermissionStatusAsync();
}

export async function requestMediaPermissions(): Promise<PermissionAccessLevel> {
  if (!PocketGalleryNative) return 'denied';
  return PocketGalleryNative.requestMediaPermissionsAsync();
}

export async function queryDeviceMediaPage(
  limit: number,
  offset: number,
  albumId: string | null = null,
  modifiedAfterSec: number | null = null
): Promise<NativeMediaPage> {
  if (!PocketGalleryNative) {
    return { items: [], offset, limit, hasMore: false };
  }
  return PocketGalleryNative.queryMediaPageAsync(
    limit,
    offset,
    albumId,
    modifiedAfterSec
  );
}

export async function queryDeviceAlbums(): Promise<AlbumItem[]> {
  if (!PocketGalleryNative) return [];
  return PocketGalleryNative.queryAlbumsAsync();
}

export async function queryDeviceStorageSummary(
  largestLimit = 20
): Promise<NativeMediaStorageSummary | null> {
  if (!PocketGalleryNative) return null;
  return PocketGalleryNative.queryMediaStorageSummaryAsync(largestLimit);
}

export async function getDeviceStorageVolumes(): Promise<NativeStorageVolumes | null> {
  if (!PocketGalleryNative) return null;
  return PocketGalleryNative.getStorageVolumeStatsAsync();
}

export async function getMediaThumbnailUri(
  contentUri: string,
  mediaType: 'photo' | 'video',
  sizePx = 360
): Promise<string | null> {
  if (!PocketGalleryNative) return null;
  return PocketGalleryNative.getThumbnailUriAsync(contentUri, mediaType, sizePx);
}

export async function getThumbnailCacheStats(): Promise<NativeThumbnailCacheStats | null> {
  if (!PocketGalleryNative) return null;
  return PocketGalleryNative.getThumbnailCacheStatsAsync();
}

export async function clearThumbnailCache(): Promise<boolean> {
  if (!PocketGalleryNative) return false;
  return PocketGalleryNative.clearThumbnailCacheAsync();
}

export async function readMediaExifMetadata(
  contentUri: string
): Promise<NativeMediaMetadata | null> {
  if (!PocketGalleryNative) return null;
  return PocketGalleryNative.readMediaMetadataAsync(contentUri);
}

export async function shareMediaUris(
  contentUris: string[],
  mimeType: string | null = null
): Promise<boolean> {
  if (!PocketGalleryNative) return false;
  return PocketGalleryNative.shareMediaAsync(contentUris, mimeType);
}

export async function requestDeleteMediaUris(
  contentUris: string[]
): Promise<boolean> {
  if (!PocketGalleryNative) return false;
  return PocketGalleryNative.requestDeleteMediaAsync(contentUris);
}

export interface TrashedMediaEntry {
  id: string;
  contentUri: string;
  filename: string;
  mediaType: 'photo' | 'video';
  mimeType: string;
  sizeBytes: number;
  duration: number;
  trashedAt: number;
  expiresAt: number;
}

export async function requestTrashMediaItems(
  items: Array<{
    id: string;
    contentUri: string;
    filename: string;
    mediaType: 'photo' | 'video';
    mimeType: string;
    sizeBytes: number;
    durationMs: number;
  }>,
  trashed: boolean
): Promise<boolean> {
  if (!PocketGalleryNative) return false;
  return PocketGalleryNative.requestTrashMediaAsync(items, trashed);
}

export async function queryTrashedMediaItems(): Promise<TrashedMediaEntry[]> {
  if (!PocketGalleryNative) return [];
  const raw = await PocketGalleryNative.queryTrashItemsJsonAsync();
  const env = parseRustEnvelope<TrashedMediaEntry[]>(raw);
  return env.ok && env.data ? env.data : [];
}

export async function removeTrashRecords(ids: string[]): Promise<number> {
  if (!PocketGalleryNative) return 0;
  return PocketGalleryNative.removeTrashRecordsAsync(ids);
}

export async function setSecureSecret(
  key: string,
  value: string
): Promise<boolean> {
  if (!PocketGalleryNative) return false;
  return PocketGalleryNative.setSecureSecretAsync(key, value);
}

export async function getSecureSecret(key: string): Promise<string | null> {
  if (!PocketGalleryNative) return null;
  return PocketGalleryNative.getSecureSecretAsync(key);
}

export async function removeSecureSecret(key: string): Promise<boolean> {
  if (!PocketGalleryNative) return false;
  return PocketGalleryNative.removeSecureSecretAsync(key);
}

export function subscribeToMediaStoreChanges(
  onChanged: (timestamp: number) => void
): () => void {
  if (!PocketGalleryNative) return () => {};
  const sub = PocketGalleryNative.addListener('onMediaStoreChanged', (evt) => {
    onChanged(evt.timestamp);
  });
  return () => sub.remove();
}

export async function isRustCoreLoaded(): Promise<boolean> {
  if (!PocketGalleryNative) return false;
  return PocketGalleryNative.isRustCoreLoadedAsync();
}

export async function reconcileMediaIndex(): Promise<number> {
  if (!PocketGalleryNative) return 0;
  return PocketGalleryNative.reconcileMediaIndexAsync();
}

export interface RustEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export function parseRustEnvelope<T>(raw: string): RustEnvelope<T> {
  try {
    return JSON.parse(raw) as RustEnvelope<T>;
  } catch {
    return { ok: false, error: 'Invalid JSON from Rust core' };
  }
}

export async function getIndexedStorageBreakdown(largestLimit = 20): Promise<
  RustEnvelope<{
    photoCount: number;
    photoBytes: number;
    videoCount: number;
    videoBytes: number;
    otherCount: number;
    otherBytes: number;
    largestMedia: Array<{
      id: string;
      contentUri: string;
      filename: string;
      mediaType: 'photo' | 'video';
      mimeType: string;
      sizeBytes: number;
      width: number;
      height: number;
      duration: number;
      dateAdded: number;
      dateModified: number;
      albumId: string;
      albumName: string;
      isFavorite: boolean;
    }>;
  }>
> {
  if (!PocketGalleryNative) return { ok: false, error: 'Native module unavailable' };
  const raw = await PocketGalleryNative.getIndexedStorageJsonAsync(largestLimit);
  return parseRustEnvelope(raw);
}

export async function toggleFavoriteRust(mediaId: string): Promise<boolean | null> {
  if (!PocketGalleryNative) return null;
  return PocketGalleryNative.toggleFavoriteRustAsync(mediaId);
}

export async function remoteFetchMediaPage(
  endpoint: string,
  token: string | null,
  fingerprint: string | null,
  limit = 60,
  offset = 0
): Promise<
  RustEnvelope<{
    items: Array<{
      id: string;
      filename: string;
      mediaType: 'photo' | 'video';
      mimeType: string;
      sizeBytes: number;
      width: number;
      height: number;
      durationMs: number;
      dateModified: number;
      albumId?: string | null;
      sha256?: string | null;
      isFavorite?: boolean;
    }>;
    total: number;
    hasMore: boolean;
  }>
> {
  if (!PocketGalleryNative) return { ok: false, error: 'Native module unavailable' };
  const raw = await PocketGalleryNative.remoteFetchMediaPageAsync(
    endpoint,
    token,
    fingerprint,
    limit,
    offset
  );
  return parseRustEnvelope(raw);
}

export async function remoteFetchAlbums(
  endpoint: string,
  token: string | null,
  fingerprint: string | null
): Promise<
  RustEnvelope<
    Array<{
      id: string;
      name: string;
      mediaCount: number;
      coverMediaId?: string | null;
    }>
  >
> {
  if (!PocketGalleryNative) return { ok: false, error: 'Native module unavailable' };
  const raw = await PocketGalleryNative.remoteFetchAlbumsAsync(
    endpoint,
    token,
    fingerprint
  );
  return parseRustEnvelope(raw);
}

export async function remoteFetchStorage(
  endpoint: string,
  token: string | null,
  fingerprint: string | null
): Promise<
  RustEnvelope<{
    totalBytes: number;
    usedBytes: number;
    availableBytes: number;
    photoBytes: number;
    videoBytes: number;
  }>
> {
  if (!PocketGalleryNative) return { ok: false, error: 'Native module unavailable' };
  const raw = await PocketGalleryNative.remoteFetchStorageAsync(
    endpoint,
    token,
    fingerprint
  );
  return parseRustEnvelope(raw);
}

export async function remoteDownloadMedia(
  endpoint: string,
  token: string | null,
  fingerprint: string | null,
  mediaId: string,
  filename: string,
  expectedSha256: string | null = null
): Promise<
  RustEnvelope<{
    outputPath: string;
    bytesWritten: number;
    sha256Hex: string;
    resumed: boolean;
  }>
> {
  if (!PocketGalleryNative) return { ok: false, error: 'Native module unavailable' };
  const raw = await PocketGalleryNative.remoteDownloadMediaAsync(
    endpoint,
    token,
    fingerprint,
    mediaId,
    filename,
    expectedSha256
  );
  return parseRustEnvelope(raw);
}

export async function getNetworkStatus(): Promise<NativeNetworkState> {
  if (!PocketGalleryNative) return { connected: false, transport: 'none' };
  return PocketGalleryNative.getNetworkStatusAsync();
}

export async function requestCameraPermission(): Promise<boolean> {
  if (!PocketGalleryNative) return false;
  return PocketGalleryNative.requestCameraPermissionAsync();
}

export function subscribeToNetworkChanges(
  onChanged: (state: NativeNetworkState) => void
): () => void {
  if (!PocketGalleryNative) return () => {};
  const sub = PocketGalleryNative.addListener('onNetworkChanged', onChanged);
  return () => sub.remove();
}

export async function saveServerConnectionRust(
  recordJson: string
): Promise<boolean> {
  if (!PocketGalleryNative) return false;
  const raw = await PocketGalleryNative.saveServerConnectionRustAsync(recordJson);
  return parseRustEnvelope(raw).ok;
}

export async function downloadDirectRemoteUrl(
  url: string,
  token: string | null,
  filename: string
): Promise<
  RustEnvelope<{
    outputPath: string;
    bytesWritten: number;
    sha256Hex: string;
    resumed: boolean;
  }>
> {
  if (!PocketGalleryNative) return { ok: false, error: 'Native module unavailable' };
  const raw = await PocketGalleryNative.downloadDirectUrlAsync(
    url,
    token,
    filename
  );
  return parseRustEnvelope(raw);
}

export async function uploadLocalMediaToServer(
  uploadUrl: string,
  token: string | null,
  contentUri: string,
  mimeType: string | null
): Promise<{ ok: boolean; status?: number; body?: string; error?: string }> {
  if (!PocketGalleryNative) {
    return { ok: false, error: 'Native module unavailable' };
  }
  const raw = await PocketGalleryNative.uploadMediaToServerAsync(
    uploadUrl,
    token,
    contentUri,
    mimeType
  );
  try {
    return JSON.parse(raw) as {
      ok: boolean;
      status?: number;
      body?: string;
      error?: string;
    };
  } catch {
    return { ok: false, error: 'Invalid upload response' };
  }
}

export async function uploadLocalMediaChunkedV1(
  baseUrl: string,
  token: string | null,
  contentUri: string,
  fileName: string,
  mimeType: string | null
): Promise<{ ok: boolean; status?: number; body?: string; error?: string }> {
  if (!PocketGalleryNative) {
    return { ok: false, error: 'Native module unavailable' };
  }
  const raw = await PocketGalleryNative.uploadMediaChunkedV1Async(
    baseUrl,
    token,
    contentUri,
    fileName,
    mimeType
  );
  try {
    return JSON.parse(raw) as {
      ok: boolean;
      status?: number;
      body?: string;
      error?: string;
    };
  } catch {
    return { ok: false, error: 'Invalid upload response' };
  }
}

export async function pickDeviceMediaForUpload(): Promise<PickedDeviceMediaItem[]> {
  if (!PocketGalleryNative) return [];
  return PocketGalleryNative.pickDeviceMediaAsync();
}
