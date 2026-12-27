export interface PairedServerConfig {
  id: string;
  serverName: string;
  endpoint: string;
  certificateFingerprint: string;
  viaTailscale: boolean;
  username?: string;
  displayName?: string;
  userRole?: string;
}

export interface ServerAuthProfile {
  username: string;
  displayName?: string;
  role?: string;
}

export function extractAuthProfile(
  payload: unknown,
  fallbackUsername?: string
): ServerAuthProfile | null {
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const nested =
      obj.user && typeof obj.user === 'object'
        ? (obj.user as Record<string, unknown>)
        : obj;
    const rawUser =
      typeof nested.username === 'string'
        ? nested.username
        : typeof obj.user === 'string'
          ? obj.user
          : typeof nested.name === 'string'
            ? nested.name
            : fallbackUsername ?? '';
    const cleanUsername = rawUser.trim();
    if (!cleanUsername) return null;
    const rawDisplay =
      typeof nested.display_name === 'string'
        ? nested.display_name.trim()
        : typeof nested.name === 'string'
          ? nested.name.trim()
          : '';
    const rawRole =
      typeof nested.role === 'string'
        ? nested.role.trim()
        : typeof obj.role === 'string'
          ? obj.role.trim()
          : '';
    return {
      username: cleanUsername,
      displayName: rawDisplay || undefined,
      role: rawRole || undefined,
    };
  }
  const cleanFallback = fallbackUsername?.trim();
  return cleanFallback ? { username: cleanFallback } : null;
}

export function isTailscaleEndpoint(endpoint: string): boolean {
  const lower = endpoint.toLowerCase();
  return (
    lower.includes('.ts.net') ||
    /^https?:\/\/100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(lower)
  );
}

export interface ParsedPairingPayload {
  config: PairedServerConfig;
  token: string;
  /** One-time PocketNode pairing code (Agent QRs) to exchange for a token. */
  pairingCode?: string;
}

/**
 * Parses QR pairing payloads in any of the formats PocketNode produces:
 * - Agent JSON: `{ "server_url": "...", "pairing_code": "...", "username": "..." }`
 * - Deep link: `pocketnode://pair?url=...&code=...` (or legacy `pocketgallery://pair?endpoint=...&token=...`)
 * - JSON form: `{ "endpoint": "https://...", "token": "...", "fingerprint": "...", "name": "..." }`
 * - Plain server URL, optionally with `?pair=CODE` or `#CODE`
 */
export function parsePairingPayload(raw: string): ParsedPairingPayload | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const buildResult = (
    endpointRaw: string,
    token: string,
    pairingCode: string,
    serverName: string,
    fp: string,
    username: string
  ): ParsedPairingPayload | null => {
    const endpoint =
      normalizeServerEndpoint(endpointRaw) ??
      endpointRaw.trim().replace(/\/+$/, '');
    if (!endpoint.startsWith('http://') && !endpoint.startsWith('https://')) {
      return null;
    }
    const cleanUsername = username.trim();
    return {
      config: {
        id: 'primary',
        serverName: serverName.trim() || 'PocketNode',
        endpoint,
        certificateFingerprint: fp,
        viaTailscale: isTailscaleEndpoint(endpoint),
        ...(cleanUsername ? { username: cleanUsername } : {}),
      },
      token,
      pairingCode: pairingCode.trim() || undefined,
    };
  };

  try {
    if (trimmed.startsWith('{')) {
      const json = JSON.parse(trimmed) as Record<string, unknown>;
      return buildResult(
        String(
          json.endpoint ??
            json.url ??
            json.server_url ??
            json.serverUrl ??
            ''
        ),
        String(json.token ?? json.access_token ?? json.session_token ?? ''),
        String(json.pairing_code ?? json.pairingCode ?? json.code ?? ''),
        String(json.serverName ?? json.name ?? 'PocketNode'),
        String(json.certificateFingerprint ?? json.fingerprint ?? json.fp ?? ''),
        String(json.username ?? json.target_username ?? '')
      );
    }

    if (trimmed.startsWith('pocketgallery://') || trimmed.startsWith('pocketnode://')) {
      const queryIdx = trimmed.indexOf('?');
      const params = new URLSearchParams(
        queryIdx === -1 ? '' : trimmed.slice(queryIdx + 1)
      );
      return buildResult(
        params.get('endpoint') ??
          params.get('url') ??
          params.get('server_url') ??
          params.get('serverUrl') ??
          '',
        params.get('token') ?? params.get('access_token') ?? '',
        params.get('code') ??
          params.get('pairing_code') ??
          params.get('pair') ??
          '',
        params.get('name') ?? 'PocketNode',
        params.get('fp') ?? params.get('fingerprint') ?? '',
        params.get('username') ?? params.get('target_username') ?? ''
      );
    }

    if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
      const urlToken = trimmed.split(/\s+/)[0] ?? '';
      const codeMatch = urlToken.match(/[?&](?:pair|code)=([^&\s#]+)/);
      const fragment = urlToken.includes('#')
        ? urlToken.slice(urlToken.indexOf('#') + 1)
        : '';
      const pairingCode =
        codeMatch?.[1] ?? (fragment && !fragment.includes('/') ? fragment : '');
      return buildResult(urlToken, '', decodeURIComponent(pairingCode), 'PocketNode', '', '');
    }
  } catch {
    return null;
  }
  return null;
}

export function buildThumbnailUrl(endpoint: string, mediaId: string): string {
  return `${endpoint.replace(/\/+$/, '')}/api/v1/media/${encodeURIComponent(mediaId)}/thumbnail`;
}

export function buildStreamUrl(endpoint: string, mediaId: string): string {
  return `${endpoint.replace(/\/+$/, '')}/api/v1/media/${encodeURIComponent(mediaId)}/stream`;
}

/**
 * Normalizes a pasted server URL (e.g. `http://192.168.1.50:8080/login` -> `http://192.168.1.50:8080`).
 */
export function normalizeServerEndpoint(raw: string): string | null {
  let trimmed = raw.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    trimmed = `http://${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'heic',
  'heif',
  'bmp',
  'avif',
  'dng',
]);

const VIDEO_EXTENSIONS = new Set([
  'mp4',
  'mov',
  'mkv',
  'webm',
  'm4v',
  '3gp',
  'avi',
  'ts',
]);

export function classifyDriveFileMediaType(
  filename: string,
  mimeType: string | null | undefined
): 'photo' | 'video' | null {
  const mime = (mimeType ?? '').toLowerCase().trim();
  if (mime.startsWith('image/')) return 'photo';
  if (mime.startsWith('video/')) return 'video';

  const dot = filename.lastIndexOf('.');
  if (dot > 0 && dot < filename.length - 1) {
    const ext = filename.slice(dot + 1).toLowerCase();
    if (IMAGE_EXTENSIONS.has(ext)) return 'photo';
    if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  }
  return null;
}

export interface RawV1DriveFile {
  id?: string;
  folder_id?: string | null;
  name?: string;
  mime_type?: string | null;
  size_bytes?: number;
  checksum_sha256?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
  is_favorite?: boolean | null;
  isFavorite?: boolean | null;
  favorite?: boolean | null;
  is_starred?: boolean | null;
}

export function mapV1DriveFilesToRemoteItems(
  baseEndpoint: string,
  files: RawV1DriveFile[],
  urlMode: 'files-preview' | 'folders-download' = 'files-preview'
): Array<{
  id: string;
  filename: string;
  mediaType: 'photo' | 'video';
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  durationMs: number;
  dateModified: number;
  albumId: string | null;
  sha256: string | null;
  thumbUrl: string;
  streamUrl: string;
  downloadUrl: string;
  isFavorite: boolean;
}> {
  const base = baseEndpoint.replace(/\/+$/, '');
  const out: Array<{
    id: string;
    filename: string;
    mediaType: 'photo' | 'video';
    mimeType: string;
    sizeBytes: number;
    width: number;
    height: number;
    durationMs: number;
    dateModified: number;
    albumId: string | null;
    sha256: string | null;
    thumbUrl: string;
    streamUrl: string;
    downloadUrl: string;
    isFavorite: boolean;
  }> = [];

  for (const f of files) {
    const id = typeof f.id === 'string' ? f.id : String(f.id ?? '');
    const name = typeof f.name === 'string' ? f.name : '';
    if (!id || !name) continue;
    const mediaType = classifyDriveFileMediaType(name, f.mime_type);
    if (!mediaType) continue;

    const parsedDate = Date.parse(f.updated_at ?? f.created_at ?? '');
    const dateModified = Number.isFinite(parsedDate)
      ? Math.floor(parsedDate / 1000)
      : 0;
    const encodedId = encodeURIComponent(id);
    const thumbUrl =
      urlMode === 'folders-download'
        ? `${base}/api/v1/files/${encodedId}/download?inline=true`
        : `${base}/api/v1/files/${encodedId}/preview`;
    const streamUrl =
      urlMode === 'folders-download'
        ? `${base}/api/v1/files/${encodedId}/download?inline=true`
        : `${base}/api/v1/files/${encodedId}/download`;
    const downloadUrl =
      urlMode === 'folders-download'
        ? `${base}/api/v1/files/${encodedId}/download?inline=false`
        : `${base}/api/v1/files/${encodedId}/download`;

    out.push({
      id,
      filename: name,
      mediaType,
      mimeType:
        typeof f.mime_type === 'string' && f.mime_type.trim()
          ? f.mime_type
          : mediaType === 'video'
            ? 'video/mp4'
            : 'image/jpeg',
      sizeBytes: Number(f.size_bytes ?? 0),
      width: 0,
      height: 0,
      durationMs: 0,
      dateModified,
      albumId: f.folder_id ?? null,
      sha256: f.checksum_sha256 ?? null,
      thumbUrl,
      streamUrl,
      downloadUrl,
      isFavorite: Boolean(f.is_favorite ?? f.isFavorite ?? f.favorite ?? f.is_starred ?? false),
    });
  }
  return out;
}
