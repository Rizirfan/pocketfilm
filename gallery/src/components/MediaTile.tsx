import React, { memo, useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { CheckCircleIcon, HeartIcon } from '@/components/Icons';
import { useAppTheme } from '@/theme/ThemeProvider';
import type { MediaItem } from '@/types/media';
import { formatDuration } from '@/utils/format';

interface MediaTileProps {
  item: MediaItem;
  size: number;
  gap: number;
  selectionMode: boolean;
  selected: boolean;
  resolveThumbnail: (item: MediaItem) => Promise<string | null>;
  onPress: (item: MediaItem) => void;
  onLongPress: (item: MediaItem) => void;
}

export const MediaTile = memo(function MediaTile({
  item,
  size,
  gap,
  selectionMode,
  selected,
  resolveThumbnail,
  onPress,
  onLongPress,
}: MediaTileProps) {
  const { theme } = useAppTheme();
  const [thumbUri, setThumbUri] = useState<string | null>(
    item.thumbnailUri ?? null
  );

  useEffect(() => {
    let active = true;
    if (item.thumbnailUri) {
      setThumbUri(item.thumbnailUri);
      return;
    }
    resolveThumbnail(item)
      .then((uri) => {
        if (active && uri) {
          setThumbUri(uri);
        } else if (active && item.mediaType === 'photo') {
          setThumbUri(item.contentUri);
        }
      })
      .catch(() => {
        if (active && item.mediaType === 'photo') {
          setThumbUri(item.contentUri);
        }
      });
    return () => {
      active = false;
    };
  }, [item, resolveThumbnail]);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.mediaType === 'video' ? 'Video' : 'Photo'} ${item.filename}`}
      accessibilityState={{ selected }}
      onPress={() => onPress(item)}
      onLongPress={() => onLongPress(item)}
      delayLongPress={260}
      style={{
        width: size,
        height: size,
        marginRight: gap,
        backgroundColor: theme.colors.surfaceSubtle,
        overflow: 'hidden',
      }}
    >
      {thumbUri ? (
        <Image
          source={{ uri: thumbUri }}
          style={[
            styles.image,
            selected && styles.selectedImage,
          ]}
          resizeMode="cover"
          fadeDuration={0}
        />
      ) : null}

      {item.mediaType === 'video' ? (
        <View style={styles.videoBadge}>
          <Text style={styles.videoDuration}>
            {formatDuration(item.durationMs)}
          </Text>
        </View>
      ) : null}

      {item.isFavorite && !selectionMode ? (
        <View style={styles.favoriteBadge}>
          <HeartIcon color="#FFFFFF" size={13} filled />
        </View>
      ) : null}

      {selectionMode ? (
        <View style={styles.checkBadge}>
          <CheckCircleIcon
            color={selected ? theme.colors.accent : '#FFFFFF'}
            size={22}
            filled={selected}
          />
        </View>
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  image: {
    width: '100%',
    height: '100%',
  },
  selectedImage: {
    opacity: 0.72,
    transform: [{ scale: 0.94 }],
  },
  videoBadge: {
    position: 'absolute',
    right: 5,
    bottom: 5,
    backgroundColor: 'rgba(0, 0, 0, 0.56)',
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
  },
  videoDuration: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
  },
  favoriteBadge: {
    position: 'absolute',
    left: 5,
    bottom: 5,
    textShadowColor: 'rgba(0,0,0,0.6)',
  },
  checkBadge: {
    position: 'absolute',
    right: 5,
    top: 5,
  },
});
