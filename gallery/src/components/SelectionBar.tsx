import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HeartIcon, ServerIcon, ShareIcon, TrashIcon } from '@/components/Icons';
import { showAppAlert } from '@/components/AppAlert';
import { loadPairedServer } from '@/services/pocketnode';
import { useAppTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH_TARGET } from '@/theme/tokens';
import type { MediaItem } from '@/types/media';

interface SelectionBarProps {
  selectedItems: MediaItem[];
  onShare: () => void;
  onShareToServer?: () => void;
  onFavorite: () => void;
  onDelete: () => void;
}

export function SelectionBar({
  selectedItems,
  onShare,
  onShareToServer,
  onFavorite,
  onDelete,
}: SelectionBarProps) {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [hasServer, setHasServer] = useState(false);

  useEffect(() => {
    loadPairedServer()
      .then((res) => setHasServer(Boolean(res.config)))
      .catch(() => {});
  }, []);

  const count = selectedItems.length;
  const allFavorited =
    count > 0 && selectedItems.every((item) => item.isFavorite);

  const confirmDelete = () => {
    if (count === 0) return;
    showAppAlert(
      `Move ${count} ${count === 1 ? 'item' : 'items'} to Trash?`,
      'Items in Trash are automatically deleted after 30 days.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Move to Trash', style: 'destructive', onPress: onDelete },
      ]
    );
  };

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          marginBottom: Math.max(insets.bottom, 12) + 64,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Share selected media"
        disabled={count === 0}
        onPress={onShare}
        style={styles.action}
      >
        <ShareIcon
          color={count > 0 ? theme.colors.accent : theme.colors.textTertiary}
          size={20}
        />
        <Text
          style={[
            theme.typography.caption,
            {
              color:
                count > 0 ? theme.colors.accent : theme.colors.textTertiary,
            },
          ]}
        >
          Share
        </Text>
      </Pressable>

      {hasServer && onShareToServer ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send selected media to PocketNode"
          disabled={count === 0}
          onPress={onShareToServer}
          style={styles.action}
        >
          <ServerIcon
            color={count > 0 ? theme.colors.accent : theme.colors.textTertiary}
            size={20}
          />
          <Text
            style={[
              theme.typography.caption,
              {
                color:
                  count > 0 ? theme.colors.accent : theme.colors.textTertiary,
              },
            ]}
          >
            PocketNode
          </Text>
        </Pressable>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          allFavorited ? 'Remove from favorites' : 'Add to favorites'
        }
        disabled={count === 0}
        onPress={onFavorite}
        style={styles.action}
      >
        <HeartIcon
          color={count > 0 ? theme.colors.accent : theme.colors.textTertiary}
          size={20}
          filled={allFavorited}
        />
        <Text
          style={[
            theme.typography.caption,
            {
              color:
                count > 0 ? theme.colors.accent : theme.colors.textTertiary,
            },
          ]}
        >
          {allFavorited ? 'Unfavorite' : 'Favorite'}
        </Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Delete selected media"
        disabled={count === 0}
        onPress={confirmDelete}
        style={styles.action}
      >
        <TrashIcon
          color={count > 0 ? theme.colors.danger : theme.colors.textTertiary}
          size={20}
        />
        <Text
          style={[
            theme.typography.caption,
            {
              color:
                count > 0 ? theme.colors.danger : theme.colors.textTertiary,
            },
          ]}
        >
          Delete
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 0,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 6,
    elevation: 8,
  },
  action: {
    minWidth: MIN_TOUCH_TARGET * 1.5,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
});
