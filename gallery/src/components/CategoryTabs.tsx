import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useAppTheme } from '@/theme/ThemeProvider';

export type CategoryFilter = 'all' | 'photo' | 'video' | 'favorites';

export const CATEGORY_OPTIONS: { key: CategoryFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'photo', label: 'Photos' },
  { key: 'video', label: 'Videos' },
  { key: 'favorites', label: 'Favorites' },
];

interface CategoryTabsProps {
  value: CategoryFilter;
  onChange: (next: CategoryFilter) => void;
  options?: { key: CategoryFilter; label: string }[];
  style?: StyleProp<ViewStyle>;
}

/**
 * Category row (All / Photos / Videos / Favorites) shared by Library and Server.
 * The active category gets a small underline bar below its label.
 */
export function CategoryTabs({ value, onChange, options = CATEGORY_OPTIONS, style }: CategoryTabsProps) {
  const { theme } = useAppTheme();

  return (
    <View style={[styles.row, style]}>
      {options.map((option) => {
        const active = value === option.key;
        return (
          <Pressable
            key={option.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={option.label}
            onPress={() => onChange(option.key)}
            style={({ pressed }) => [styles.tab, pressed && styles.tabPressed]}
          >
            <Text
              style={[
                theme.typography.calloutMedium,
                {
                  color: active ? theme.colors.textPrimary : theme.colors.textSecondary,
                  includeFontPadding: false,
                },
              ]}
            >
              {option.label}
            </Text>
            <View
              style={[
                styles.underline,
                { backgroundColor: active ? theme.colors.accent : 'transparent' },
              ]}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 4,
  },
  tab: {
    minHeight: 44,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabPressed: {
    opacity: 0.6,
  },
  underline: {
    width: 20,
    height: 3,
    borderRadius: 999,
    marginTop: 5,
  },
});
