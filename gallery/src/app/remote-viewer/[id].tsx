import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BackIcon, PauseIcon, PlayIcon } from '@/components/Icons';
import { showAppAlert } from '@/components/AppAlert';
import {
  PocketGalleryVideoView,
  type NativeVideoStatusEvent,
} from '@/native/pocketGalleryNative';
import {
  buildStreamUrl,
  buildThumbnailUrl,
  downloadRemoteOriginal,
  loadPairedServer,
  type PairedServerConfig,
  type RemoteMediaItem,
} from '@/services/pocketnode';
import { MIN_TOUCH_TARGET } from '@/theme/tokens';
import { formatBytes, formatDuration } from '@/utils/format';

export default function RemoteViewerScreen() {
  const { payload } = useLocalSearchParams<{ id: string; payload?: string }>();
  const insets = useSafeAreaInsets();
  const scrubberWidthRef = useRef(0);

  const item = useMemo<RemoteMediaItem | null>(() => {
    if (!payload) return null;
    try {
      return JSON.parse(payload) as RemoteMediaItem;
    } catch {
      return null;
    }
  }, [payload]);

  const [config, setConfig] = useState<PairedServerConfig | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [videoPaused, setVideoPaused] = useState(false);
  const [seekTargetMs, setSeekTargetMs] = useState<number | undefined>(undefined);
  const [useFullImageFallback, setUseFullImageFallback] = useState(false);
  const [videoStatus, setVideoStatus] = useState<NativeVideoStatusEvent>({
    isPlaying: false,
    positionMs: 0,
    durationMs: item?.durationMs ?? 0,
    isBuffering: false,
    error: null,
  });

  useEffect(() => {
    loadPairedServer()
      .then((res) => {
        setConfig(res.config);
        setToken(res.token);
      })
      .catch(() => {});
  }, []);

  if (!item || !config) {
    return (
      <View style={[styles.root, styles.center]}>
        <StatusBar style="light" />
        <ActivityIndicator color="#0A84FF" />
      </View>
    );
  }

  const headersObj = token ? { Authorization: `Bearer ${token}` } : undefined;
  const headersJson = headersObj ? JSON.stringify(headersObj) : undefined;
  const streamUrl = item.streamUrl ?? buildStreamUrl(config.endpoint, item.id);
  const previewUrl = item.thumbUrl ?? buildThumbnailUrl(config.endpoint, item.id);

  const handleDownload = async () => {
    setDownloading(true);
    try {
      const res = await downloadRemoteOriginal(config, token, item);
      if (res.ok && res.data) {
        showAppAlert(
          'Download Complete',
          `Saved ${formatBytes(res.data.bytesWritten)} to:\n${res.data.outputPath}\nSHA-256 verified.`
        );
      } else {
        showAppAlert('Download Failed', res.error ?? 'Could not download file.');
      }
    } finally {
      setDownloading(false);
    }
  };

  const effectiveDuration =
    videoStatus.durationMs > 0 ? videoStatus.durationMs : item.durationMs;
  const progressRatio =
    effectiveDuration > 0
      ? Math.min(1, Math.max(0, videoStatus.positionMs / effectiveDuration))
      : 0;

  return (
    <View style={styles.root}>
      <StatusBar style="light" />

      {item.mediaType === 'video' && PocketGalleryVideoView ? (
        <PocketGalleryVideoView
          style={styles.fill}
          uri={streamUrl}
          headersJson={headersJson}
          paused={videoPaused}
          seekToMs={seekTargetMs}
          onStatus={(e) => setVideoStatus(e.nativeEvent)}
        />
      ) : (
        <Image
          source={{
            uri: useFullImageFallback ? streamUrl : previewUrl,
            headers: headersObj,
          }}
          style={styles.fill}
          resizeMode="contain"
          onError={() => {
            if (!useFullImageFallback && streamUrl && streamUrl !== previewUrl) {
              setUseFullImageFallback(true);
            }
          }}
        />
      )}

      <View style={[styles.topOverlay, { paddingTop: insets.top + 8 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          style={styles.iconBtn}
        >
          <BackIcon color="#FFFFFF" size={22} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title} numberOfLines={1}>
            {item.filename}
          </Text>
          <Text style={styles.subtitle}>
            PocketNode Remote · {formatBytes(item.sizeBytes)}
          </Text>
        </View>
      </View>

      <View
        style={[
          styles.bottomOverlay,
          { paddingBottom: Math.max(insets.bottom, 16) },
        ]}
      >
        {item.mediaType === 'video' ? (
          <View style={styles.videoRow}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setVideoPaused((p) => !p)}
              style={styles.iconBtn}
            >
              {videoStatus.isBuffering ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : videoPaused || !videoStatus.isPlaying ? (
                <PlayIcon color="#FFFFFF" size={22} />
              ) : (
                <PauseIcon color="#FFFFFF" size={22} />
              )}
            </Pressable>
            <Text style={styles.timeText}>
              {formatDuration(videoStatus.positionMs)}
            </Text>
            <Pressable
              onLayout={(e) => {
                scrubberWidthRef.current = e.nativeEvent.layout.width;
              }}
              onPress={(e) => {
                const w = scrubberWidthRef.current;
                if (w > 0 && effectiveDuration > 0) {
                  const ratio = Math.min(1, Math.max(0, e.nativeEvent.locationX / w));
                  setSeekTargetMs(Math.floor(ratio * effectiveDuration));
                }
              }}
              style={styles.scrubberHit}
            >
              <View style={styles.scrubberTrack}>
                <View
                  style={[styles.scrubberFill, { width: `${progressRatio * 100}%` }]}
                />
              </View>
            </Pressable>
            <Text style={styles.timeText}>{formatDuration(effectiveDuration)}</Text>
          </View>
        ) : null}

        <Pressable
          accessibilityRole="button"
          disabled={downloading}
          onPress={() => {
            handleDownload().catch(() => setDownloading(false));
          }}
          style={styles.downloadBtn}
        >
          {downloading ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <Text style={styles.downloadText}>
              Download Original ({formatBytes(item.sizeBytes)})
            </Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000000',
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  fill: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  topOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(0,0,0,0.5)',
    paddingHorizontal: 12,
    paddingBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
  },
  subtitle: {
    color: '#0A84FF',
    fontSize: 12,
    fontWeight: '600',
  },
  bottomOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: 16,
    paddingTop: 10,
    gap: 10,
  },
  videoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  timeText: {
    color: '#FFFFFF',
    fontSize: 12,
  },
  scrubberHit: {
    flex: 1,
    height: MIN_TOUCH_TARGET,
    justifyContent: 'center',
  },
  scrubberTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.3)',
    overflow: 'hidden',
  },
  scrubberFill: {
    height: 4,
    backgroundColor: '#0A84FF',
  },
  downloadBtn: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: 999,
    backgroundColor: '#0A84FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  downloadText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
});
