import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState } from '@/components/EmptyState';
import { showAppAlert } from '@/components/AppAlert';
import { StorageIcon, TrashIcon } from '@/components/Icons';
import {
  getIndexedStorageBreakdown,
  isNativeModuleAvailable,
  queryDeviceStorageSummary,
} from '@/native/pocketGalleryNative';
import { useGallery } from '@/store/galleryStore';
import { useAppTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH_TARGET } from '@/theme/tokens';
import type { MediaItem } from '@/types/media';
import { formatBytes, formatDuration } from '@/utils/format';

export default function LargestMediaScreen() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const {
    permissionStatus,
    getThumbnailUri,
    deleteItems,
    setViewerQueueIds,
  } = useGallery();

  const nativeAvailable = isNativeModuleAvailable();
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [thumbUris, setThumbUris] = useState<Record<string, string>>({});

  const loadLargest = useCallback(async () => {
    if (!nativeAvailable) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const rustRes = await getIndexedStorageBreakdown(50);
      let list: MediaItem[] = [];
      if (rustRes.ok && rustRes.data && rustRes.data.largestMedia.length > 0) {
        list = rustRes.data.largestMedia.map((m) => ({
          ...m,
          durationMs: m.duration,
        }));
      } else if (permissionStatus === 'granted' || permissionStatus === 'limited') {
        const direct = await queryDeviceStorageSummary(50);
        if (direct) {
          list = direct.largestMedia.map((m) => ({
            ...m,
            isFavorite: false,
          }));
        }
      }
      setItems(list);
      list.slice(0, 20).forEach((item) => {
        getThumbnailUri(item)
          .then((uri) => {
            if (uri) {
              setThumbUris((prev) => ({ ...prev, [item.id]: uri }));
            }
          })
          .catch(() => {});
      });
    } finally {
      setLoading(false);
    }
  }, [getThumbnailUri, nativeAvailable, permissionStatus]);

  useEffect(() => {
    loadLargest().catch(() => setLoading(false));
  }, [loadLargest]);

  const handleDelete = (item: MediaItem) => {
    showAppAlert(
      'Delete Large File?',
      `Remove "${item.filename}" (${formatBytes(item.sizeBytes)}) from your device?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            deleteItems([item])
              .then(() => loadLargest())
              .catch(() => {});
          },
        },
      ]
    );
  };

  if (!nativeAvailable) {
    return (
      <View style={[styles.screen, { backgroundColor: theme.colors.background }]}>
        <EmptyState
          icon={<StorageIcon color={theme.colors.accent} size={28} filled />}
          title="Native Android Build Required"
          description="Analyzing largest media files requires the native Android build."
        />
      </View>
    );
  }

  if (loading && items.length === 0) {
    return (
      <View style={[styles.screen, styles.center, { backgroundColor: theme.colors.background }]}>
        <ActivityIndicator size="large" color={theme.colors.accent} />
      </View>
    );
  }

  if (items.length === 0) {
    return (
      <View style={[styles.screen, { backgroundColor: theme.colors.background }]}>
        <EmptyState
          icon={<StorageIcon color={theme.colors.accent} size={28} filled />}
          title="No Indexed Media"
          description="Grant media access or add photos and videos to inspect largest files."
        />
      </View>
    );
  }

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: theme.colors.background }]}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: Math.max(insets.bottom, 24) },
      ]}
      refreshControl={
        <RefreshControl
          refreshing={loading}
          onRefresh={() => {
            loadLargest().catch(() => {});
          }}
          tintColor={theme.colors.accent}
        />
      }
      showsVerticalScrollIndicator={false}
    >
      <View
        style={[
          styles.listContainer,
          { backgroundColor: theme.colors.surface },
        ]}
      >
        {items.map((item, idx) => {
          const preview =
            thumbUris[item.id] ??
            (item.mediaType === 'photo' ? item.contentUri : null);
          const isLast = idx === items.length - 1;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              onPress={() => {
                setViewerQueueIds(items.map((m) => m.id));
                router.push({
                  pathname: '/viewer/[id]',
                  params: { id: item.id },
                });
              }}
              style={({ pressed }) => [
                styles.largestRow,
                !isLast && {
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  borderBottomColor: theme.colors.separator,
                },
                pressed && { backgroundColor: theme.colors.surfaceSubtle },
              ]}
            >
              <View
                style={[
                  styles.thumbBox,
                  { backgroundColor: theme.colors.surfaceSubtle },
                ]}
              >
                {preview ? (
                  <Image
                    source={{ uri: preview }}
                    style={styles.thumbImage}
                    resizeMode="cover"
                    fadeDuration={0}
                  />
                ) : null}
              </View>

              <View style={styles.largestInfo}>
                <Text
                  style={[
                    theme.typography.bodyMedium,
                    { color: theme.colors.textPrimary },
                  ]}
                  numberOfLines={1}
                >
                  {item.filename}
                </Text>
                <Text
                  style={[
                    theme.typography.caption,
                    { color: theme.colors.textSecondary, marginTop: 2 },
                  ]}
                  numberOfLines={1}
                >
                  {item.albumName || 'Device'}
                  {item.mediaType === 'video' && item.durationMs > 0
                    ? ` · ${formatDuration(item.durationMs)}`
                    : ''}
                </Text>
              </View>

              <Text
                style={[
                  theme.typography.calloutMedium,
                  { color: theme.colors.textPrimary },
                ]}
              >
                {formatBytes(item.sizeBytes)}
              </Text>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Delete ${item.filename}`}
                onPress={() => handleDelete(item)}
                hitSlop={8}
                style={styles.deleteIconBtn}
              >
                <TrashIcon color={theme.colors.danger} size={18} />
              </Pressable>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  listContainer: {
    borderRadius: 12,
    overflow: 'hidden',
  },
  largestRow: {
    minHeight: 64,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  thumbBox: {
    width: 44,
    height: 44,
    borderRadius: 8,
    overflow: 'hidden',
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  largestInfo: {
    flex: 1,
  },
  deleteIconBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
