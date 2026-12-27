import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { MediaGrid } from '@/components/MediaGrid';
import { SelectionBar } from '@/components/SelectionBar';
import { EmptyState } from '@/components/EmptyState';
import { AlbumsIcon } from '@/components/Icons';
import { useGallery } from '@/store/galleryStore';
import { useAppTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH_TARGET } from '@/theme/tokens';
import type { MediaItem } from '@/types/media';

export default function AlbumDetailScreen() {
  const { id, title } = useLocalSearchParams<{ id: string; title?: string }>();
  const { theme } = useAppTheme();
  const {
    loadAlbumMedia,
    getThumbnailUri,
    toggleFavorite,
    shareItems,
    trashItems,
    setViewerQueueIds,
  } = useGallery();

  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const selectionMode = selectedIds.size > 0;

  const fetchItems = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const list = await loadAlbumMedia(id);
      setItems(list);
    } finally {
      setLoading(false);
    }
  }, [id, loadAlbumMedia]);

  useEffect(() => {
    fetchItems().catch(() => setLoading(false));
  }, [fetchItems]);

  const selectedItems = useMemo(
    () => items.filter((item) => selectedIds.has(item.id)),
    [items, selectedIds]
  );

  const toggleSelectId = useCallback((itemId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  }, []);

  const handlePressItem = useCallback(
    (item: MediaItem) => {
      if (selectionMode) {
        toggleSelectId(item.id);
        return;
      }
      setViewerQueueIds(items.map((m) => m.id));
      router.push({ pathname: '/viewer/[id]', params: { id: item.id } });
    },
    [items, selectionMode, setViewerQueueIds, toggleSelectId]
  );

  return (
    <View style={[styles.screen, { backgroundColor: theme.colors.background }]}>
      <Stack.Screen
        options={{
          title: selectionMode
            ? `${selectedIds.size} selected`
            : title || 'Album',
          headerRight: selectionMode
            ? () => (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setSelectedIds(new Set())}
                  style={styles.cancelButton}
                >
                  <Text
                    style={[
                      theme.typography.calloutMedium,
                      { color: theme.colors.accent },
                    ]}
                  >
                    Cancel
                  </Text>
                </Pressable>
              )
            : undefined,
        }}
      />

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={theme.colors.accent} />
        </View>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<AlbumsIcon color={theme.colors.accent} size={28} filled />}
          title="No Media in Album"
          description="Items added to this album will appear here."
        />
      ) : (
        <MediaGrid
          items={items}
          grouping="all"
          selectionMode={selectionMode}
          selectedIds={selectedIds}
          isRefreshing={loading}
          isLoadingMore={false}
          resolveThumbnail={getThumbnailUri}
          onRefresh={() => {
            fetchItems().catch(() => {});
          }}
          onEndReached={() => {}}
          onPressItem={handlePressItem}
          onLongPressItem={(item) => toggleSelectId(item.id)}
        />
      )}

      {selectionMode ? (
        <SelectionBar
          selectedItems={selectedItems}
          onShare={() => {
            shareItems(selectedItems)
              .then(() => setSelectedIds(new Set()))
              .catch(() => {});
          }}
          onFavorite={() => {
            toggleFavorite(selectedItems.map((i) => i.id));
            setSelectedIds(new Set());
          }}
          onDelete={() => {
            trashItems(selectedItems)
              .then(() => {
                setSelectedIds(new Set());
                fetchItems().catch(() => {});
              })
              .catch(() => {});
          }}
        />
      ) : null}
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
  cancelButton: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: 10,
    justifyContent: 'center',
  },
});
