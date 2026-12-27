import React, { useCallback, useMemo } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { MediaTile } from '@/components/MediaTile';
import { useAppTheme } from '@/theme/ThemeProvider';
import type { LibraryGrouping, MediaItem } from '@/types/media';
import { formatGroupHeader } from '@/utils/format';

const TILE_GAP = 2;
const HEADER_HEIGHT = 44;

type GridEntry =
  | { type: 'header'; key: string; title: string; count: number }
  | { type: 'row'; key: string; items: MediaItem[] };

interface MediaGridProps {
  items: MediaItem[];
  grouping: LibraryGrouping;
  selectionMode: boolean;
  selectedIds: Set<string>;
  isRefreshing: boolean;
  isLoadingMore: boolean;
  resolveThumbnail: (item: MediaItem) => Promise<string | null>;
  onRefresh: () => void;
  onEndReached: () => void;
  onPressItem: (item: MediaItem) => void;
  onLongPressItem: (item: MediaItem) => void;
  bottomInset?: number;
  listHeader?: React.ReactElement | null;
}

export function MediaGrid({
  items,
  grouping,
  selectionMode,
  selectedIds,
  isRefreshing,
  isLoadingMore,
  resolveThumbnail,
  onRefresh,
  onEndReached,
  onPressItem,
  onLongPressItem,
  bottomInset = 0,
  listHeader = null,
}: MediaGridProps) {
  const { width } = useWindowDimensions();
  const { theme } = useAppTheme();

  // Responsive columns: 3 on standard phones, 4–6 on tablets / landscape.
  const numColumns = useMemo(() => {
    if (width >= 900) return 6;
    if (width >= 640) return 4;
    return 3;
  }, [width]);

  const tileSize = useMemo(() => {
    const totalGaps = TILE_GAP * (numColumns - 1);
    return Math.floor((width - totalGaps) / numColumns);
  }, [numColumns, width]);

  const entries = useMemo<GridEntry[]>(() => {
    if (items.length === 0) return [];
    const rows: GridEntry[] = [];

    if (grouping === 'all') {
      for (let i = 0; i < items.length; i += numColumns) {
        const slice = items.slice(i, i + numColumns);
        rows.push({
          type: 'row',
          key: `row_${slice[0].id}`,
          items: slice,
        });
      }
      return rows;
    }

    const bucketOrder: string[] = [];
    const buckets = new Map<string, MediaItem[]>();
    for (const item of items) {
      const label = formatGroupHeader(item.dateModified || item.dateAdded, grouping);
      let list = buckets.get(label);
      if (!list) {
        list = [];
        buckets.set(label, list);
        bucketOrder.push(label);
      }
      list.push(item);
    }

    for (const title of bucketOrder) {
      const groupItems = buckets.get(title) ?? [];
      rows.push({
        type: 'header',
        key: `hdr_${title}`,
        title,
        count: groupItems.length,
      });
      for (let i = 0; i < groupItems.length; i += numColumns) {
        const slice = groupItems.slice(i, i + numColumns);
        rows.push({
          type: 'row',
          key: `row_${title}_${slice[0].id}`,
          items: slice,
        });
      }
    }
    return rows;
  }, [grouping, items, numColumns]);

  const renderEntry = useCallback(
    ({ item: entry }: { item: GridEntry }) => {
      if (entry.type === 'header') {
        return (
          <View style={styles.sectionHeader}>
            <Text
              style={[
                theme.typography.sectionTitle,
                { color: theme.colors.textPrimary },
              ]}
            >
              {entry.title}
            </Text>
            <Text
              style={[
                theme.typography.caption,
                { color: theme.colors.textSecondary },
              ]}
            >
              {entry.count}
            </Text>
          </View>
        );
      }

      return (
        <View style={styles.gridRow}>
          {entry.items.map((media, idx) => (
            <MediaTile
              key={media.id}
              item={media}
              size={tileSize}
              gap={idx === numColumns - 1 ? 0 : TILE_GAP}
              selectionMode={selectionMode}
              selected={selectedIds.has(media.id)}
              resolveThumbnail={resolveThumbnail}
              onPress={onPressItem}
              onLongPress={onLongPressItem}
            />
          ))}
        </View>
      );
    },
    [
      numColumns,
      onLongPressItem,
      onPressItem,
      resolveThumbnail,
      selectedIds,
      selectionMode,
      theme.colors.textPrimary,
      theme.colors.textSecondary,
      theme.typography.caption,
      theme.typography.sectionTitle,
      tileSize,
    ]
  );

  const flatRowHeight = tileSize + TILE_GAP;

  return (
    <FlatList
      data={entries}
      keyExtractor={(entry) => entry.key}
      renderItem={renderEntry}
      ListHeaderComponent={listHeader ?? undefined}
      getItemLayout={
        grouping === 'all' && !listHeader
          ? (_data, index) => ({
              length: flatRowHeight,
              offset: flatRowHeight * index,
              index,
            })
          : undefined
      }
      refreshControl={
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={onRefresh}
          tintColor={theme.colors.accent}
        />
      }
      onEndReached={onEndReached}
      onEndReachedThreshold={0.6}
      removeClippedSubviews
      initialNumToRender={12}
      maxToRenderPerBatch={10}
      windowSize={7}
      showsVerticalScrollIndicator
      contentContainerStyle={{ paddingBottom: bottomInset + 20 }}
      ListFooterComponent={
        isLoadingMore ? (
          <View style={styles.footerLoader}>
            <ActivityIndicator color={theme.colors.accent} />
          </View>
        ) : undefined
      }
    />
  );
}

const styles = StyleSheet.create({
  sectionHeader: {
    height: HEADER_HEIGHT,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  gridRow: {
    flexDirection: 'row',
    marginBottom: TILE_GAP,
  },
  footerLoader: {
    paddingVertical: 18,
    alignItems: 'center',
  },
});
