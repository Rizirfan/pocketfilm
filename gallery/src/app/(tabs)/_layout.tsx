import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '@/theme/ThemeProvider';
import {
  AlbumsIcon,
  LibraryIcon,
  PlusIcon,
  ServerIcon,
  StorageIcon,
} from '@/components/Icons';
import {
  ServerQuickActionsProvider,
  useServerQuickActions,
} from '@/store/serverQuickActions';

type TabBarRenderProps = Parameters<
  NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>
>[0];

const PILL_WIDTH = 56;
const PILL_HEIGHT = 44;
const PILL_GAP = 4;

function FloatingTabIconButton({
  routeName,
  focused,
  onPress,
  onLongPress,
  accessibilityLabel,
}: {
  routeName: string;
  focused: boolean;
  onPress: () => void;
  onLongPress: () => void;
  accessibilityLabel?: string;
}) {
  const { theme } = useAppTheme();
  const pressScale = useRef(new Animated.Value(1)).current;
  const activeScale = useRef(new Animated.Value(focused ? 1 : 0.94)).current;
  const activeLift = useRef(new Animated.Value(focused ? -1.5 : 0)).current;
  const activeTilt = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (focused) {
      Animated.parallel([
        Animated.spring(activeScale, {
          toValue: 1.08,
          useNativeDriver: true,
          speed: 32,
          bounciness: 10,
        }),
        Animated.spring(activeLift, {
          toValue: -1.5,
          useNativeDriver: true,
          speed: 30,
          bounciness: 8,
        }),
        Animated.sequence([
          Animated.timing(activeTilt, {
            toValue: routeName === 'albums' ? -1 : routeName === 'server' ? 1 : 0.5,
            duration: 90,
            useNativeDriver: true,
          }),
          Animated.spring(activeTilt, {
            toValue: 0,
            useNativeDriver: true,
            speed: 28,
            bounciness: 9,
          }),
        ]),
      ]).start();
    } else {
      Animated.parallel([
        Animated.spring(activeScale, {
          toValue: 0.95,
          useNativeDriver: true,
          speed: 36,
          bounciness: 2,
        }),
        Animated.spring(activeLift, {
          toValue: 0,
          useNativeDriver: true,
          speed: 36,
          bounciness: 2,
        }),
      ]).start();
    }
  }, [activeLift, activeScale, activeTilt, focused, routeName]);

  const handlePressIn = () => {
    Animated.spring(pressScale, {
      toValue: 0.86,
      useNativeDriver: true,
      speed: 60,
      bounciness: 2,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(pressScale, {
      toValue: 1,
      useNativeDriver: true,
      speed: 34,
      bounciness: 8,
    }).start();
  };

  const rotateDeg = activeTilt.interpolate({
    inputRange: [-1, 0, 1],
    outputRange: ['-6deg', '0deg', '6deg'],
  });

  const color = focused ? theme.colors.accent : theme.colors.textSecondary;

  const renderIcon = () => {
    if (routeName === 'index') {
      return <LibraryIcon color={color} size={22} filled={focused} />;
    }
    if (routeName === 'albums') {
      return <AlbumsIcon color={color} size={22} filled={focused} />;
    }
    if (routeName === 'storage') {
      return <StorageIcon color={color} size={22} filled={focused} />;
    }
    return <ServerIcon color={color} size={22} filled={focused} />;
  };

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={styles.pillSlot}
    >
      <Animated.View
        style={{
          transform: [
            { scale: Animated.multiply(pressScale, activeScale) },
            { translateY: activeLift },
            { rotate: rotateDeg },
          ],
        }}
      >
        {renderIcon()}
      </Animated.View>
    </Pressable>
  );
}

function FloatingAppleTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
}: TabBarRenderProps) {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const { open: quickActionsOpen, toggle: toggleQuickActions } =
    useServerQuickActions();
  const isServerFocused = state.routes[state.index]?.name === 'server';
  const capsuleColor =
    theme.mode === 'dark'
      ? 'rgba(37, 37, 41, 0.96)'
      : 'rgba(255, 255, 255, 0.96)';
  const indicatorX = useRef(
    new Animated.Value(state.index * (PILL_WIDTH + PILL_GAP))
  ).current;

  useEffect(() => {
    Animated.spring(indicatorX, {
      toValue: state.index * (PILL_WIDTH + PILL_GAP),
      useNativeDriver: true,
      speed: 24,
      bounciness: 6,
    }).start();
  }, [indicatorX, state.index]);

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.floatingHost,
        { bottom: Math.max(insets.bottom, 12) },
      ]}
    >
      <View style={styles.navRow}>
      <View
        style={[
          styles.floatingCapsule,
          {
            backgroundColor: capsuleColor,
            borderColor: theme.colors.border,
          },
        ]}
      >
        <View style={styles.trackRow}>
          <Animated.View
            pointerEvents="none"
            style={[
              styles.activeIndicator,
              {
                backgroundColor: theme.colors.accentSubtle,
                transform: [{ translateX: indicatorX }],
              },
            ]}
          />

          {state.routes.map((route, index) => {
            const { options } = descriptors[route.key];
            const focused = state.index === index;

            const onPress = () => {
              const event = emitter.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!focused && !event.defaultPrevented) {
                navigateToTab(route.key);
              }
            };

            const onLongPress = () => {
              emitter.emit({
                type: 'tabLongPress',
                target: route.key,
              });
            };

            return (
              <FloatingTabIconButton
                key={route.key}
                routeName={route.name}
                focused={focused}
                onPress={onPress}
                onLongPress={onLongPress}
                accessibilityLabel={options.tabBarAccessibilityLabel}
              />
            );
          })}
        </View>
      </View>

      {isServerFocused ? (
        <View
          style={[
            styles.floatingCapsule,
            styles.plusCapsule,
            {
              backgroundColor: capsuleColor,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              quickActionsOpen
                ? 'Close server quick actions'
                : 'Open server quick actions'
            }
            accessibilityState={{ expanded: quickActionsOpen }}
            onPress={toggleQuickActions}
            style={({ pressed }) => [
              styles.pillSlot,
              pressed && styles.plusPressed,
            ]}
          >
            <View
              pointerEvents="none"
              style={[
                styles.plusIndicator,
                quickActionsOpen && {
                  backgroundColor: theme.colors.accentSubtle,
                },
              ]}
            >
              <View
                style={{
                  transform: [{ rotate: quickActionsOpen ? '45deg' : '0deg' }],
                }}
              >
                <PlusIcon color={theme.colors.accent} size={22} />
              </View>
            </View>
          </Pressable>
        </View>
      ) : null}
      </View>
    </View>
  );
}

export default function TabsLayout() {
  return (
    <ServerQuickActionsProvider>
    <Tabs
      screenOptions={{ headerShown: false }}
      tabBar={(props) => <FloatingAppleTabBar {...props} />}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Library',
          tabBarAccessibilityLabel: 'Library tab',
        }}
      />
      <Tabs.Screen
        name="albums"
        options={{
          title: 'Albums',
          tabBarAccessibilityLabel: 'Albums tab',
        }}
      />
      <Tabs.Screen
        name="storage"
        options={{
          title: 'Storage',
          tabBarAccessibilityLabel: 'Storage tab',
        }}
      />
      <Tabs.Screen
        name="server"
        options={{
          title: 'Server',
          tabBarAccessibilityLabel: 'Server tab',
        }}
      />
    </Tabs>
    </ServerQuickActionsProvider>
  );
}

const styles = StyleSheet.create({
  floatingHost: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  floatingCapsule: {
    borderRadius: 999,
    borderWidth: 1,
    padding: 5,
    shadowColor: '#000000',
    shadowOpacity: 0.16,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: PILL_GAP,
    position: 'relative',
  },
  activeIndicator: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: PILL_WIDTH,
    height: PILL_HEIGHT,
    borderRadius: 999,
  },
  pillSlot: {
    width: PILL_WIDTH,
    height: PILL_HEIGHT,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  plusCapsule: {
    padding: 5,
  },
  plusPressed: {
    opacity: 0.7,
  },
  plusIndicator: {
    width: PILL_WIDTH,
    height: PILL_HEIGHT,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
