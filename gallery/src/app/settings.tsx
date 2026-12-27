import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandLogo } from '@/components/BrandLogo';
import { router } from 'expo-router';
import { ChevronRightIcon } from '@/components/Icons';
import { useGallery } from '@/store/galleryStore';
import {
  clearThumbnailCache,
  getThumbnailCacheStats,
  isRustCoreLoaded,
  type NativeThumbnailCacheStats,
} from '@/native/pocketGalleryNative';
import { useAppTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH_TARGET } from '@/theme/tokens';
import { ThemePreference } from '@/types/media';
import { formatBytes } from '@/utils/format';

const THEME_OPTIONS: {
  key: ThemePreference;
  label: string;
}[] = [
  { key: 'system', label: 'System Default' },
  { key: 'light', label: 'Light' },
  { key: 'dark', label: 'Dark' },
];

export default function SettingsScreen() {
  const { theme, preference, setPreference } = useAppTheme();
  const { trashItemsList } = useGallery();
  const insets = useSafeAreaInsets();
  const [rustReady, setRustReady] = useState<boolean | null>(null);
  const [cacheStats, setCacheStats] = useState<NativeThumbnailCacheStats | null>(null);

  const loadDiagnostics = () => {
    isRustCoreLoaded().then(setRustReady).catch(() => setRustReady(false));
    getThumbnailCacheStats().then(setCacheStats).catch(() => {});
  };

  useEffect(() => {
    loadDiagnostics();
  }, []);

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: theme.colors.background }]}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: insets.bottom + 24 },
      ]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.brandHeader}>
        <BrandLogo variant="stacked" size={58} />
      </View>

      <View style={styles.section}>
        <Text
          style={[
            theme.typography.caption,
            styles.sectionLabel,
            { color: theme.colors.textSecondary },
          ]}
        >
          APPEARANCE
        </Text>
        <View
          style={[
            styles.group,
            { backgroundColor: theme.colors.surface },
          ]}
        >
          {THEME_OPTIONS.map((option, idx) => {
            const selected = preference === option.key;
            const isLast = idx === THEME_OPTIONS.length - 1;
            return (
              <Pressable
                key={option.key}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                onPress={() => setPreference(option.key)}
                style={({ pressed }) => [
                  styles.row,
                  !isLast && {
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: theme.colors.separator,
                  },
                  pressed && { backgroundColor: theme.colors.surfaceSubtle },
                ]}
              >
                <View style={styles.rowText}>
                  <Text
                    style={[
                      theme.typography.bodyMedium,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    {option.label}
                  </Text>
                </View>
                <View
                  style={[
                    styles.radioOuter,
                    {
                      borderColor: selected
                        ? theme.colors.accent
                        : theme.colors.textTertiary,
                    },
                  ]}
                >
                  {selected ? (
                    <View
                      style={[
                        styles.radioInner,
                        { backgroundColor: theme.colors.accent },
                      ]}
                    />
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.section}>
        <Text
          style={[
            theme.typography.caption,
            styles.sectionLabel,
            { color: theme.colors.textSecondary },
          ]}
        >
          PRIVACY & ARCHITECTURE
        </Text>
        <View
          style={[
            styles.group,
            { backgroundColor: theme.colors.surface },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/trash')}
            style={[
              styles.row,
              {
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: theme.colors.separator,
              },
            ]}
          >
            <View style={styles.rowText}>
              <Text
                style={[
                  theme.typography.bodyMedium,
                  { color: theme.colors.textPrimary },
                ]}
              >
                Trash
              </Text>
              <Text
                style={[
                  theme.typography.callout,
                  { color: theme.colors.textSecondary, marginTop: 2 },
                ]}
              >
                {trashItemsList.length > 0
                  ? `${trashItemsList.length} items · auto-deletes after 30 days`
                  : 'Auto-deletes after 30 days'}
              </Text>
            </View>
            <ChevronRightIcon color={theme.colors.textTertiary} size={18} />
          </Pressable>
          <View
            style={[
              styles.row,
              {
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: theme.colors.separator,
              },
            ]}
          >
            <View style={styles.rowText}>
              <Text
                style={[
                  theme.typography.bodyMedium,
                  { color: theme.colors.textPrimary },
                ]}
              >
                Rust Indexing Engine
              </Text>
              <Text
                style={[
                  theme.typography.callout,
                  { color: theme.colors.textSecondary, marginTop: 2 },
                ]}
              >
                {rustReady === true
                  ? 'Active (ARM64 SQLite + Rustls)'
                  : rustReady === false
                    ? 'Direct MediaStore fallback mode'
                    : 'Checking...'}
              </Text>
            </View>
          </View>
          {cacheStats ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                clearThumbnailCache().then(loadDiagnostics).catch(() => {});
              }}
              style={[
                styles.row,
                {
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  borderBottomColor: theme.colors.separator,
                },
              ]}
            >
              <View style={styles.rowText}>
                <Text
                  style={[
                    theme.typography.bodyMedium,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  Clear Thumbnail Cache
                </Text>
                <Text
                  style={[
                    theme.typography.callout,
                    { color: theme.colors.textSecondary, marginTop: 2 },
                  ]}
                >
                  {formatBytes(cacheStats.totalBytes)} ({cacheStats.fileCount} files)
                </Text>
              </View>
              <Text
                style={[
                  theme.typography.calloutMedium,
                  { color: theme.colors.accent },
                ]}
              >
                Clear
              </Text>
            </Pressable>
          ) : null}
          <View style={styles.row}>
            <View style={styles.rowText}>
              <Text
                style={[
                  theme.typography.bodyMedium,
                  { color: theme.colors.textPrimary },
                ]}
              >
                PocketGallery
              </Text>
              <Text
                style={[
                  theme.typography.callout,
                  { color: theme.colors.textSecondary, marginTop: 2 },
                ]}
              >
                Version 1.0.0 — Local-First Android Gallery
              </Text>
            </View>
          </View>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 24,
  },
  brandHeader: {
    alignItems: 'center',
    paddingVertical: 10,
  },
  section: {
    gap: 8,
  },
  sectionLabel: {
    paddingHorizontal: 4,
  },
  group: {
    borderRadius: 12,
    overflow: 'hidden',
  },
  row: {
    minHeight: MIN_TOUCH_TARGET + 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  rowText: {
    flex: 1,
  },
  radioOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioInner: {
    width: 11,
    height: 11,
    borderRadius: 5.5,
  },
});
