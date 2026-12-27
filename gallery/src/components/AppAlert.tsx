import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH_TARGET } from '@/theme/tokens';

export interface AppAlertButton {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void | Promise<void>;
}

interface AppAlertPayload {
  title?: string;
  message?: string;
  buttons: AppAlertButton[];
}

let listener: ((payload: AppAlertPayload) => void) | null = null;
let pending: AppAlertPayload | null = null;

/**
 * Drop-in replacement for React Native's `Alert.alert`, rendered in the
 * app's own design (theme surface, scrim, typography and pill buttons)
 * instead of the default Android dialog.
 */
export function showAppAlert(
  title?: string,
  message?: string,
  buttons?: AppAlertButton[]
) {
  const payload: AppAlertPayload = {
    title,
    message,
    buttons:
      buttons && buttons.length > 0 ? buttons : [{ text: 'OK' }],
  };
  if (listener) {
    listener(payload);
  } else {
    pending = payload;
  }
}

function runButtonPress(button?: AppAlertButton) {
  if (!button?.onPress) return;
  try {
    const result = button.onPress();
    if (result && typeof result.catch === 'function') {
      result.catch(() => {});
    }
  } catch {
    // Keep the dialog flow resilient; callers handle their own errors.
  }
}

export function AppAlertHost() {
  const { theme } = useAppTheme();
  const [current, setCurrent] = useState<AppAlertPayload | null>(null);
  const queueRef = useRef<AppAlertPayload[]>([]);

  useEffect(() => {
    listener = (payload) => {
      queueRef.current.push(payload);
      setCurrent((prev) => {
        if (prev) return prev;
        return queueRef.current.shift() ?? payload;
      });
    };
    if (pending) {
      const first = pending;
      pending = null;
      queueRef.current.unshift(first);
      setCurrent(queueRef.current.shift() ?? null);
    }
    return () => {
      listener = null;
    };
  }, []);

  const advance = useCallback(() => {
    setCurrent(queueRef.current.shift() ?? null);
  }, []);

  const handlePress = useCallback(
    (button: AppAlertButton) => {
      setCurrent(null);
      runButtonPress(button);
      advance();
    },
    [advance]
  );

  const handleDismiss = useCallback(() => {
    const cancelButton = current?.buttons.find((b) => b.style === 'cancel');
    setCurrent(null);
    runButtonPress(cancelButton);
    advance();
  }, [advance, current]);

  if (!current) return null;

  const isRow = current.buttons.length === 2;

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleDismiss}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Dismiss"
        onPress={handleDismiss}
        style={[styles.backdrop, { backgroundColor: theme.colors.scrim }]}
      >
        <Pressable
          accessibilityRole="none"
          onPress={() => {}}
          style={[
            styles.card,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
            },
          ]}
        >
          {current.title ? (
            <Text
              style={[
                theme.typography.sectionTitle,
                styles.crispText,
                styles.title,
                { color: theme.colors.textPrimary },
              ]}
            >
              {current.title}
            </Text>
          ) : null}
          {current.message ? (
            <Text
              style={[
                theme.typography.callout,
                styles.crispText,
                styles.message,
                { color: theme.colors.textSecondary },
              ]}
            >
              {current.message}
            </Text>
          ) : null}

          <View style={[styles.buttons, isRow ? styles.buttonsRow : styles.buttonsColumn]}>
            {current.buttons.map((button) => {
              const isCancel = button.style === 'cancel';
              const isDestructive = button.style === 'destructive';
              return (
                <Pressable
                  key={button.text}
                  accessibilityRole="button"
                  accessibilityLabel={button.text}
                  onPress={() => handlePress(button)}
                  style={({ pressed }) => [
                    styles.button,
                    isRow && styles.buttonFlex,
                    {
                      backgroundColor: isDestructive
                        ? theme.colors.danger
                        : isCancel
                          ? theme.colors.surfaceSubtle
                          : theme.colors.accent,
                      opacity: pressed ? 0.85 : 1,
                      transform: [{ scale: pressed ? 0.97 : 1 }],
                    },
                  ]}
                >
                  <Text
                    style={[
                      theme.typography.calloutMedium,
                      styles.crispText,
                      {
                        color: isCancel
                          ? theme.colors.textPrimary
                          : '#FFFFFF',
                      },
                    ]}
                  >
                    {button.text}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    borderRadius: 20,
    borderWidth: 1,
    padding: 20,
    shadowColor: '#000000',
    shadowOpacity: 0.22,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 12,
  },
  crispText: {
    includeFontPadding: false,
  },
  title: {
    textAlign: 'center',
  },
  message: {
    textAlign: 'center',
    marginTop: 8,
  },
  buttons: {
    marginTop: 20,
    gap: 10,
  },
  buttonsRow: {
    flexDirection: 'row',
  },
  buttonsColumn: {
    flexDirection: 'column',
  },
  button: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: 999,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonFlex: {
    flex: 1,
  },
});
