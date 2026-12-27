import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { TopBar } from '@/components/TopBar';
import { EmptyState } from '@/components/EmptyState';
import { MediaGrid } from '@/components/MediaGrid';
import { SelectionBar } from '@/components/SelectionBar';
import { BrandLogo } from '@/components/BrandLogo';
import { CategoryTabs, type CategoryFilter } from '@/components/CategoryTabs';
import { showAppAlert } from '@/components/AppAlert';
import {
  CloseIcon,
  SearchIcon,
  SortIcon,
} from '@/components/Icons';
import { shareLocalItemsToPocketNode } from '@/services/pocketnode';
import { useGallery } from '@/store/galleryStore';
import { useAppTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH_TARGET } from '@/theme/tokens';
import type { LibraryGrouping, MediaItem, SortOrder } from '@/types/media';

const GROUPING_OPTIONS: { key: LibraryGrouping; label: string }[] = [
  { key: 'years', label: 'Years' },
  { key: 'months', label: 'Months' },
  { key: 'all', label: 'All Photos' },
];

const SORT_LABELS: Record<SortOrder, string> = {
  date_desc: 'Newest',
  date_asc: 'Oldest',
  size_desc: 'Largest',
  name_asc: 'Name',
};

const SORT_CYCLE: SortOrder[] = [
  'date_desc',
  'date_asc',
  'size_desc',
  'name_asc',
];

export default function LibraryScreen() {
  const { theme } = useAppTheme();
  const {
    nativeAvailable,
    permissionStatus,
    isLoadingInitial,
    isLoadingMore,
    mediaItems,
    requestPermissions,
    refreshLibrary,
    loadMoreMedia,
    getThumbnailUri,
    toggleFavorite,
    shareItems,
    trashItems,
    setViewerQueueIds,
  } = useGallery();

  const [grouping, setGrouping] = useState<LibraryGrouping>('months');
  const [filter, setFilter] = useState<CategoryFilter>('all');
  const [sortOrder, setSortOrder] = useState<SortOrder>('date_desc');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const selectionMode = selectedIds.size > 0;

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = mediaItems.filter((item) => {
      if (filter === 'photo' && item.mediaType !== 'photo') return false;
      if (filter === 'video' && item.mediaType !== 'video') return false;
      if (filter === 'favorites' && !item.isFavorite) return false;
      if (q) {
        return (
          item.filename.toLowerCase().includes(q) ||
          item.albumName.toLowerCase().includes(q)
        );
      }
      return true;
    });

    if (sortOrder === 'date_desc') return list;
    const sorted = [...list];
    if (sortOrder === 'date_asc') {
      sorted.sort((a, b) => a.dateModified - b.dateModified);
    } else if (sortOrder === 'size_desc') {
      sorted.sort((a, b) => b.sizeBytes - a.sizeBytes);
    } else if (sortOrder === 'name_asc') {
      sorted.sort((a, b) => a.filename.localeCompare(b.filename));
    }
    return sorted;
  }, [filter, mediaItems, searchQuery, sortOrder]);

  const selectedItems = useMemo(
    () => filteredItems.filter((item) => selectedIds.has(item.id)),
    [filteredItems, selectedIds]
  );

  const cycleSort = useCallback(() => {
    setSortOrder((prev) => {
      const idx = SORT_CYCLE.indexOf(prev);
      return SORT_CYCLE[(idx + 1) % SORT_CYCLE.length];
    });
  }, []);

  const toggleSelectId = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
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
      setViewerQueueIds(filteredItems.map((m) => m.id));
      router.push({ pathname: '/viewer/[id]', params: { id: item.id } });
    },
    [filteredItems, selectionMode, setViewerQueueIds, toggleSelectId]
  );

  const handleLongPressItem = useCallback(
    (item: MediaItem) => {
      toggleSelectId(item.id);
    },
    [toggleSelectId]
  );

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const subtitle = selectionMode
    ? `${selectedIds.size} selected`
    : undefined;

  return (
    <View style={[styles.screen, { backgroundColor: theme.colors.background }]}>
      <TopBar
        title={selectionMode ? 'Select Items' : 'Library'}
        subtitle={subtitle}
        showSettingsButton={!selectionMode}
        rightSlot={
          selectionMode ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel selection"
              onPress={clearSelection}
              style={styles.textAction}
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
          ) : (
            <View style={styles.topActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Sort order: ${SORT_LABELS[sortOrder]}`}
                onPress={cycleSort}
                style={({ pressed }) => [
                  styles.iconButton,
                  {
                    backgroundColor: pressed
                      ? theme.colors.surfaceSubtle
                      : 'transparent',
                  },
                ]}
              >
                <SortIcon color={theme.colors.textPrimary} size={20} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={searchOpen ? 'Close search' : 'Search media'}
                onPress={() => {
                  setSearchOpen((v) => !v);
                  if (searchOpen) setSearchQuery('');
                }}
                style={({ pressed }) => [
                  styles.iconButton,
                  {
                    backgroundColor: pressed
                      ? theme.colors.surfaceSubtle
                      : 'transparent',
                  },
                ]}
              >
                {searchOpen ? (
                  <CloseIcon color={theme.colors.textPrimary} size={20} />
                ) : (
                  <SearchIcon color={theme.colors.textPrimary} size={20} />
                )}
              </Pressable>
            </View>
          )
        }
      />

      {searchOpen ? (
        <View style={styles.searchContainer}>
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search filename or folder..."
            placeholderTextColor={theme.colors.textTertiary}
            autoFocus
            style={[
              styles.searchInput,
              theme.typography.body,
              {
                backgroundColor: theme.colors.surface,
                color: theme.colors.textPrimary,
              },
            ]}
          />
        </View>
      ) : null}

      {permissionStatus === 'limited' ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Manage selected photos access"
          onPress={() => {
            requestPermissions().catch(() => {});
          }}
          style={[
            styles.limitedBanner,
            { backgroundColor: theme.colors.accentSubtle },
          ]}
        >
          <Text
            style={[
              theme.typography.callout,
              { color: theme.colors.textPrimary, flex: 1 },
            ]}
          >
            Limited photo access granted
          </Text>
          <Text
            style={[
              theme.typography.calloutMedium,
              { color: theme.colors.accent },
            ]}
          >
            Manage
          </Text>
        </Pressable>
      ) : null}

      <View style={styles.controlsRow}>
        <View
          style={[
            styles.segmentedControl,
            { backgroundColor: theme.colors.surfaceSubtle },
          ]}
        >
          {GROUPING_OPTIONS.map((option) => {
            const active = grouping === option.key;
            return (
              <Pressable
                key={option.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setGrouping(option.key)}
                style={[
                  styles.segmentButton,
                  active && { backgroundColor: theme.colors.surface },
                ]}
              >
                <Text
                  style={[
                    theme.typography.calloutMedium,
                    {
                      color: active
                        ? theme.colors.textPrimary
                        : theme.colors.textSecondary,
                    },
                  ]}
                >
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <CategoryTabs value={filter} onChange={setFilter} />
      </View>

      {!nativeAvailable ? (
        <EmptyState
          icon={<BrandLogo variant="mark" size={42} />}
          title="Native Android Build Required"
          description="PocketGallery accesses Android MediaStore directly through its Kotlin module. Launch the custom Android development build or release APK to browse device media."
        />
      ) : permissionStatus !== 'granted' && permissionStatus !== 'limited' ? (
        <EmptyState
          icon={<BrandLogo variant="mark" size={42} />}
          title="Allow Photo & Video Access"
          description="PocketGallery reads your device MediaStore locally with zero uploads or tracking."
          actionLabel="Grant Access"
          onAction={() => {
            requestPermissions().catch(() => {});
          }}
        />
      ) : isLoadingInitial && mediaItems.length === 0 ? (
        <View style={styles.loadingState}>
          <BrandLogo
            variant="stacked"
            size={64}
            subtitle="LOADING YOUR LIBRARY"
          />
          <ActivityIndicator
            size="small"
            color={theme.colors.accent}
            style={{ marginTop: 14 }}
          />
        </View>
      ) : filteredItems.length === 0 ? (
        <EmptyState
          icon={<BrandLogo variant="mark" size={42} />}
          title={searchQuery || filter !== 'all' ? 'No Matching Media' : 'Library Is Empty'}
          description={
            searchQuery || filter !== 'all'
              ? 'Try clearing your search or switching filters.'
              : 'Photos and videos stored on this device will appear here.'
          }
        />
      ) : (
        <MediaGrid
          items={filteredItems}
          grouping={grouping}
          selectionMode={selectionMode}
          selectedIds={selectedIds}
          isRefreshing={isLoadingInitial}
          isLoadingMore={isLoadingMore}
          resolveThumbnail={getThumbnailUri}
          onRefresh={() => {
            refreshLibrary().catch(() => {});
          }}
          onEndReached={() => {
            loadMoreMedia().catch(() => {});
          }}
          onPressItem={handlePressItem}
          onLongPressItem={handleLongPressItem}
          bottomInset={96}
        />
      )}

      {selectionMode ? (
        <SelectionBar
          selectedItems={selectedItems}
          onShare={() => {
            shareItems(selectedItems)
              .then(() => clearSelection())
              .catch(() => {});
          }}
          onShareToServer={() => {
            shareLocalItemsToPocketNode(selectedItems)
              .then((res) => {
                clearSelection();
                showAppAlert(
                  'PocketNode Transfer',
                  res.failed === 0
                    ? `Shared ${res.uploaded} item(s) to your home server.`
                    : `Shared ${res.uploaded}, failed ${res.failed}${res.error ? ` (${res.error})` : ''}.`
                );
              })
              .catch(() => {});
          }}
          onFavorite={() => {
            toggleFavorite(selectedItems.map((i) => i.id));
            clearSelection();
          }}
          onDelete={() => {
            trashItems(selectedItems)
              .then(() => clearSelection())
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
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconButton: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textAction: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchContainer: {
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  searchInput: {
    minHeight: 44,
    borderRadius: 12,
    paddingHorizontal: 14,
  },
  limitedBanner: {
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 14,
    minHeight: 44,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  controlsRow: {
    paddingHorizontal: 16,
    paddingBottom: 10,
    gap: 8,
  },
  segmentedControl: {
    flexDirection: 'row',
    borderRadius: 999,
    padding: 3,
  },
  segmentButton: {
    flex: 1,
    minHeight: 38,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
