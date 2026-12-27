import React from 'react';
import {
  EventSubscription,
  requireNativeViewManager,
  requireOptionalNativeModule,
} from 'expo-modules-core';
import type { ViewProps } from 'react-native';
import type {
  AlbumItem,
  MediaItem,
  PermissionAccessLevel,
  StorageVolumeStats,
} from '@/types/media';

export interface NativeMediaPage {
  items: Omit<MediaItem, 'isFavorite'>[];
  offset: number;
  limit: number;
  hasMore: boolean;
}

export interface NativeStorageVolumes {
  internal: StorageVolumeStats;
  externalSd: StorageVolumeStats | null;
  measuredAt: number;
}

export interface NativeMediaStorageSummary {
  photoCount: number;
  photoBytes: number;
  videoCount: number;
  videoBytes: number;
  otherCount: number;
  otherBytes: number;
  largestMedia: Omit<MediaItem, 'isFavorite'>[];
}

export interface NativeMediaMetadata {
  contentUri: string;
  dateTimeOriginal?: string | null;
  cameraMake?: string | null;
  cameraModel?: string | null;
  aperture?: string | null;
  exposureTime?: string | null;
  iso?: string | null;
  focalLength?: string | null;
  orientation?: number;
  latitude?: number;
  longitude?: number;
  inaccessible?: boolean;
}

export interface NativeThumbnailCacheStats {
  fileCount: number;
  totalBytes: number;
  cacheDir: string;
}

export interface NativeZoomImageViewProps extends ViewProps {
  uri: string | null;
  highRes?: boolean;
  onSingleTap?: (event: { nativeEvent: { x: number; y: number } }) => void;
  onZoomChange?: (event: { nativeEvent: { scale: number } }) => void;
}

export interface NativeVideoStatusEvent {
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
  isBuffering: boolean;
  error: string | null;
}

export interface NativeVideoViewProps extends ViewProps {
  uri: string | null;
  paused?: boolean;
  seekToMs?: number;
  headersJson?: string;
  onStatus?: (event: { nativeEvent: NativeVideoStatusEvent }) => void;
  onTap?: (event: { nativeEvent: { x: number; y: number } }) => void;
}

export interface NativeNetworkState {
  connected: boolean;
  transport: 'wifi' | 'cellular' | 'vpn' | 'ethernet' | 'other' | 'none';
}

export interface PickedDeviceMediaItem {
  contentUri: string;
  filename: string;
  mimeType: string;
  mediaType: 'photo' | 'video';
  sizeBytes: number;
}

export interface NativeQrScannerViewProps extends ViewProps {
  active?: boolean;
  onQrScanned?: (event: { nativeEvent: { value: string } }) => void;
}

interface PocketGalleryNativeModuleSpec {
  getMediaPermissionStatusAsync(): Promise<PermissionAccessLevel>;
  requestMediaPermissionsAsync(): Promise<PermissionAccessLevel>;
  queryMediaPageAsync(
    limit: number,
    offset: number,
    albumId: string | null,
    modifiedAfterSec: number | null
  ): Promise<NativeMediaPage>;
  queryAlbumsAsync(): Promise<AlbumItem[]>;
  queryMediaStorageSummaryAsync(
    largestLimit: number | null
  ): Promise<NativeMediaStorageSummary>;
  getStorageVolumeStatsAsync(): Promise<NativeStorageVolumes>;
  getThumbnailUriAsync(
    contentUri: string,
    mediaType: 'photo' | 'video',
    sizePx: number | null
  ): Promise<string | null>;
  getThumbnailCacheStatsAsync(): Promise<NativeThumbnailCacheStats>;
  clearThumbnailCacheAsync(): Promise<boolean>;
  readMediaMetadataAsync(contentUri: string): Promise<NativeMediaMetadata>;
  shareMediaAsync(
    contentUris: string[],
    mimeType: string | null
  ): Promise<boolean>;
  pickDeviceMediaAsync(): Promise<PickedDeviceMediaItem[]>;
  requestDeleteMediaAsync(contentUris: string[]): Promise<boolean>;
  requestTrashMediaAsync(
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
  ): Promise<boolean>;
  queryTrashItemsJsonAsync(): Promise<string>;
  removeTrashRecordsAsync(ids: string[]): Promise<number>;
  setSecureSecretAsync(key: string, value: string): Promise<boolean>;
  getSecureSecretAsync(key: string): Promise<string | null>;
  removeSecureSecretAsync(key: string): Promise<boolean>;
  isRustCoreLoadedAsync(): Promise<boolean>;
  reconcileMediaIndexAsync(): Promise<number>;
  queryIndexedMediaJsonAsync(queryJson: string): Promise<string>;
  toggleFavoriteRustAsync(mediaId: string): Promise<boolean | null>;
  getIndexedStorageJsonAsync(largestLimit: number | null): Promise<string>;
  createCustomAlbumRustAsync(albumId: string, name: string): Promise<string>;
  addToCustomAlbumRustAsync(albumId: string, mediaIds: string[]): Promise<string>;
  queryCustomAlbumMediaRustAsync(albumId: string): Promise<string>;
  remoteFetchMediaPageAsync(
    endpoint: string,
    token: string | null,
    fingerprint: string | null,
    limit: number,
    offset: number
  ): Promise<string>;
  remoteFetchAlbumsAsync(
    endpoint: string,
    token: string | null,
    fingerprint: string | null
  ): Promise<string>;
  remoteFetchStorageAsync(
    endpoint: string,
    token: string | null,
    fingerprint: string | null
  ): Promise<string>;
  remoteDownloadMediaAsync(
    endpoint: string,
    token: string | null,
    fingerprint: string | null,
    mediaId: string,
    filename: string,
    expectedSha256: string | null
  ): Promise<string>;
  downloadDirectUrlAsync(
    url: string,
    token: string | null,
    filename: string
  ): Promise<string>;
  uploadMediaToServerAsync(
    uploadUrl: string,
    token: string | null,
    contentUri: string,
    mimeType: string | null
  ): Promise<string>;
  uploadMediaChunkedV1Async(
    baseUrl: string,
    token: string | null,
    contentUri: string,
    fileName: string,
    mimeType: string | null
  ): Promise<string>;
  getNetworkStatusAsync(): Promise<NativeNetworkState>;
  requestCameraPermissionAsync(): Promise<boolean>;
  saveServerConnectionRustAsync(recordJson: string): Promise<string>;
  addListener(
    eventName: 'onMediaStoreChanged',
    listener: (event: { timestamp: number }) => void
  ): EventSubscription;
  addListener(
    eventName: 'onNetworkChanged',
    listener: (event: NativeNetworkState) => void
  ): EventSubscription;
}

export const PocketGalleryNative =
  requireOptionalNativeModule<PocketGalleryNativeModuleSpec>('PocketGalleryNative');

export const PocketGalleryZoomImageView: React.ComponentType<NativeZoomImageViewProps> | null =
  PocketGalleryNative
    ? requireNativeViewManager<NativeZoomImageViewProps>(
        'PocketGalleryNative',
        'PocketGalleryZoomImageView'
      )
    : null;

export const PocketGalleryVideoView: React.ComponentType<NativeVideoViewProps> | null =
  PocketGalleryNative
    ? requireNativeViewManager<NativeVideoViewProps>(
        'PocketGalleryNative',
        'PocketGalleryVideoView'
      )
    : null;

export const PocketGalleryQrScannerView: React.ComponentType<NativeQrScannerViewProps> | null =
  PocketGalleryNative
    ? requireNativeViewManager<NativeQrScannerViewProps>(
        'PocketGalleryNative',
        'PocketGalleryQrScannerView'
      )
    : null;
