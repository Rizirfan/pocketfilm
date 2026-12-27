import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { TopBar } from '@/components/TopBar';
import { EmptyState } from '@/components/EmptyState';
import { ChevronRightIcon, StorageIcon } from '@/components/Icons';
import {
  clearThumbnailCache,
  getDeviceStorageVolumes,
  getIndexedStorageBreakdown,
  getThumbnailCacheStats,
  isNativeModuleAvailable,
  queryDeviceStorageSummary,
  type NativeThumbnailCacheStats,
} from '@/native/pocketGalleryNative';
import { useGallery } from '@/store/galleryStore';
import { useAppTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH_TARGET } from '@/theme/tokens';
import type { MediaItem, StorageSnapshot, StorageVolumeStats } from '@/types/media';
import { formatBytes } from '@/utils/format';

export default function StorageScreen() {
  const { theme } = useAppTheme();
  const { permissionStatus, requestPermissions } = useGallery();

  const nativeAvailable = isNativeModuleAvailable();
  const [snapshot, setSnapshot] = useState<StorageSnapshot | null>(null);
  const [thumbStats, setThumbStats] = useState<NativeThumbnailCacheStats | null>(null);
  const [indexSource, setIndexSource] = useState<'rust_sqlite' | 'mediastore'>('mediastore');
  const [loading, setLoading] = useState<boolean>(true);

  const loadStorage = useCallback(async () => {
    if (!nativeAvailable) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [volumes, cacheStats, rustRes] = await Promise.all([
        getDeviceStorageVolumes(),
        getThumbnailCacheStats(),
        getIndexedStorageBreakdown(5),
      ]);
      setThumbStats(cacheStats);

      if (!volumes) {
        setLoading(false);
        return;
      }

      let breakdown = {
        photoCount: 0,
        photoBytes: 0,
        videoCount: 0,
        videoBytes: 0,
        otherCount: 0,
        otherBytes: 0,
      };
      let largestMedia: MediaItem[] = [];

      if (rustRes.ok && rustRes.data && (rustRes.data.photoCount > 0 || rustRes.data.videoCount > 0)) {
        setIndexSource('rust_sqlite');
        breakdown = {
          photoCount: rustRes.data.photoCount,
          photoBytes: rustRes.data.photoBytes,
          videoCount: rustRes.data.videoCount,
          videoBytes: rustRes.data.videoBytes,
          otherCount: rustRes.data.otherCount,
          otherBytes: rustRes.data.otherBytes,
        };
        largestMedia = rustRes.data.largestMedia.map((m) => ({
          ...m,
          durationMs: m.duration,
        }));
      } else if (permissionStatus === 'granted' || permissionStatus === 'limited') {
        const direct = await queryDeviceStorageSummary(5);
        if (direct) {
          setIndexSource('mediastore');
          breakdown = {
            photoCount: direct.photoCount,
            photoBytes: direct.photoBytes,
            videoCount: direct.videoCount,
            videoBytes: direct.videoBytes,
            otherCount: direct.otherCount,
            otherBytes: direct.otherBytes,
          };
          largestMedia = direct.largestMedia.map((m) => ({
            ...m,
            isFavorite: false,
          }));
        }
      }

      setSnapshot({
        internal: volumes.internal,
        externalSd: volumes.externalSd,
        indexedBreakdown: breakdown,
        largestMedia,
        measuredAt: volumes.measuredAt,
      });
    } finally {
      setLoading(false);
    }
  }, [nativeAvailable, permissionStatus]);

  useEffect(() => {
    loadStorage().catch(() => setLoading(false));
  }, [loadStorage]);

  const handleClearThumbCache = () => {
    clearThumbnailCache()
      .then(() => loadStorage())
      .catch(() => {});
  };

  const renderVolumeCard = (vol: StorageVolumeStats) => {
    const usedRatio =
      vol.totalBytes > 0
        ? Math.min(1, Math.max(0, vol.usedBytes / vol.totalBytes))
        : 0;
    return (
      <View
        key={vol.path}
        style={[styles.card, { backgroundColor: theme.colors.surface }]}
      >
        <View style={styles.volumeHeader}>
          <Text
            style={[
              theme.typography.bodyMedium,
              { color: theme.colors.textPrimary },
            ]}
          >
            {vol.label}
          </Text>
          <Text
            style={[
              theme.typography.calloutMedium,
              { color: theme.colors.textSecondary },
            ]}
          >
            {formatBytes(vol.usedBytes)} / {formatBytes(vol.totalBytes)}
          </Text>
        </View>

        <View
          style={[
            styles.progressTrack,
            { backgroundColor: theme.colors.surfaceSubtle },
          ]}
        >
          <View
            style={[
              styles.progressFill,
              {
                width: `${usedRatio * 100}%`,
                backgroundColor:
                  usedRatio > 0.9 ? theme.colors.danger : theme.colors.accent,
              },
            ]}
          />
        </View>

        <View style={styles.volumeMetaRow}>
          <Text
            style={[
              theme.typography.caption,
              { color: theme.colors.textSecondary },
            ]}
          >
            Available: {formatBytes(vol.availableBytes)}
          </Text>
          <Text
            style={[
              theme.typography.caption,
              { color: theme.colors.textTertiary },
            ]}
          >
            {(usedRatio * 100).toFixed(0)}% used
          </Text>
        </View>
      </View>
    );
  };

  const totalMediaCount = snapshot
    ? snapshot.indexedBreakdown.photoCount +
      snapshot.indexedBreakdown.videoCount +
      snapshot.indexedBreakdown.otherCount
    : 0;

  return (
    <View style={[styles.screen, { backgroundColor: theme.colors.background }]}>
      <TopBar title="Storage" />

      {!nativeAvailable ? (
        <EmptyState
          icon={<StorageIcon color={theme.colors.accent} size={28} filled />}
          title="Native Android Build Required"
          description="Device capacity (StatFs) and MediaStore storage analysis require the custom Android build."
        />
      ) : loading && !snapshot ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={theme.colors.accent} />
        </View>
      ) : !snapshot ? (
        <EmptyState
          icon={<StorageIcon color={theme.colors.accent} size={28} filled />}
          title="Storage Unavailable"
          description="Pull to refresh or grant media permissions to inspect storage."
          actionLabel="Refresh"
          onAction={() => {
            loadStorage().catch(() => {});
          }}
        />
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={loading}
              onRefresh={() => {
                loadStorage().catch(() => {});
              }}
              tintColor={theme.colors.accent}
            />
          }
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.section}>
            <Text
              style={[
                theme.typography.caption,
                { color: theme.colors.textSecondary },
              ]}
            >
              ACTUAL DEVICE CAPACITY (STATFS)
            </Text>
            {renderVolumeCard(snapshot.internal)}
            {snapshot.externalSd ? renderVolumeCard(snapshot.externalSd) : null}
          </View>

          <View style={styles.section}>
            <Text
              style={[
                theme.typography.caption,
                { color: theme.colors.textSecondary },
              ]}
            >
              INDEXED MEDIA ESTIMATES ({indexSource === 'rust_sqlite' ? 'SQLITE' : 'MEDIASTORE'})
            </Text>

            {permissionStatus !== 'granted' && permissionStatus !== 'limited' ? (
              <View
                style={[styles.card, { backgroundColor: theme.colors.surface }]}
              >
                <Text
                  style={[
                    theme.typography.callout,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  Media access is required to analyze photo and video sizes.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    requestPermissions().catch(() => {});
                  }}
                  style={[
                    styles.inlineButton,
                    { backgroundColor: theme.colors.accent },
                  ]}
                >
                  <Text style={styles.inlineButtonText}>Grant Media Access</Text>
                </Pressable>
              </View>
            ) : (
              <View
                style={[styles.card, { backgroundColor: theme.colors.surface }]}
              >
                <BreakdownRow
                  label="Photos"
                  count={`${snapshot.indexedBreakdown.photoCount} files`}
                  bytes={formatBytes(snapshot.indexedBreakdown.photoBytes)}
                  color={theme.colors.accent}
                />
                <View
                  style={[
                    styles.divider,
                    { backgroundColor: theme.colors.separator },
                  ]}
                />
                <BreakdownRow
                  label="Videos"
                  count={`${snapshot.indexedBreakdown.videoCount} files`}
                  bytes={formatBytes(snapshot.indexedBreakdown.videoBytes)}
                  color={theme.colors.success}
                />
                {snapshot.indexedBreakdown.otherCount > 0 ? (
                  <>
                    <View
                      style={[
                        styles.divider,
                        { backgroundColor: theme.colors.separator },
                      ]}
                    />
                    <BreakdownRow
                      label="Other Indexed Media"
                      count={`${snapshot.indexedBreakdown.otherCount} files`}
                      bytes={formatBytes(snapshot.indexedBreakdown.otherBytes)}
                      color={theme.colors.warning}
                    />
                  </>
                ) : null}
                <Text
                  style={[
                    theme.typography.caption,
                    { color: theme.colors.textTertiary, marginTop: 10 },
                  ]}
                >
                  Media figures are indexed estimates from MediaStore and do not
                  include Android system, app data, or non-media files measured by
                  StatFs.
                </Text>
              </View>
            )}
          </View>

          {totalMediaCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open largest media files"
              onPress={() => router.push('/largest-media')}
              style={({ pressed }) => [
                styles.optionRow,
                {
                  backgroundColor: pressed
                    ? theme.colors.surfaceSubtle
                    : theme.colors.surface,
                },
              ]}
            >
                <Text
                  style={[
                    theme.typography.bodyMedium,
                    { color: theme.colors.textPrimary, flex: 1 },
                  ]}
                >
                  Largest Media Files
                </Text>
              <ChevronRightIcon color={theme.colors.textTertiary} size={18} />
            </Pressable>
          ) : null}

          {thumbStats ? (
            <View style={styles.section}>
              <Text
                style={[
                  theme.typography.caption,
                  { color: theme.colors.textSecondary },
                ]}
              >
                APP THUMBNAIL CACHE
              </Text>
              <View
                style={[
                  styles.card,
                  styles.cacheRow,
                  { backgroundColor: theme.colors.surface },
                ]}
              >
                <View style={{ flex: 1 }}>
                  <Text
                    style={[
                      theme.typography.bodyMedium,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    {formatBytes(thumbStats.totalBytes)}
                  </Text>
                  <Text
                    style={[
                      theme.typography.caption,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    {thumbStats.fileCount} cached thumbnails
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear thumbnail cache"
                  onPress={handleClearThumbCache}
                  style={({ pressed }) => [
                    styles.clearBtn,
                    {
                      backgroundColor: pressed
                        ? theme.colors.surfaceSubtle
                        : theme.colors.background,
                    },
                  ]}
                >
                  <Text
                    style={[
                      theme.typography.calloutMedium,
                      { color: theme.colors.accent },
                    ]}
                  >
                    Clear
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

function BreakdownRow({
  label,
  count,
  bytes,
  color,
}: {
  label: string;
  count: string;
  bytes: string;
  color: string;
}) {
  const { theme } = useAppTheme();
  return (
    <View style={styles.breakdownRow}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <View style={{ flex: 1 }}>
        <Text
          style={[
            theme.typography.bodyMedium,
            { color: theme.colors.textPrimary },
          ]}
        >
          {label}
        </Text>
        <Text
          style={[
            theme.typography.caption,
            { color: theme.colors.textSecondary },
          ]}
        >
          {count}
        </Text>
      </View>
      <Text
        style={[
          theme.typography.bodyMedium,
          { color: theme.colors.textPrimary },
        ]}
      >
        {bytes}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    paddingHorizontal: 16,
    paddingBottom: 112,
    gap: 18,
  },
  section: {
    gap: 8,
  },
  card: {
    borderRadius: 12,
    padding: 16,
  },
  volumeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: 10,
  },
  progressTrack: {
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressFill: {
    height: 8,
    borderRadius: 4,
  },
  volumeMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 6,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 6,
  },
  inlineButton: {
    marginTop: 12,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  optionRow: {
    minHeight: 60,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  cacheRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  clearBtn: {
    minHeight: 40,
    paddingHorizontal: 16,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
