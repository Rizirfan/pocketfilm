import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { showAppAlert } from '@/components/AppAlert';
import {
  BackIcon,
  CloseIcon,
  HeartIcon,
  InfoIcon,
  PauseIcon,
  PlayIcon,
  ServerIcon,
  ShareIcon,
  TrashIcon,
} from '@/components/Icons';
import {
  loadPairedServer,
  shareLocalItemsToPocketNode,
} from '@/services/pocketnode';
import {
  PocketGalleryVideoView,
  PocketGalleryZoomImageView,
  readMediaExifMetadata,
  type NativeMediaMetadata,
  type NativeVideoStatusEvent,
} from '@/native/pocketGalleryNative';
import { useGallery } from '@/store/galleryStore';
import { MIN_TOUCH_TARGET } from '@/theme/tokens';
import type { MediaItem } from '@/types/media';
import { formatBytes, formatDuration, formatFullDateTime } from '@/utils/format';

export default function MediaViewerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const {
    mediaItems,
    viewerQueueIds,
    findMediaById,
    toggleFavorite,
    shareItems,
    trashItems,
  } = useGallery();

  const items = useMemo<MediaItem[]>(() => {
    if (viewerQueueIds.length > 0) {
      const resolved = viewerQueueIds
        .map((qid) => findMediaById(qid))
        .filter((item): item is MediaItem => Boolean(item));
      if (resolved.length > 0) return resolved;
    }
    return mediaItems;
  }, [findMediaById, mediaItems, viewerQueueIds]);

  const initialIndex = useMemo(() => {
    const idx = items.findIndex((item) => item.id === id);
    return idx >= 0 ? idx : 0;
  }, [id, items]);

  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [highResMode, setHighResMode] = useState(false);
  const [infoVisible, setInfoVisible] = useState(false);
  const [hasServer, setHasServer] = useState(false);
  const [sendingToServer, setSendingToServer] = useState(false);
  const [exifMetadata, setExifMetadata] = useState<NativeMediaMetadata | null>(
    null
  );
  const [videoPaused, setVideoPaused] = useState(false);
  const [seekTargetMs, setSeekTargetMs] = useState<number | undefined>(undefined);
  const [videoStatus, setVideoStatus] = useState<NativeVideoStatusEvent>({
    isPlaying: false,
    positionMs: 0,
    durationMs: 0,
    isBuffering: false,
    error: null,
  });

  const currentItem = items[currentIndex];
  const scrubberWidthRef = useRef(0);

  useEffect(() => {
    loadPairedServer()
      .then((res) => setHasServer(Boolean(res.config)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    setHighResMode(false);
    setExifMetadata(null);
    setVideoPaused(false);
    setSeekTargetMs(undefined);
    setVideoStatus({
      isPlaying: false,
      positionMs: 0,
      durationMs: currentItem?.durationMs ?? 0,
      isBuffering: false,
      error: null,
    });
  }, [currentItem?.durationMs, currentItem?.id]);

  const openInfo = useCallback(async () => {
    if (!currentItem) return;
    setInfoVisible(true);
    if (currentItem.mediaType === 'photo') {
      const meta = await readMediaExifMetadata(currentItem.contentUri);
      setExifMetadata(meta);
    }
  }, [currentItem]);

  const handleDelete = useCallback(() => {
    if (!currentItem) return;
    showAppAlert(
      'Move to Trash?',
      `"${currentItem.filename}" will stay in Trash for 30 days before permanent deletion.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Move to Trash',
          style: 'destructive',
          onPress: async () => {
            const ok = await trashItems([currentItem]);
            if (ok && items.length <= 1) {
              router.back();
            }
          },
        },
      ]
    );
  }, [currentItem, items.length, trashItems]);

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: Array<{ index?: number | null }> }) => {
      if (viewableItems.length > 0 && viewableItems[0].index != null) {
        setCurrentIndex(viewableItems[0].index);
      }
    }
  ).current;

  const viewabilityConfig = useRef({
    itemVisiblePercentThreshold: 60,
  }).current;

  const renderPage = useCallback(
    ({ item, index }: { item: MediaItem; index: number }) => {
      const isActive = index === currentIndex;
      if (item.mediaType === 'video') {
        return (
          <View style={[styles.page, { width, height }]}>
            {PocketGalleryVideoView && isActive ? (
              <PocketGalleryVideoView
                style={styles.fill}
                uri={item.contentUri}
                paused={videoPaused}
                seekToMs={seekTargetMs}
                onStatus={(e) => setVideoStatus(e.nativeEvent)}
                onTap={() => setChromeVisible((v) => !v)}
              />
            ) : (
              <Pressable
                onPress={() => setChromeVisible((v) => !v)}
                style={styles.centerFallback}
              >
                <Text style={styles.fallbackText}>
                  {isActive
                    ? 'Native Media3 video player requires custom Android build'
                    : item.filename}
                </Text>
              </Pressable>
            )}
          </View>
        );
      }

      return (
        <View style={[styles.page, { width, height }]}>
          {PocketGalleryZoomImageView ? (
            <PocketGalleryZoomImageView
              style={styles.fill}
              uri={item.contentUri}
              highRes={isActive && highResMode}
              onSingleTap={() => setChromeVisible((v) => !v)}
            />
          ) : (
            <Pressable
              onPress={() => setChromeVisible((v) => !v)}
              style={styles.fill}
            >
              <Image
                source={{ uri: item.contentUri }}
                style={styles.fill}
                resizeMode="contain"
              />
            </Pressable>
          )}
        </View>
      );
    },
    [currentIndex, height, highResMode, seekTargetMs, videoPaused, width]
  );

  if (!currentItem) {
    return (
      <View style={[styles.root, styles.centerFallback]}>
        <StatusBar style="light" />
        <Text style={styles.fallbackText}>Media not available</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.back()}
          style={styles.backFallbackBtn}
        >
          <Text style={styles.backFallbackText}>Go Back</Text>
        </Pressable>
      </View>
    );
  }

  const effectiveDuration =
    videoStatus.durationMs > 0 ? videoStatus.durationMs : currentItem.durationMs;
  const progressRatio =
    effectiveDuration > 0
      ? Math.min(1, Math.max(0, videoStatus.positionMs / effectiveDuration))
      : 0;

  return (
    <View style={styles.root}>
      <StatusBar style="light" />

      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        renderItem={renderPage}
        horizontal
        pagingEnabled
        initialScrollIndex={initialIndex}
        getItemLayout={(_data, idx) => ({
          length: width,
          offset: width * idx,
          index: idx,
        })}
        showsHorizontalScrollIndicator={false}
        windowSize={3}
        maxToRenderPerBatch={2}
        initialNumToRender={1}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
      />

      {chromeVisible ? (
        <View
          style={[
            styles.topOverlay,
            { paddingTop: insets.top + 6 },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to gallery"
            onPress={() => router.back()}
            style={styles.circleButton}
          >
            <BackIcon color="#FFFFFF" size={22} />
          </Pressable>

          <View style={styles.titleBlock}>
            <Text style={styles.titleText} numberOfLines={1}>
              {currentItem.filename}
            </Text>
            <Text style={styles.subtitleText} numberOfLines={1}>
              {formatFullDateTime(currentItem.dateModified || currentItem.dateAdded)}
            </Text>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Media details"
            onPress={() => {
              openInfo().catch(() => {});
            }}
            style={styles.circleButton}
          >
            <InfoIcon color="#FFFFFF" size={20} />
          </Pressable>
        </View>
      ) : null}

      {chromeVisible ? (
        <View
          style={[
            styles.bottomOverlay,
            { paddingBottom: Math.max(insets.bottom, 14) },
          ]}
        >
          {currentItem.mediaType === 'video' ? (
            <View style={styles.videoControls}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={videoPaused ? 'Play video' : 'Pause video'}
                onPress={() => setVideoPaused((p) => !p)}
                style={styles.circleButton}
              >
                {videoStatus.isBuffering ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : videoPaused || !videoStatus.isPlaying ? (
                  <PlayIcon color="#FFFFFF" size={22} />
                ) : (
                  <PauseIcon color="#FFFFFF" size={22} />
                )}
              </Pressable>

              <Text style={styles.timeText}>
                {formatDuration(videoStatus.positionMs)}
              </Text>

              <Pressable
                accessibilityRole="adjustable"
                accessibilityLabel="Seek video timeline"
                onLayout={(e) => {
                  scrubberWidthRef.current = e.nativeEvent.layout.width;
                }}
                onPress={(e) => {
                  const w = scrubberWidthRef.current;
                  if (w > 0 && effectiveDuration > 0) {
                    const ratio = Math.min(
                      1,
                      Math.max(0, e.nativeEvent.locationX / w)
                    );
                    setSeekTargetMs(Math.floor(ratio * effectiveDuration));
                  }
                }}
                style={styles.scrubberHitArea}
              >
                <View style={styles.scrubberTrack}>
                  <View
                    style={[
                      styles.scrubberFill,
                      { width: `${progressRatio * 100}%` },
                    ]}
                  />
                </View>
              </Pressable>

              <Text style={styles.timeText}>
                {formatDuration(effectiveDuration)}
              </Text>
            </View>
          ) : null}

          <View style={styles.actionRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Share media"
              onPress={() => {
                shareItems([currentItem]).catch(() => {});
              }}
              style={styles.bottomAction}
            >
              <ShareIcon color="#FFFFFF" size={21} />
            </Pressable>

            {hasServer ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Send to PocketNode server"
                disabled={sendingToServer}
                onPress={() => {
                  setSendingToServer(true);
                  shareLocalItemsToPocketNode([currentItem])
                    .then((res) => {
                      showAppAlert(
                        'PocketNode',
                        res.uploaded > 0
                          ? `Sent "${currentItem.filename}" to your PocketNode server.`
                          : res.error ?? 'Upload failed'
                      );
                    })
                    .finally(() => setSendingToServer(false))
                    .catch(() => setSendingToServer(false));
                }}
                style={styles.bottomAction}
              >
                {sendingToServer ? (
                  <ActivityIndicator color="#0A84FF" size="small" />
                ) : (
                  <ServerIcon color="#FFFFFF" size={21} />
                )}
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                currentItem.isFavorite ? 'Unfavorite media' : 'Favorite media'
              }
              onPress={() => toggleFavorite([currentItem.id])}
              style={styles.bottomAction}
            >
              <HeartIcon
                color={currentItem.isFavorite ? '#FF453A' : '#FFFFFF'}
                size={21}
                filled={currentItem.isFavorite}
              />
            </Pressable>

            {currentItem.mediaType === 'photo' ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Load original resolution"
                onPress={() => setHighResMode((v) => !v)}
                style={[
                  styles.hdBadge,
                  highResMode && { backgroundColor: '#0A84FF' },
                ]}
              >
                <Text style={styles.hdText}>
                  {highResMode ? 'ORIG' : 'FIT'}
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Delete media"
              onPress={handleDelete}
              style={styles.bottomAction}
            >
              <TrashIcon color="#FFFFFF" size={21} />
            </Pressable>
          </View>
        </View>
      ) : null}

      <Modal
        visible={infoVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setInfoVisible(false)}
      >
        <View style={styles.sheetBackdrop}>
          <View
            style={[
              styles.sheetCard,
              { paddingBottom: Math.max(insets.bottom, 20) },
            ]}
          >
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Details</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close details"
                onPress={() => setInfoVisible(false)}
                style={styles.circleButton}
              >
                <CloseIcon color="#FFFFFF" size={20} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.sheetRows}>
              <DetailRow label="Filename" value={currentItem.filename} />
              <DetailRow label="Album" value={currentItem.albumName || 'Device'} />
              <DetailRow
                label="Dimensions"
                value={
                  currentItem.width > 0
                    ? `${currentItem.width} × ${currentItem.height}`
                    : 'Unknown'
                }
              />
              <DetailRow
                label="File Size"
                value={formatBytes(currentItem.sizeBytes)}
              />
              <DetailRow label="MIME Type" value={currentItem.mimeType} />
              {currentItem.mediaType === 'video' ? (
                <DetailRow
                  label="Duration"
                  value={formatDuration(currentItem.durationMs)}
                />
              ) : null}
              {exifMetadata?.cameraMake || exifMetadata?.cameraModel ? (
                <DetailRow
                  label="Camera"
                  value={`${exifMetadata.cameraMake ?? ''} ${exifMetadata.cameraModel ?? ''}`.trim()}
                />
              ) : null}
              {exifMetadata?.aperture || exifMetadata?.iso ? (
                <DetailRow
                  label="Exposure"
                  value={[
                    exifMetadata.focalLength ? `${exifMetadata.focalLength}mm` : null,
                    exifMetadata.aperture ? `f/${exifMetadata.aperture}` : null,
                    exifMetadata.exposureTime ? `${exifMetadata.exposureTime}s` : null,
                    exifMetadata.iso ? `ISO ${exifMetadata.iso}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                />
              ) : null}
              {exifMetadata?.latitude != null && exifMetadata?.longitude != null ? (
                <DetailRow
                  label="Location"
                  value={`${exifMetadata.latitude.toFixed(5)}, ${exifMetadata.longitude.toFixed(5)}`}
                />
              ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000000',
  },
  page: {
    backgroundColor: '#000000',
  },
  fill: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  centerFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  fallbackText: {
    color: '#CCCCCC',
    fontSize: 15,
    textAlign: 'center',
  },
  backFallbackBtn: {
    marginTop: 16,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: 20,
    borderRadius: 999,
    backgroundColor: '#0A84FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backFallbackText: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  topOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(0,0,0,0.48)',
    paddingHorizontal: 12,
    paddingBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  titleBlock: {
    flex: 1,
  },
  titleText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
  },
  subtitleText: {
    color: '#CCCCCC',
    fontSize: 12,
  },
  circleButton: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(0,0,0,0.52)',
    paddingTop: 8,
    paddingHorizontal: 16,
    gap: 8,
  },
  videoControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  scrubberHitArea: {
    flex: 1,
    height: MIN_TOUCH_TARGET,
    justifyContent: 'center',
  },
  scrubberTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.32)',
    overflow: 'hidden',
  },
  scrubberFill: {
    height: 4,
    backgroundColor: '#0A84FF',
  },
  timeText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  bottomAction: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hdBadge: {
    minHeight: 30,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hdText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  sheetBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  sheetCard: {
    backgroundColor: '#252529',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    maxHeight: '70%',
    paddingTop: 12,
    paddingHorizontal: 18,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  sheetTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '600',
  },
  sheetRows: {
    gap: 12,
    paddingBottom: 16,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 16,
  },
  detailLabel: {
    color: '#AAAAAA',
    fontSize: 14,
  },
  detailValue: {
    color: '#FFFFFF',
    fontSize: 14,
    flexShrink: 1,
    textAlign: 'right',
  },
});
