import React, { useMemo, useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { TopBar } from '@/components/TopBar';
import { EmptyState } from '@/components/EmptyState';
import {
  AlbumsIcon,
  ChevronRightIcon,
  LibraryIcon,
  PlusIcon,
  TrashIcon,
  VideoIcon,
} from '@/components/Icons';
import { useGallery } from '@/store/galleryStore';
import { useAppTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH_TARGET } from '@/theme/tokens';
import type { AlbumItem } from '@/types/media';

export default function AlbumsScreen() {
  const { theme } = useAppTheme();
  const { width } = useWindowDimensions();
  const {
    nativeAvailable,
    permissionStatus,
    albums,
    customAlbums,
    trashItemsList,
    mediaItems,
    favoriteIds,
    requestPermissions,
    createCustomAlbum,
  } = useGallery();

  const [newAlbumModalOpen, setNewAlbumModalOpen] = useState(false);
  const [newAlbumName, setNewAlbumName] = useState('');

  const columns = width >= 640 ? 3 : 2;
  const cardWidth = Math.floor((width - 32 - 12 * (columns - 1)) / columns);

  const smartAlbums = useMemo<AlbumItem[]>(() => {
    const list: AlbumItem[] = [];
    const favItems = mediaItems.filter((item) => favoriteIds.has(item.id));
    if (favItems.length > 0) {
      list.push({
        id: 'smart_favorites',
        name: 'Favorites',
        kind: 'favorites',
        folderUri: '',
        mediaCount: favItems.length,
        coverUri: favItems[0].contentUri,
        dateModified: favItems[0].dateModified,
      });
    }
    if (mediaItems.length > 0) {
      const recent = [...mediaItems].sort((a, b) => b.dateAdded - a.dateAdded);
      const count = Math.min(recent.length, 120);
      list.push({
        id: 'smart_recent',
        name: 'Recently Added',
        kind: 'recent',
        folderUri: '',
        mediaCount: count,
        coverUri: recent[0].contentUri,
        dateModified: recent[0].dateAdded,
      });
    }
    return list;
  }, [favoriteIds, mediaItems]);

  const photoCount = useMemo(
    () => mediaItems.filter((item) => item.mediaType === 'photo').length,
    [mediaItems]
  );
  const videoCount = useMemo(
    () => mediaItems.filter((item) => item.mediaType === 'video').length,
    [mediaItems]
  );

  const customAlbumCards = useMemo<AlbumItem[]>(
    () =>
      customAlbums.map((ca) => {
        const cover = mediaItems.find((m) => ca.mediaIds.includes(m.id));
        return {
          id: ca.id,
          name: ca.name,
          kind: 'custom',
          folderUri: '',
          mediaCount: ca.mediaIds.length,
          coverUri: cover?.contentUri,
          dateModified: ca.createdAt,
        };
      }),
    [customAlbums, mediaItems]
  );

  const openAlbum = (album: AlbumItem) => {
    router.push({
      pathname: '/album/[id]',
      params: { id: album.id, title: album.name },
    });
  };

  const renderAlbumGrid = (items: AlbumItem[]) => (
    <View style={styles.grid}>
      {items.map((album) => (
        <Pressable
          key={album.id}
          accessibilityRole="button"
          accessibilityLabel={`${album.name}, ${album.mediaCount} items`}
          onPress={() => openAlbum(album)}
          style={({ pressed }) => [
            styles.albumCard,
            { width: cardWidth, opacity: pressed ? 0.78 : 1 },
          ]}
        >
          <View
            style={[
              styles.coverBox,
              {
                width: cardWidth,
                height: cardWidth,
                backgroundColor: theme.colors.surface,
              },
            ]}
          >
            {album.coverUri ? (
              <Image
                source={{ uri: album.coverUri }}
                style={styles.coverImage}
                resizeMode="cover"
                fadeDuration={0}
              />
            ) : (
              <AlbumsIcon color={theme.colors.textTertiary} size={32} />
            )}
          </View>
          <Text
            style={[
              theme.typography.bodyMedium,
              { color: theme.colors.textPrimary, marginTop: 6 },
            ]}
            numberOfLines={1}
          >
            {album.name}
          </Text>
          <Text
            style={[
              theme.typography.callout,
              { color: theme.colors.textSecondary },
            ]}
          >
            {album.mediaCount}
          </Text>
        </Pressable>
      ))}
    </View>
  );

  const handleCreateAlbum = () => {
    if (!newAlbumName.trim()) return;
    createCustomAlbum(newAlbumName.trim());
    setNewAlbumName('');
    setNewAlbumModalOpen(false);
  };

  return (
    <View style={[styles.screen, { backgroundColor: theme.colors.background }]}>
      <TopBar
        title="Albums"
        rightSlot={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Create custom album"
            onPress={() => setNewAlbumModalOpen(true)}
            style={({ pressed }) => [
              styles.iconButton,
              {
                backgroundColor: pressed
                  ? theme.colors.surfaceSubtle
                  : 'transparent',
              },
            ]}
          >
            <PlusIcon color={theme.colors.accent} size={22} />
          </Pressable>
        }
      />

      {!nativeAvailable ? (
        <EmptyState
          icon={<AlbumsIcon color={theme.colors.accent} size={28} filled />}
          title="Native Android Build Required"
          description="Real device albums (Camera, Screenshots, Downloads, WhatsApp Media, and custom folders) populate directly from Android MediaStore."
        />
      ) : permissionStatus !== 'granted' && permissionStatus !== 'limited' ? (
        <EmptyState
          icon={<AlbumsIcon color={theme.colors.accent} size={28} filled />}
          title="Media Permission Needed"
          description="Grant media access to view your device folders and albums."
          actionLabel="Grant Access"
          onAction={() => {
            requestPermissions().catch(() => {});
          }}
        />
      ) : (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {smartAlbums.length > 0 ? (
            <View style={styles.section}>
              <Text
                style={[
                  theme.typography.caption,
                  { color: theme.colors.textSecondary },
                ]}
              >
                COLLECTIONS
              </Text>
              {renderAlbumGrid(smartAlbums)}
            </View>
          ) : null}

          <View style={styles.section}>
            <Text
              style={[
                theme.typography.caption,
                { color: theme.colors.textSecondary },
              ]}
            >
              MEDIA TYPES
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Photos, ${photoCount} items`}
              onPress={() =>
                router.push({
                  pathname: '/album/[id]',
                  params: { id: 'smart_photos', title: 'Photos' },
                })
              }
              style={({ pressed }) => [
                styles.utilityRow,
                {
                  backgroundColor: pressed
                    ? theme.colors.surfaceSubtle
                    : theme.colors.surface,
                },
              ]}
            >
              <LibraryIcon color={theme.colors.accent} size={20} />
              <Text
                style={[
                  theme.typography.bodyMedium,
                  { color: theme.colors.textPrimary, flex: 1 },
                ]}
              >
                Photos
              </Text>
              <Text
                style={[
                  theme.typography.callout,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {photoCount}
              </Text>
              <ChevronRightIcon color={theme.colors.textTertiary} size={18} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Videos, ${videoCount} items`}
              onPress={() =>
                router.push({
                  pathname: '/album/[id]',
                  params: { id: 'smart_videos', title: 'Videos' },
                })
              }
              style={({ pressed }) => [
                styles.utilityRow,
                {
                  backgroundColor: pressed
                    ? theme.colors.surfaceSubtle
                    : theme.colors.surface,
                },
              ]}
            >
              <VideoIcon color={theme.colors.accent} size={20} />
              <Text
                style={[
                  theme.typography.bodyMedium,
                  { color: theme.colors.textPrimary, flex: 1 },
                ]}
              >
                Videos
              </Text>
              <Text
                style={[
                  theme.typography.callout,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {videoCount}
              </Text>
              <ChevronRightIcon color={theme.colors.textTertiary} size={18} />
            </Pressable>
          </View>

          {customAlbumCards.length > 0 ? (
            <View style={styles.section}>
              <Text
                style={[
                  theme.typography.caption,
                  { color: theme.colors.textSecondary },
                ]}
              >
                MY ALBUMS
              </Text>
              {renderAlbumGrid(customAlbumCards)}
            </View>
          ) : null}

          <View style={styles.section}>
            <Text
              style={[
                theme.typography.caption,
                { color: theme.colors.textSecondary },
              ]}
            >
              DEVICE FOLDERS
            </Text>
            {albums.length > 0 ? (
              renderAlbumGrid(albums)
            ) : (
              <Text
                style={[
                  theme.typography.callout,
                  { color: theme.colors.textSecondary, marginTop: 8 },
                ]}
              >
                No device media folders found.
              </Text>
            )}
          </View>

          <View style={styles.section}>
            <Text
              style={[
                theme.typography.caption,
                { color: theme.colors.textSecondary },
              ]}
            >
              UTILITIES
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open Trash"
              onPress={() => router.push('/trash')}
              style={({ pressed }) => [
                styles.utilityRow,
                {
                  backgroundColor: pressed
                    ? theme.colors.surfaceSubtle
                    : theme.colors.surface,
                },
              ]}
            >
              <TrashIcon color={theme.colors.textPrimary} size={20} />
              <Text
                style={[
                  theme.typography.bodyMedium,
                  { color: theme.colors.textPrimary, flex: 1 },
                ]}
              >
                Trash
              </Text>
              <Text
                style={[
                  theme.typography.callout,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {trashItemsList.length}
              </Text>
              <ChevronRightIcon color={theme.colors.textTertiary} size={18} />
            </Pressable>
          </View>
        </ScrollView>
      )}

      <Modal
        visible={newAlbumModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setNewAlbumModalOpen(false)}
      >
        <View style={[styles.modalBackdrop, { backgroundColor: theme.colors.scrim }]}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: theme.colors.surface },
            ]}
          >
            <Text
              style={[
                theme.typography.sectionTitle,
                { color: theme.colors.textPrimary },
              ]}
            >
              New Album
            </Text>
            <TextInput
              value={newAlbumName}
              onChangeText={setNewAlbumName}
              placeholder="Album name"
              placeholderTextColor={theme.colors.textTertiary}
              autoFocus
              style={[
                styles.modalInput,
                theme.typography.body,
                {
                  backgroundColor: theme.colors.background,
                  color: theme.colors.textPrimary,
                },
              ]}
            />
            <View style={styles.modalActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setNewAlbumName('');
                  setNewAlbumModalOpen(false);
                }}
                style={styles.modalButton}
              >
                <Text
                  style={[
                    theme.typography.calloutMedium,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={handleCreateAlbum}
                style={[
                  styles.modalButton,
                  { backgroundColor: theme.colors.accent },
                ]}
              >
                <Text
                  style={[theme.typography.calloutMedium, { color: '#FFFFFF' }]}
                >
                  Create
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  iconButton: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 112,
    gap: 24,
  },
  section: {
    gap: 10,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  albumCard: {
    marginBottom: 4,
  },
  coverBox: {
    borderRadius: 12,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverImage: {
    width: '100%',
    height: '100%',
  },
  modalBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 340,
    borderRadius: 16,
    padding: 20,
    gap: 14,
  },
  modalInput: {
    minHeight: 46,
    borderRadius: 10,
    paddingHorizontal: 14,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  modalButton: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  utilityRow: {
    minHeight: 54,
    borderRadius: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
});
