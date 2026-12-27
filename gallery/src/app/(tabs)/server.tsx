import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  LayoutAnimation,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  UIManager,
  useWindowDimensions,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TopBar } from '@/components/TopBar';
import { BrandLogo } from '@/components/BrandLogo';
import { CategoryTabs, type CategoryFilter } from '@/components/CategoryTabs';
import {
  CheckCircleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  EyeIcon,
  EyeOffIcon,
  LibraryIcon,
  LockIcon,
  PlayIcon,
  PlusIcon,
  QrCodeIcon,
  RefreshIcon,
  ServerIcon,
  UploadIcon,
} from '@/components/Icons';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}
import {
  getNetworkStatus,
  pickDeviceMediaForUpload,
  PocketGalleryQrScannerView,
  requestCameraPermission,
  subscribeToNetworkChanges,
  type NativeNetworkState,
} from '@/native/pocketGalleryNative';
import {
  buildThumbnailUrl,
  clearPairedServer,
  isTailscaleEndpoint,
  loadPairedServer,
  loginPocketNodeWithPassword,
  normalizeServerEndpoint,
  parsePairingPayload,
  savePairedServer,
  shareLocalItemsToPocketNode,
  syncRemoteLibrary,
  type PairedServerConfig,
  type RemoteAlbumItem,
  type RemoteMediaItem,
  type RemoteStorageSummary,
  type UploadableMediaInput,
} from '@/services/pocketnode';
import { useGallery } from '@/store/galleryStore';
import { useAppTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH_TARGET } from '@/theme/tokens';
import type { ServerConnectionState } from '@/types/media';
import { formatBytes, formatDuration } from '@/utils/format';

export default function ServerScreen() {
  const { theme } = useAppTheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { mediaItems: localMediaItems, getThumbnailUri } = useGallery();

  const [config, setConfig] = useState<PairedServerConfig | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [status, setStatus] = useState<ServerConnectionState>('disconnected');
  const [statusMessage, setStatusMessage] = useState<string>('No server paired');
  const [networkState, setNetworkState] = useState<NativeNetworkState>({
    connected: true,
    transport: 'wifi',
  });

  const [remoteItems, setRemoteItems] = useState<RemoteMediaItem[]>([]);
  const [remoteAlbums, setRemoteAlbums] = useState<RemoteAlbumItem[]>([]);
  const [remoteStorage, setRemoteStorage] = useState<RemoteStorageSummary | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [fabOpen, setFabOpen] = useState(false);

  const syncInFlightRef = useRef(false);
  const hasSyncedOnceRef = useRef(false);
  const networkConnectedRef = useRef(true);
  const configRef = useRef<PairedServerConfig | null>(null);
  const tokenRef = useRef<string | null>(null);
  configRef.current = config;
  tokenRef.current = token;

  const [remoteFilter, setRemoteFilter] = useState<CategoryFilter>('all');

  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [cameraGranted, setCameraGranted] = useState(false);
  const [connectingManual, setConnectingManual] = useState(false);

  const [uploadProgressText, setUploadProgressText] = useState<string | null>(null);
  const [galleryPickerOpen, setGalleryPickerOpen] = useState(false);
  const [pickerFilter, setPickerFilter] = useState<CategoryFilter>('all');
  const [pickedIds, setPickedIds] = useState<Set<string>>(() => new Set());
  const [pickerThumbs, setPickerThumbs] = useState<Record<string, string>>({});

  const [inputName, setInputName] = useState('Home Server');
  const [inputEndpoint, setInputEndpoint] = useState('http://192.168.');
  const [inputUsername, setInputUsername] = useState('');
  const [inputPassword, setInputPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const numColumns = width >= 640 ? 4 : 3;
  const tileSize = Math.floor((width - 2 * (numColumns - 1)) / numColumns);
  const pickerTileSize = Math.floor((width - 88) / 3);

  const remotePhotoCount = useMemo(
    () => remoteItems.filter((item) => item.mediaType === 'photo').length,
    [remoteItems]
  );
  const remoteVideoCount = useMemo(
    () => remoteItems.filter((item) => item.mediaType === 'video').length,
    [remoteItems]
  );
  const filteredRemoteItems = useMemo(() => {
    return remoteItems.filter((item) => {
      if (remoteFilter === 'photo' && item.mediaType !== 'photo') return false;
      if (remoteFilter === 'video' && item.mediaType !== 'video') return false;
      return true;
    });
  }, [remoteFilter, remoteItems]);

  const pickerFilteredLocalItems = useMemo(() => {
    if (pickerFilter === 'photo') {
      return localMediaItems.filter((item) => item.mediaType === 'photo');
    }
    if (pickerFilter === 'video') {
      return localMediaItems.filter((item) => item.mediaType === 'video');
    }
    return localMediaItems;
  }, [localMediaItems, pickerFilter]);

  useEffect(() => {
    if (!galleryPickerOpen) return;
    let active = true;
    for (const item of pickerFilteredLocalItems.slice(0, 60)) {
      if (pickerThumbs[item.id]) continue;
      getThumbnailUri(item)
        .then((uri) => {
          if (active && uri) {
            setPickerThumbs((prev) => (prev[item.id] ? prev : { ...prev, [item.id]: uri }));
          }
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [galleryPickerOpen, getThumbnailUri, pickerFilteredLocalItems, pickerThumbs]);

  const connectAndSync = useCallback(
    async (cfg: PairedServerConfig, tok: string | null, isReconnect = false) => {
      if (syncInFlightRef.current) return;
      if (!networkConnectedRef.current) {
        setStatus('offline');
        setStatusMessage('Offline');
        return;
      }

      syncInFlightRef.current = true;
      try {
        if (!hasSyncedOnceRef.current) {
          setStatus(isReconnect ? 'reconnecting' : 'connecting');
          setStatusMessage('Connecting...');
        } else {
          setStatus('reconnecting');
        }

        const res = await syncRemoteLibrary(cfg, tok, 90, 0);
        if (res.refreshedToken) {
          setToken(res.refreshedToken);
        }
        if (res.profile) {
          setConfig((prev) =>
            prev
              ? {
                  ...prev,
                  username: res.profile?.username ?? prev.username,
                  displayName: res.profile?.displayName ?? prev.displayName,
                  userRole: res.profile?.role ?? prev.userRole,
                }
              : prev
          );
        }
        if (res.ok) {
          hasSyncedOnceRef.current = true;
          setStatus('connected');
          const now = new Date();
          const hh = String(now.getHours()).padStart(2, '0');
          const mm = String(now.getMinutes()).padStart(2, '0');
          setLastSyncedAt(`${hh}:${mm}`);
          setStatusMessage(
            `${cfg.viaTailscale ? 'Tailscale' : 'LAN'} · ${res.items.length} items`
          );
          setRemoteItems(res.items);
          setRemoteAlbums(res.albums);
          setRemoteStorage(res.storage);
        } else {
          setStatus('error');
          setStatusMessage(res.error ?? 'Connection failed');
        }
      } finally {
        syncInFlightRef.current = false;
      }
    },
    []
  );

  useEffect(() => {
    let mounted = true;
    getNetworkStatus()
      .then((net) => {
        if (!mounted) return;
        networkConnectedRef.current = net.connected;
        setNetworkState(net);
      })
      .catch(() => {});

    loadPairedServer()
      .then(({ config: savedCfg, token: savedToken }) => {
        if (!mounted || !savedCfg) return;
        setConfig(savedCfg);
        setToken(savedToken);
        connectAndSync(savedCfg, savedToken, false).catch(() => {});
      })
      .catch(() => {});

    const unsubNet = subscribeToNetworkChanges((nextNet) => {
      const wasConnected = networkConnectedRef.current;
      networkConnectedRef.current = nextNet.connected;
      setNetworkState(nextNet);
      const activeCfg = configRef.current;
      if (!nextNet.connected) {
        if (activeCfg) {
          setStatus('offline');
          setStatusMessage('Offline');
        }
      } else if (!wasConnected && activeCfg) {
        connectAndSync(activeCfg, tokenRef.current, true).catch(() => {});
      }
    });

    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && configRef.current) {
        connectAndSync(configRef.current, tokenRef.current, true).catch(() => {});
      }
    });

    return () => {
      mounted = false;
      unsubNet();
      appSub.remove();
    };
  }, [connectAndSync]);

  const handleSaveManual = async () => {
    const cleanEndpoint = normalizeServerEndpoint(inputEndpoint);
    if (!cleanEndpoint) {
      Alert.alert('Invalid Address', 'Enter a valid server address such as http://192.168.1.50:8080');
      return;
    }
    if (!inputUsername.trim() || !inputPassword) {
      Alert.alert('Credentials Required', 'Enter your PocketNode username and password.');
      return;
    }

    setConnectingManual(true);
    try {
      const loginRes = await loginPocketNodeWithPassword(
        cleanEndpoint,
        inputUsername,
        inputPassword
      );
      if (!loginRes.ok) {
        Alert.alert('Login Failed', loginRes.error ?? 'Invalid username or password.');
        return;
      }

      const resolvedToken = loginRes.token ?? '';
      const newConfig: PairedServerConfig = {
        id: 'primary',
        serverName: inputName.trim() || 'Home Server',
        endpoint: cleanEndpoint,
        certificateFingerprint: '',
        viaTailscale: isTailscaleEndpoint(cleanEndpoint),
        username: loginRes.profile?.username ?? inputUsername.trim(),
        displayName: loginRes.profile?.displayName,
        userRole: loginRes.profile?.role,
      };
      await savePairedServer(newConfig, resolvedToken, loginRes.refreshToken);
      setConfig(newConfig);
      setToken(resolvedToken || null);
      setManualModalOpen(false);
      setInputPassword('');
      setShowPassword(false);
      connectAndSync(newConfig, resolvedToken || null, false).catch(() => {});
    } finally {
      setConnectingManual(false);
    }
  };

  const runBatchUpload = async (items: UploadableMediaInput[], sourceLabel: string) => {
    if (!config || items.length === 0) return;
    setUploadProgressText(`Uploading 0 / ${items.length}...`);
    try {
      const res = await shareLocalItemsToPocketNode(items, (done, total) => {
        setUploadProgressText(`Uploading ${done} / ${total}...`);
      });
      if (res.uploaded > 0 && res.failed === 0) {
        Alert.alert(
          'Upload Complete',
          `Uploaded ${res.uploaded} item(s) from ${sourceLabel} to ${config.serverName}.`
        );
        connectAndSync(config, token, true).catch(() => {});
      } else if (res.uploaded > 0) {
        Alert.alert(
          'Partial Upload',
          `Uploaded ${res.uploaded}, ${res.failed} failed${res.error ? ` (${res.error})` : ''}.`
        );
        connectAndSync(config, token, true).catch(() => {});
      } else {
        Alert.alert('Upload Failed', res.error ?? 'Could not upload selected media.');
      }
    } finally {
      setUploadProgressText(null);
    }
  };

  const handleUploadFromDeviceGallery = async () => {
    if (!config || uploadProgressText) return;
    try {
      const picked = await pickDeviceMediaForUpload();
      if (!picked || picked.length === 0) return;
      await runBatchUpload(picked, 'Device Gallery');
    } catch (e) {
      Alert.alert(
        'Device Gallery Picker',
        e instanceof Error ? e.message : 'Unable to pick photos or videos.'
      );
    }
  };

  const handleUploadFromPocketGallery = async () => {
    const selected = localMediaItems.filter((item) => pickedIds.has(item.id));
    if (selected.length === 0) return;
    setGalleryPickerOpen(false);
    setPickedIds(new Set());
    await runBatchUpload(selected, 'PocketGallery');
  };

  const openQrPairing = async () => {
    const granted = await requestCameraPermission();
    setCameraGranted(granted);
    setQrModalOpen(true);
  };

  const handleQrPayload = async (rawValue: string) => {
    const parsed = parsePairingPayload(rawValue);
    if (!parsed) {
      Alert.alert('Invalid QR Code', 'QR code does not contain a valid PocketNode pairing payload.');
      return;
    }
    setQrModalOpen(false);
    await savePairedServer(parsed.config, parsed.token);
    setConfig(parsed.config);
    setToken(parsed.token || null);
    connectAndSync(parsed.config, parsed.token || null, false).catch(() => {});
  };

  const handleDisconnect = () => {
    Alert.alert(
      'Disconnect PocketNode?',
      'Removes saved server credentials from Android Keystore. Local media is untouched.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: async () => {
            await clearPairedServer();
            hasSyncedOnceRef.current = false;
            setDropdownOpen(false);
            setFabOpen(false);
            setLastSyncedAt(null);
            setConfig(null);
            setToken(null);
            setRemoteItems([]);
            setRemoteAlbums([]);
            setRemoteStorage(null);
            setStatus('disconnected');
            setStatusMessage('No server paired');
          },
        },
      ]
    );
  };

  const authHeaders = token ? { Authorization: `Bearer ${token}` } : undefined;
  const authName = config?.displayName || config?.username || null;
  const authHandle = config?.username ? `@${config.username}` : config?.endpoint ?? '';
  const authInitial = (authName ?? 'P').charAt(0).toUpperCase();
  const authRoleLabel = config?.userRole
    ? config.userRole.charAt(0).toUpperCase() + config.userRole.slice(1).toLowerCase()
    : 'Member';

  const toggleDropdown = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setDropdownOpen((prev) => !prev);
  };

  const toggleFab = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setFabOpen((prev) => !prev);
  };

  const closeFab = () => setFabOpen(false);

  const renderFabAction = (
    label: string,
    icon: React.ReactNode,
    onPress: () => void,
    disabled = false
  ) => (
    <View key={label} style={styles.fabActionRow}>
      <View
        style={[
          styles.fabActionLabel,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.border,
          },
        ]}
      >
        <Text
          style={[
            theme.typography.caption,
            styles.crispText,
            { color: theme.colors.textPrimary },
          ]}
        >
          {label}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => {
          closeFab();
          onPress();
        }}
        style={({ pressed }) => [
          styles.fabActionButton,
          {
            backgroundColor: theme.colors.accent,
            opacity: disabled ? 0.45 : pressed ? 0.85 : 1,
          },
        ]}
      >
        {icon}
      </Pressable>
    </View>
  );

  const isSyncing = status === 'connecting' || status === 'reconnecting';
  const isEffectiveConnected =
    status === 'connected' || (status === 'reconnecting' && hasSyncedOnceRef.current);
  const badgeColor = isEffectiveConnected
    ? theme.colors.success
    : isSyncing
      ? theme.colors.accent
      : status === 'error'
        ? theme.colors.danger
        : theme.colors.warning;
  const badgeLabel = isEffectiveConnected
    ? 'Connected'
    : isSyncing
      ? 'Syncing'
      : status === 'offline'
        ? 'Offline'
        : status === 'error'
          ? 'Error'
          : 'Disconnected';

  const storageUsageFraction =
    remoteStorage && remoteStorage.totalBytes > 0
      ? Math.min(1, Math.max(0.02, remoteStorage.usedBytes / remoteStorage.totalBytes))
      : 0;

  return (
    <View style={[styles.screen, { backgroundColor: theme.colors.background }]}>
      <TopBar title="Server" />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {config ? (
          <View
            style={[
              styles.serverDropdownCard,
              { backgroundColor: theme.colors.surface },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Toggle server options"
              accessibilityState={{ expanded: dropdownOpen }}
              onPress={toggleDropdown}
              style={({ pressed }) => [
                styles.compactHeaderBar,
                pressed && { backgroundColor: theme.colors.surfaceSubtle },
              ]}
            >
              <ServerIcon
                color={badgeColor}
                size={20}
                filled={isEffectiveConnected}
              />
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    theme.typography.calloutMedium,
                    styles.crispText,
                    { color: theme.colors.textPrimary },
                  ]}
                  numberOfLines={1}
                >
                  {config.serverName}
                </Text>
                <Text
                  style={[
                    theme.typography.caption,
                    styles.crispText,
                    { color: theme.colors.textSecondary, marginTop: 1 },
                  ]}
                  numberOfLines={1}
                >
                  {authName ? `@${config.username ?? authName} · ` : ''}
                  {statusMessage}
                </Text>
              </View>

              <View
                style={[
                  styles.connectionPill,
                  { backgroundColor: `${badgeColor}18` },
                ]}
              >
                <View
                  style={[styles.connectionDot, { backgroundColor: badgeColor }]}
                />
                <Text
                  style={[
                    theme.typography.caption,
                    styles.crispText,
                    { color: badgeColor },
                  ]}
                >
                  {badgeLabel}
                </Text>
              </View>

              <View
                style={{
                  transform: [{ rotate: dropdownOpen ? '180deg' : '0deg' }],
                }}
              >
                <ChevronDownIcon color={theme.colors.textSecondary} size={18} />
              </View>
            </Pressable>

            {uploadProgressText ? (
              <View
                style={[
                  styles.uploadBanner,
                  { borderTopColor: theme.colors.separator },
                ]}
              >
                <ActivityIndicator size="small" color={theme.colors.accent} />
                <Text
                  style={[
                    theme.typography.caption,
                    styles.crispText,
                    { color: theme.colors.accent },
                  ]}
                >
                  {uploadProgressText}
                </Text>
              </View>
            ) : null}

            {dropdownOpen ? (
              <View
                style={[
                  styles.dropdownBody,
                  { borderTopColor: theme.colors.separator },
                ]}
              >
                <View
                  style={[
                    styles.profileRow,
                    { backgroundColor: theme.colors.background },
                  ]}
                >
                  <View
                    style={[
                      styles.avatarCircle,
                      { backgroundColor: theme.colors.accentSubtle },
                    ]}
                  >
                    <Text
                      style={[
                        theme.typography.calloutMedium,
                        styles.crispText,
                        { color: theme.colors.accent },
                      ]}
                    >
                      {authInitial}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        theme.typography.calloutMedium,
                        styles.crispText,
                        { color: theme.colors.textPrimary },
                      ]}
                      numberOfLines={1}
                    >
                      {authName ?? 'Signed in account'}
                    </Text>
                    <Text
                      style={[
                        theme.typography.caption,
                        styles.crispText,
                        { color: theme.colors.textSecondary, marginTop: 1 },
                      ]}
                      numberOfLines={1}
                    >
                      {authHandle} · {config.endpoint}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.rolePill,
                      { backgroundColor: theme.colors.surface },
                    ]}
                  >
                    <Text
                      style={[
                        theme.typography.caption,
                        styles.crispText,
                        { color: theme.colors.accent },
                      ]}
                    >
                      {authRoleLabel}
                    </Text>
                  </View>
                </View>

                {remoteStorage ? (
                  <View style={styles.compactStorageBox}>
                    <View style={styles.storageTopRow}>
                      <Text
                        style={[
                          theme.typography.caption,
                          styles.crispText,
                          { color: theme.colors.textPrimary },
                        ]}
                      >
                        {formatBytes(remoteStorage.usedBytes)} /{' '}
                        {formatBytes(remoteStorage.totalBytes)}
                      </Text>
                      <Text
                        style={[
                          theme.typography.caption,
                          styles.crispText,
                          { color: theme.colors.textSecondary },
                        ]}
                      >
                        {formatBytes(remoteStorage.availableBytes)} free
                      </Text>
                    </View>
                    {remoteStorage.totalBytes > 0 ? (
                      <View
                        style={[
                          styles.storageTrack,
                          { backgroundColor: theme.colors.surfaceSubtle },
                        ]}
                      >
                        <View
                          style={[
                            styles.storageFill,
                            {
                              backgroundColor: theme.colors.accent,
                              width: `${Math.round(storageUsageFraction * 100)}%`,
                            },
                          ]}
                        />
                      </View>
                    ) : null}
                    <Text
                      style={[
                        theme.typography.caption,
                        styles.crispText,
                        { color: theme.colors.textSecondary, marginTop: 6 },
                      ]}
                    >
                      Photos {formatBytes(remoteStorage.photoBytes)} · Videos{' '}
                      {formatBytes(remoteStorage.videoBytes)}
                    </Text>
                  </View>
                ) : null}

                <View
                  style={[
                    styles.dropdownDivider,
                    { backgroundColor: theme.colors.separator },
                  ]}
                />

                <Pressable
                  accessibilityRole="button"
                  disabled={isSyncing}
                  onPress={() => {
                    connectAndSync(config, token, false).catch(() => {});
                  }}
                  style={({ pressed }) => [
                    styles.dropdownRow,
                    pressed && { backgroundColor: theme.colors.surfaceSubtle },
                  ]}
                >
                  <RefreshIcon color={theme.colors.accent} size={18} />
                  <Text
                    style={[
                      theme.typography.calloutMedium,
                      styles.crispText,
                      { color: theme.colors.textPrimary, flex: 1 },
                    ]}
                  >
                    Sync Now
                  </Text>
                  <Text
                    style={[
                      theme.typography.caption,
                      styles.crispText,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    {isSyncing
                      ? 'Syncing...'
                      : lastSyncedAt
                        ? `Synced ${lastSyncedAt}`
                        : networkState.transport.toUpperCase()}
                  </Text>
                </Pressable>

                <View
                  style={[
                    styles.groupedDivider,
                    { backgroundColor: theme.colors.separator },
                  ]}
                />

                <Pressable
                  accessibilityRole="button"
                  disabled={Boolean(uploadProgressText)}
                  onPress={() => {
                    setDropdownOpen(false);
                    setPickedIds(new Set());
                    setPickerFilter('all');
                    setGalleryPickerOpen(true);
                  }}
                  style={({ pressed }) => [
                    styles.dropdownRow,
                    pressed && { backgroundColor: theme.colors.surfaceSubtle },
                  ]}
                >
                  <LibraryIcon color={theme.colors.accent} size={18} />
                  <Text
                    style={[
                      theme.typography.calloutMedium,
                      styles.crispText,
                      { color: theme.colors.textPrimary, flex: 1 },
                    ]}
                    numberOfLines={1}
                  >
                    Upload from PocketGallery
                  </Text>
                  <ChevronRightIcon color={theme.colors.textTertiary} size={16} />
                </Pressable>

                <View
                  style={[
                    styles.groupedDivider,
                    { backgroundColor: theme.colors.separator },
                  ]}
                />

                <Pressable
                  accessibilityRole="button"
                  disabled={Boolean(uploadProgressText)}
                  onPress={() => {
                    setDropdownOpen(false);
                    handleUploadFromDeviceGallery().catch(() => {});
                  }}
                  style={({ pressed }) => [
                    styles.dropdownRow,
                    pressed && { backgroundColor: theme.colors.surfaceSubtle },
                  ]}
                >
                  <UploadIcon color={theme.colors.accent} size={18} />
                  <Text
                    style={[
                      theme.typography.calloutMedium,
                      styles.crispText,
                      { color: theme.colors.textPrimary, flex: 1 },
                    ]}
                    numberOfLines={1}
                  >
                    Upload from Device Gallery
                  </Text>
                  <ChevronRightIcon color={theme.colors.textTertiary} size={16} />
                </Pressable>

                <View
                  style={[
                    styles.groupedDivider,
                    { backgroundColor: theme.colors.separator },
                  ]}
                />

                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setDropdownOpen(false);
                    handleDisconnect();
                  }}
                  style={({ pressed }) => [
                    styles.dropdownRow,
                    pressed && { backgroundColor: theme.colors.surfaceSubtle },
                  ]}
                >
                  <CloseIcon color={theme.colors.danger} size={18} />
                  <Text
                    style={[
                      theme.typography.calloutMedium,
                      styles.crispText,
                      { color: theme.colors.danger, flex: 1 },
                    ]}
                  >
                    Disconnect
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : (
          <View
            style={[
              styles.surfaceBlock,
              { backgroundColor: theme.colors.surface },
            ]}
          >
            <View style={styles.statusHeader}>
              <ServerIcon color={theme.colors.textSecondary} size={22} />
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    theme.typography.sectionTitle,
                    styles.crispText,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  Offline Mode
                </Text>
                <Text
                  style={[
                    theme.typography.caption,
                    styles.crispText,
                    { color: theme.colors.textSecondary, marginTop: 2 },
                  ]}
                >
                  No server paired ({networkState.transport.toUpperCase()})
                </Text>
              </View>
            </View>

            <View style={{ marginTop: 12, gap: 10 }}>
              <BrandLogo variant="primary" size={32} subtitle="Local LAN HTTP or Tailscale HTTPS" />
              <Text
                style={[
                  theme.typography.callout,
                  { color: theme.colors.textSecondary },
                ]}
              >
                Connect to your home PocketNode server to browse remote photos,
                stream videos, or upload media over LAN.
              </Text>
            </View>

            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Connect via HTTP LAN or HTTPS"
                onPress={() => setManualModalOpen(true)}
                style={({ pressed }) => [
                  styles.primaryButton,
                  {
                    backgroundColor: pressed
                      ? theme.colors.accentPressed
                      : theme.colors.accent,
                  },
                ]}
              >
                <LockIcon color="#FFFFFF" size={18} />
                <Text style={[theme.typography.calloutMedium, styles.primaryText]}>
                  Connect Local LAN / HTTPS
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Pair with QR code"
                onPress={() => {
                  openQrPairing().catch(() => {});
                }}
                style={({ pressed }) => [
                  styles.secondaryButton,
                  {
                    backgroundColor: pressed
                      ? theme.colors.surfaceSubtle
                      : theme.colors.background,
                  },
                ]}
              >
                <QrCodeIcon color={theme.colors.textPrimary} size={18} />
                <Text
                  style={[
                    theme.typography.calloutMedium,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  Pair via QR Code
                </Text>
              </Pressable>
            </View>
          </View>
        )}

        {remoteAlbums.length > 0 ? (
          <View style={styles.section}>
            <Text
              style={[
                theme.typography.caption,
                styles.sectionPad,
                { color: theme.colors.textSecondary },
              ]}
            >
              REMOTE ALBUMS
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.albumStrip}
            >
              {remoteAlbums.map((album) => (
                <View
                  key={album.id}
                  style={[
                    styles.remoteAlbumPill,
                    { backgroundColor: theme.colors.surface },
                  ]}
                >
                  <Text
                    style={[
                      theme.typography.calloutMedium,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    {album.name}
                  </Text>
                  <Text
                    style={[
                      theme.typography.caption,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    {album.mediaCount}
                  </Text>
                </View>
              ))}
            </ScrollView>
          </View>
        ) : null}

        {config && remoteItems.length > 0 ? (
          <View style={styles.section}>
            <Text
              style={[
                theme.typography.caption,
                styles.sectionPad,
                { color: theme.colors.textSecondary },
              ]}
            >
              REMOTE MEDIA
            </Text>
            <CategoryTabs
              value={remoteFilter}
              onChange={setRemoteFilter}
              options={[
                { key: 'all', label: `All (${remoteItems.length})` },
                { key: 'photo', label: `Photos (${remotePhotoCount})` },
                { key: 'video', label: `Videos (${remoteVideoCount})` },
              ]}
              style={styles.sectionPad}
            />
            {filteredRemoteItems.length === 0 ? (
              <Text
                style={[
                  theme.typography.callout,
                  styles.sectionPad,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {remoteFilter === 'photo'
                  ? 'No photos on this server yet.'
                  : remoteFilter === 'video'
                    ? 'No videos on this server yet.'
                    : 'No remote media yet.'}
              </Text>
            ) : null}
            <View style={styles.remoteGrid}>
              {filteredRemoteItems.map((item) => {
                const thumbUrl =
                  item.thumbUrl ?? buildThumbnailUrl(config.endpoint, item.id);
                const isVideo = item.mediaType === 'video';
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Remote ${item.mediaType}: ${item.filename}`}
                    onPress={() => {
                      router.push({
                        pathname: '/remote-viewer/[id]',
                        params: {
                          id: item.id,
                          payload: JSON.stringify(item),
                        },
                      });
                    }}
                    style={{
                      width: tileSize,
                      height: tileSize,
                      backgroundColor: isVideo
                        ? '#1C1C1E'
                        : theme.colors.surfaceSubtle,
                      justifyContent: 'center',
                      alignItems: 'center',
                    }}
                  >
                    {!isVideo ? (
                      <Image
                        source={{ uri: thumbUrl, headers: authHeaders }}
                        style={styles.tileImage}
                        resizeMode="cover"
                        fadeDuration={0}
                      />
                    ) : (
                      <View style={styles.videoTileCenter}>
                        <View style={styles.videoPlayCircle}>
                          <PlayIcon color="#FFFFFF" size={18} />
                        </View>
                        <Text style={styles.videoNameText} numberOfLines={1}>
                          {item.filename}
                        </Text>
                      </View>
                    )}
                    <View style={styles.remoteBadge}>
                      <Text style={styles.remoteBadgeText}>REMOTE</Text>
                    </View>
                    {isVideo ? (
                      <View style={styles.durationBadge}>
                        <Text style={styles.remoteBadgeText}>
                          {item.durationMs > 0
                            ? formatDuration(item.durationMs)
                            : 'VIDEO'}
                        </Text>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
      </ScrollView>

      {/* Floating '+' quick actions — rendered only on this Server screen. */}
      <View
        pointerEvents="box-none"
        style={[
          styles.fabHost,
          { bottom: Math.max(insets.bottom, 12) + 72 },
        ]}
      >
        {fabOpen ? (
          <View style={styles.fabMenu}>
            {config ? (
              <>
                {renderFabAction(
                  'Sync Now',
                  <RefreshIcon color="#FFFFFF" size={20} />,
                  () => {
                    connectAndSync(config, token, false).catch(() => {});
                  },
                  isSyncing
                )}
                {renderFabAction(
                  'Upload from PocketGallery',
                  <LibraryIcon color="#FFFFFF" size={20} />,
                  () => {
                    setPickedIds(new Set());
                    setPickerFilter('all');
                    setGalleryPickerOpen(true);
                  },
                  Boolean(uploadProgressText)
                )}
                {renderFabAction(
                  'Upload from Device Gallery',
                  <UploadIcon color="#FFFFFF" size={20} />,
                  () => {
                    handleUploadFromDeviceGallery().catch(() => {});
                  },
                  Boolean(uploadProgressText)
                )}
              </>
            ) : (
              <>
                {renderFabAction(
                  'Connect LAN / HTTPS',
                  <LockIcon color="#FFFFFF" size={20} />,
                  () => setManualModalOpen(true)
                )}
                {renderFabAction(
                  'Pair via QR Code',
                  <QrCodeIcon color="#FFFFFF" size={20} />,
                  () => {
                    openQrPairing().catch(() => {});
                  }
                )}
              </>
            )}
          </View>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            fabOpen
              ? 'Close server quick actions'
              : config
                ? 'Open server quick actions: upload or sync'
                : 'Open server quick actions: connect or pair'
          }
          accessibilityState={{ expanded: fabOpen, disabled: Boolean(uploadProgressText) }}
          disabled={Boolean(uploadProgressText)}
          onPress={toggleFab}
          style={({ pressed }) => [
            styles.fabMain,
            {
              backgroundColor: theme.colors.accent,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          {uploadProgressText ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <View
              style={{
                transform: [{ rotate: fabOpen ? '45deg' : '0deg' }],
              }}
            >
              <PlusIcon color="#FFFFFF" size={26} />
            </View>
          )}
        </Pressable>
      </View>

      <Modal
        visible={manualModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setManualModalOpen(false)}
      >
        <View style={[styles.modalBackdrop, { backgroundColor: theme.colors.scrim }]}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: theme.colors.surface },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text
                style={[
                  theme.typography.sectionTitle,
                  { color: theme.colors.textPrimary },
                ]}
              >
                Connect PocketNode
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => setManualModalOpen(false)}
                style={styles.closeBtn}
              >
                <CloseIcon color={theme.colors.textSecondary} size={20} />
              </Pressable>
            </View>

            <TextInput
              value={inputName}
              onChangeText={setInputName}
              placeholder="Server Name"
              placeholderTextColor={theme.colors.textTertiary}
              style={[
                styles.input,
                {
                  backgroundColor: theme.colors.background,
                  color: theme.colors.textPrimary,
                },
              ]}
            />
            <TextInput
              value={inputEndpoint}
              onChangeText={setInputEndpoint}
              placeholder="http://192.168.1.50:8080"
              placeholderTextColor={theme.colors.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={[
                styles.input,
                {
                  backgroundColor: theme.colors.background,
                  color: theme.colors.textPrimary,
                },
              ]}
            />
            <TextInput
              value={inputUsername}
              onChangeText={setInputUsername}
              placeholder="Username"
              placeholderTextColor={theme.colors.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.input,
                {
                  backgroundColor: theme.colors.background,
                  color: theme.colors.textPrimary,
                },
              ]}
            />
            <View
              style={[
                styles.passwordRow,
                { backgroundColor: theme.colors.background },
              ]}
            >
              <TextInput
                value={inputPassword}
                onChangeText={setInputPassword}
                placeholder="Password"
                placeholderTextColor={theme.colors.textTertiary}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry={!showPassword}
                style={[
                  styles.passwordInput,
                  { color: theme.colors.textPrimary },
                ]}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                onPress={() => setShowPassword((prev) => !prev)}
                style={styles.eyeButton}
              >
                {showPassword ? (
                  <EyeOffIcon color={theme.colors.textSecondary} size={20} />
                ) : (
                  <EyeIcon color={theme.colors.textSecondary} size={20} />
                )}
              </Pressable>
            </View>

            <Pressable
              accessibilityRole="button"
              disabled={connectingManual}
              onPress={() => {
                handleSaveManual().catch(() => setConnectingManual(false));
              }}
              style={[
                styles.primaryButton,
                { backgroundColor: theme.colors.accent },
              ]}
            >
              {connectingManual ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={[theme.typography.calloutMedium, styles.primaryText]}>
                  Save & Connect
                </Text>
              )}
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal
        visible={qrModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setQrModalOpen(false)}
      >
        <View style={[styles.modalBackdrop, { backgroundColor: theme.colors.scrim }]}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: theme.colors.surface },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text
                style={[
                  theme.typography.sectionTitle,
                  { color: theme.colors.textPrimary },
                ]}
              >
                Scan Pairing QR
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => setQrModalOpen(false)}
                style={styles.closeBtn}
              >
                <CloseIcon color={theme.colors.textSecondary} size={20} />
              </Pressable>
            </View>

            <View style={styles.qrPreviewBox}>
              {cameraGranted && PocketGalleryQrScannerView ? (
                <PocketGalleryQrScannerView
                  style={styles.qrPreviewFill}
                  active={qrModalOpen}
                  onQrScanned={(e) => {
                    handleQrPayload(e.nativeEvent.value).catch(() => {});
                  }}
                />
              ) : (
                <Text
                  style={[
                    theme.typography.callout,
                    { color: theme.colors.textSecondary, textAlign: 'center', padding: 16 },
                  ]}
                >
                  Camera permission not granted or native scanner unavailable. Use Manual LAN / HTTPS connection instead.
                </Text>
              )}
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={galleryPickerOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setGalleryPickerOpen(false)}
      >
        <View style={[styles.modalBackdrop, { backgroundColor: theme.colors.scrim }]}>
          <View
            style={[
              styles.modalCard,
              styles.pickerModalCard,
              { backgroundColor: theme.colors.surface },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text
                style={[
                  theme.typography.sectionTitle,
                  { color: theme.colors.textPrimary },
                ]}
              >
                Upload from PocketGallery
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => setGalleryPickerOpen(false)}
                style={styles.closeBtn}
              >
                <CloseIcon color={theme.colors.textSecondary} size={20} />
              </Pressable>
            </View>

            <CategoryTabs
              value={pickerFilter}
              onChange={setPickerFilter}
              options={[
                { key: 'all', label: 'All' },
                { key: 'photo', label: 'Photos' },
                { key: 'video', label: 'Videos' },
              ]}
            />

            <ScrollView style={styles.pickerScroll} contentContainerStyle={styles.pickerGrid}>
              {pickerFilteredLocalItems.slice(0, 60).map((item) => {
                const isSelected = pickedIds.has(item.id);
                const thumb = pickerThumbs[item.id] ?? item.contentUri;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: isSelected }}
                    onPress={() => {
                      setPickedIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(item.id)) next.delete(item.id);
                        else next.add(item.id);
                        return next;
                      });
                    }}
                    style={{
                      width: pickerTileSize,
                      height: pickerTileSize,
                      backgroundColor: theme.colors.background,
                      borderRadius: 6,
                      overflow: 'hidden',
                    }}
                  >
                    <Image
                      source={{ uri: thumb }}
                      style={styles.tileImage}
                      resizeMode="cover"
                      fadeDuration={0}
                    />
                    {item.mediaType === 'video' ? (
                      <View style={styles.durationBadge}>
                        <Text style={styles.remoteBadgeText}>
                          {formatDuration(item.durationMs)}
                        </Text>
                      </View>
                    ) : null}
                    <View style={styles.pickerCheck}>
                      <CheckCircleIcon
                        color={isSelected ? theme.colors.accent : '#FFFFFF'}
                        size={20}
                        filled={isSelected}
                      />
                    </View>
                  </Pressable>
                );
              })}
              {pickerFilteredLocalItems.length === 0 ? (
                <Text
                  style={[
                    theme.typography.callout,
                    { color: theme.colors.textSecondary, paddingVertical: 20 },
                  ]}
                >
                  No local media found in this category.
                </Text>
              ) : null}
            </ScrollView>

            <Pressable
              accessibilityRole="button"
              disabled={pickedIds.size === 0}
              onPress={() => {
                handleUploadFromPocketGallery().catch(() => {});
              }}
              style={[
                styles.primaryButton,
                {
                  backgroundColor:
                    pickedIds.size > 0
                      ? theme.colors.accent
                      : theme.colors.surfaceSubtle,
                },
              ]}
            >
              <Text
                style={[
                  theme.typography.calloutMedium,
                  {
                    color: pickedIds.size > 0 ? '#FFFFFF' : theme.colors.textTertiary,
                  },
                ]}
              >
                {pickedIds.size > 0
                  ? `Upload Selected (${pickedIds.size})`
                  : 'Select Photos or Videos'}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  content: {
    paddingBottom: 112,
    gap: 18,
  },
  surfaceBlock: {
    marginHorizontal: 16,
    borderRadius: 12,
    padding: 16,
  },
  crispText: {
    includeFontPadding: false,
  },
  statusHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  connectionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  connectionDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  serverDropdownCard: {
    marginHorizontal: 16,
    borderRadius: 12,
    overflow: 'hidden',
  },
  compactHeaderBar: {
    minHeight: 56,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  uploadBanner: {
    borderTopWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dropdownBody: {
    borderTopWidth: 1,
  },
  profileRow: {
    marginHorizontal: 12,
    marginTop: 10,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  compactStorageBox: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
  },
  dropdownDivider: {
    height: 1,
  },
  dropdownRow: {
    minHeight: 46,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatarCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rolePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  actions: {
    marginTop: 14,
    gap: 10,
  },
  groupedDivider: {
    height: 1,
    marginLeft: 44,
  },
  storageTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  storageTrack: {
    height: 4,
    borderRadius: 999,
    marginTop: 6,
    overflow: 'hidden',
  },
  storageFill: {
    height: '100%',
    borderRadius: 999,
  },
  videoTileCenter: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    gap: 6,
  },
  videoPlayCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 2,
  },
  videoNameText: {
    color: '#D1D1D6',
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '500',
    includeFontPadding: false,
  },
  pickerModalCard: {
    maxHeight: '82%',
  },
  pickerScroll: {
    maxHeight: 340,
  },
  pickerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
  },
  pickerCheck: {
    position: 'absolute',
    top: 4,
    right: 4,
  },
  halfButton: {
    flex: 1,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButton: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryText: {
    color: '#FFFFFF',
  },
  secondaryButton: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  section: {
    gap: 8,
  },
  sectionPad: {
    paddingHorizontal: 16,
  },
  albumStrip: {
    paddingHorizontal: 16,
    gap: 10,
  },
  remoteAlbumPill: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    minWidth: 110,
  },
  remoteGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 2,
  },
  tileImage: {
    width: '100%',
    height: '100%',
  },
  remoteBadge: {
    position: 'absolute',
    left: 4,
    top: 4,
    backgroundColor: 'rgba(10, 132, 255, 0.85)',
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  durationBadge: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    backgroundColor: 'rgba(0,0,0,0.6)',
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  remoteBadgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '700',
  },
  fabHost: {
    position: 'absolute',
    right: 16,
    alignItems: 'flex-end',
    zIndex: 20,
    elevation: 20,
  },
  fabMenu: {
    alignItems: 'flex-end',
    gap: 10,
    marginBottom: 12,
  },
  fabActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  fabActionLabel: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
    shadowColor: '#000000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  fabActionButton: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  fabMain: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.22,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 5 },
    elevation: 10,
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    borderRadius: 16,
    padding: 20,
    gap: 12,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  closeBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    minHeight: 46,
    borderRadius: 10,
    paddingHorizontal: 14,
  },
  passwordRow: {
    minHeight: 48,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 14,
    paddingRight: 4,
  },
  passwordInput: {
    flex: 1,
    minHeight: 48,
  },
  eyeButton: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrPreviewBox: {
    height: 280,
    borderRadius: 12,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#000000',
  },
  qrPreviewFill: {
    width: '100%',
    height: '100%',
  },
});
