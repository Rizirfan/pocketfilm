import React, { useEffect, useState } from 'react';
import {
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState } from '@/components/EmptyState';
import { showAppAlert } from '@/components/AppAlert';
import { TrashIcon } from '@/components/Icons';
import { useGallery } from '@/store/galleryStore';
import { useAppTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH_TARGET } from '@/theme/tokens';
import { formatBytes, formatDuration } from '@/utils/format';

function daysRemaining(expiresAtSec: number): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const diffDays = Math.ceil((expiresAtSec - nowSec) / 86400);
  if (diffDays <= 0) return 'Deleting soon';
  if (diffDays === 1) return '1 day left';
  return `${diffDays} days left`;
}

export default function TrashScreen() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const {
    trashItemsList,
    refreshTrash,
    restoreTrashedItems,
    permanentlyDeleteTrashedItems,
  } = useGallery();
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    refreshTrash().catch(() => {});
  }, [refreshTrash]);

  const handleEmptyTrash = () => {
    if (trashItemsList.length === 0) return;
    showAppAlert(
      'Empty Trash?',
      `Permanently delete ${trashItemsList.length} ${trashItemsList.length === 1 ? 'item' : 'items'}? This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete All',
          style: 'destructive',
          onPress: () => {
            permanentlyDeleteTrashedItems(trashItemsList).catch(() => {});
          },
        },
      ]
    );
  };

  return (
    <View style={[styles.screen, { backgroundColor: theme.colors.background }]}>
      <Stack.Screen
        options={{
          title: 'Trash',
          headerRight:
            trashItemsList.length > 0
              ? () => (
                  <Pressable
                    accessibilityRole="button"
                    onPress={handleEmptyTrash}
                    style={styles.headerAction}
                  >
                    <Text
                      style={[
                        theme.typography.calloutMedium,
                        { color: theme.colors.danger },
                      ]}
                    >
                      Empty
                    </Text>
                  </Pressable>
                )
              : undefined,
        }}
      />

      {trashItemsList.length === 0 ? (
        <EmptyState
          icon={<TrashIcon color={theme.colors.accent} size={28} />}
          title="Trash Is Empty"
          description="Deleted items stay in Trash for 30 days before automatic permanent deletion."
        />
      ) : (
        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingBottom: Math.max(insets.bottom, 24) },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                refreshTrash()
                  .finally(() => setRefreshing(false))
                  .catch(() => setRefreshing(false));
              }}
              tintColor={theme.colors.accent}
            />
          }
          showsVerticalScrollIndicator={false}
        >
          <Text
            style={[
              theme.typography.caption,
              { color: theme.colors.textSecondary, paddingHorizontal: 4 },
            ]}
          >
            Items are automatically deleted after 30 days.
          </Text>

          <View
            style={[
              styles.listCard,
              { backgroundColor: theme.colors.surface },
            ]}
          >
            {trashItemsList.map((item, idx) => {
              const isLast = idx === trashItemsList.length - 1;
              return (
                <View
                  key={item.id}
                  style={[
                    styles.row,
                    !isLast && {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: theme.colors.separator,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.thumbBox,
                      { backgroundColor: theme.colors.surfaceSubtle },
                    ]}
                  >
                    <Image
                      source={{ uri: item.contentUri }}
                      style={styles.thumbImg}
                      resizeMode="cover"
                      fadeDuration={0}
                    />
                  </View>

                  <View style={styles.info}>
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
                      {daysRemaining(item.expiresAt)} · {formatBytes(item.sizeBytes)}
                      {item.mediaType === 'video' && item.duration > 0
                        ? ` · ${formatDuration(item.duration)}`
                        : ''}
                    </Text>
                  </View>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Restore ${item.filename}`}
                    onPress={() => {
                      restoreTrashedItems([item]).catch(() => {});
                    }}
                    style={styles.actionBtn}
                  >
                    <Text
                      style={[
                        theme.typography.calloutMedium,
                        { color: theme.colors.accent },
                      ]}
                    >
                      Restore
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  headerAction: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: 10,
    justifyContent: 'center',
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 8,
    gap: 12,
  },
  listCard: {
    borderRadius: 12,
    overflow: 'hidden',
  },
  row: {
    minHeight: 68,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  thumbBox: {
    width: 48,
    height: 48,
    borderRadius: 8,
    overflow: 'hidden',
  },
  thumbImg: {
    width: '100%',
    height: '100%',
  },
  info: {
    flex: 1,
  },
  actionBtn: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: 10,
    justifyContent: 'center',
  },
});
