import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandMark, BrandWordmark } from '@/components/BrandLogo';
import { useGallery } from '@/store/galleryStore';
import { useAppTheme } from '@/theme/ThemeProvider';

const MIN_DISPLAY_MS = 750;
const MAX_DISPLAY_MS = 1600;

export function LaunchSplashOverlay() {
  const { theme } = useAppTheme();
  const { isLoadingInitial } = useGallery();
  const insets = useSafeAreaInsets();

  const [dismissed, setDismissed] = useState(false);
  const [fadingOut, setFadingOut] = useState(false);
  const [minElapsed, setMinElapsed] = useState(false);

  const containerOpacity = useRef(new Animated.Value(1)).current;
  const logoScale = useRef(new Animated.Value(0.86)).current;
  const logoOpacity = useRef(new Animated.Value(0.25)).current;
  const barTranslate = useRef(new Animated.Value(-56)).current;
  const hasStartedExitRef = useRef(false);

  useEffect(() => {
    Animated.parallel([
      Animated.spring(logoScale, {
        toValue: 1,
        friction: 7,
        tension: 70,
        useNativeDriver: true,
      }),
      Animated.timing(logoOpacity, {
        toValue: 1,
        duration: 280,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(barTranslate, {
          toValue: 64,
          duration: 680,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(barTranslate, {
          toValue: -56,
          duration: 0,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();

    const minTimer = setTimeout(() => setMinElapsed(true), MIN_DISPLAY_MS);
    const maxTimer = setTimeout(() => triggerFadeOut(), MAX_DISPLAY_MS);

    return () => {
      loop.stop();
      clearTimeout(minTimer);
      clearTimeout(maxTimer);
    };
  }, [barTranslate, logoOpacity, logoScale]);

  const triggerFadeOut = () => {
    if (hasStartedExitRef.current) return;
    hasStartedExitRef.current = true;
    setFadingOut(true);
    Animated.parallel([
      Animated.timing(containerOpacity, {
        toValue: 0,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(logoScale, {
        toValue: 1.04,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(() => {
      setDismissed(true);
    });
  };

  useEffect(() => {
    if (minElapsed && !isLoadingInitial) {
      triggerFadeOut();
    }
  }, [isLoadingInitial, minElapsed]);

  if (dismissed) {
    return null;
  }

  return (
    <Animated.View
      pointerEvents={fadingOut ? 'none' : 'auto'}
      style={[
        styles.overlay,
        {
          backgroundColor: theme.colors.background,
          opacity: containerOpacity,
          paddingTop: insets.top,
          paddingBottom: Math.max(insets.bottom, 28),
        },
      ]}
    >
      <View style={styles.center}>
        <Animated.View
          style={[
            styles.logoContainer,
            {
              opacity: logoOpacity,
              transform: [{ scale: logoScale }],
            },
          ]}
        >
          <View
            style={[
              styles.markFrame,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <BrandMark size={84} />
          </View>
          <BrandWordmark fontSize={28} />
          <Text
            style={[
              styles.tagline,
              { color: theme.colors.textSecondary },
            ]}
          >
            LOCAL-FIRST · PRIVATE · POCKETNODE
          </Text>
        </Animated.View>
      </View>

      <View style={styles.footer}>
        <View
          style={[
            styles.progressTrack,
            { backgroundColor: theme.colors.surfaceSubtle },
          ]}
        >
          <Animated.View
            style={[
              styles.progressThumb,
              {
                backgroundColor: theme.colors.accent,
                transform: [{ translateX: barTranslate }],
              },
            ]}
          />
        </View>
        <Text
          style={[
            theme.typography.caption,
            styles.statusLabel,
            { color: theme.colors.textSecondary },
          ]}
        >
          {isLoadingInitial ? 'Opening your library...' : 'Ready'}
        </Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 1000,
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  logoContainer: {
    alignItems: 'center',
    gap: 14,
  },
  markFrame: {
    width: 118,
    height: 118,
    borderRadius: 30,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.08,
    shadowRadius: 20,
    elevation: 6,
  },
  tagline: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '600',
    letterSpacing: 1.5,
    includeFontPadding: false,
  },
  footer: {
    alignItems: 'center',
    gap: 10,
  },
  progressTrack: {
    width: 120,
    height: 3,
    borderRadius: 999,
    overflow: 'hidden',
  },
  progressThumb: {
    width: 56,
    height: '100%',
    borderRadius: 999,
  },
  statusLabel: {
    includeFontPadding: false,
  },
});
