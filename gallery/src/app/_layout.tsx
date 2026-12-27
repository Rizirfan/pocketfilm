import React from 'react';
import { StatusBar } from 'expo-status-bar';
import { Stack } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider, useAppTheme } from '@/theme/ThemeProvider';
import { GalleryProvider } from '@/store/galleryStore';
import { AppAlertHost } from '@/components/AppAlert';
import { LaunchSplashOverlay } from '@/components/LaunchSplashOverlay';

function RootNavigator() {
  const { theme } = useAppTheme();

  return (
    <>
      <StatusBar style={theme.mode === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.colors.background },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="album/[id]"
          options={{
            headerShown: true,
            title: 'Album',
            headerShadowVisible: false,
            headerStyle: { backgroundColor: theme.colors.background },
            headerTintColor: theme.colors.textPrimary,
          }}
        />
        <Stack.Screen
          name="largest-media"
          options={{
            headerShown: true,
            title: 'Largest Media Files',
            headerShadowVisible: false,
            headerStyle: { backgroundColor: theme.colors.background },
            headerTintColor: theme.colors.textPrimary,
          }}
        />
        <Stack.Screen
          name="trash"
          options={{
            headerShown: true,
            title: 'Trash',
            headerShadowVisible: false,
            headerStyle: { backgroundColor: theme.colors.background },
            headerTintColor: theme.colors.textPrimary,
          }}
        />
        <Stack.Screen
          name="viewer/[id]"
          options={{
            headerShown: false,
            animation: 'fade',
            contentStyle: { backgroundColor: '#000000' },
          }}
        />
        <Stack.Screen
          name="remote-viewer/[id]"
          options={{
            headerShown: false,
            animation: 'fade',
            contentStyle: { backgroundColor: '#000000' },
          }}
        />
        <Stack.Screen
          name="settings"
          options={{
            headerShown: true,
            title: 'Settings',
            headerShadowVisible: false,
            headerStyle: { backgroundColor: theme.colors.background },
            headerTintColor: theme.colors.textPrimary,
            headerTitleStyle: {
              fontWeight: '600',
              fontSize: 18,
            },
          }}
        />
      </Stack>
      <LaunchSplashOverlay />
      <AppAlertHost />
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <GalleryProvider>
          <RootNavigator />
        </GalleryProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
