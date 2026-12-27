import test from 'node:test';
import assert from 'node:assert/strict';
import { formatBytes, formatDuration, formatGroupHeader } from '../src/utils/format.ts';
import { darkTheme, lightTheme, MIN_TOUCH_TARGET } from '../src/theme/tokens.ts';
import {
  buildStreamUrl,
  buildThumbnailUrl,
  classifyDriveFileMediaType,
  extractAuthProfile,
  isTailscaleEndpoint,
  mapV1DriveFilesToRemoteItems,
  normalizeServerEndpoint,
  parsePairingPayload,
} from '../src/services/pocketnodeHelpers.ts';

test('formatBytes formats zero, bytes, MB, and GB accurately', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(-10), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024 * 1024 * 16.5), '16.5 MB');
  assert.equal(formatBytes(1024 * 1024 * 1024 * 2.5), '2.50 GB');
});

test('formatDuration formats seconds, minutes, and hours', () => {
  assert.equal(formatDuration(0), '0:00');
  assert.equal(formatDuration(14_000), '0:14');
  assert.equal(formatDuration(125_000), '2:05');
  assert.equal(formatDuration(3_723_000), '1:02:03');
});

test('formatGroupHeader formats year and month labels', () => {
  const ts = 1781524800; // 2026-06-15T12:00:00Z
  assert.equal(formatGroupHeader(ts, 'years'), '2026');
  assert.match(formatGroupHeader(ts, 'months'), /2026/);
});

test('parsePairingPayload parses QR URIs, JSON, and direct HTTPS URLs', () => {
  const uri = parsePairingPayload(
    'pocketgallery://pair?endpoint=https://100.101.102.103:8443/&token=tok_123&fp=aabbcc&name=HomeNode'
  );
  assert.ok(uri);
  assert.equal(uri.config.endpoint, 'https://100.101.102.103:8443');
  assert.equal(uri.config.serverName, 'HomeNode');
  assert.equal(uri.config.certificateFingerprint, 'aabbcc');
  assert.equal(uri.config.viaTailscale, true);
  assert.equal(uri.token, 'tok_123');

  const json = parsePairingPayload(
    '{"endpoint":"https://192.168.1.25:8443","token":"abc","fingerprint":"1122","name":"LAN"}'
  );
  assert.ok(json);
  assert.equal(json.config.viaTailscale, false);
  assert.equal(json.config.serverName, 'LAN');

  assert.equal(isTailscaleEndpoint('https://my-node.tail1234.ts.net'), true);
  assert.equal(isTailscaleEndpoint('https://192.168.1.50:8443'), false);

  assert.equal(parsePairingPayload('ftp://192.168.1.1'), null);
  assert.equal(parsePairingPayload('not-a-payload'), null);

  // PocketNode Agent JSON QR: server_url + pairing_code (exchange for a token).
  const agentJson = parsePairingPayload(
    '{"v":1,"server_url":"http://192.168.1.50:8443","pairing_code":"pair_abc123","expires_at":"2026-12-27T00:00:00Z","username":"irfan"}'
  );
  assert.ok(agentJson);
  assert.equal(agentJson.config.endpoint, 'http://192.168.1.50:8443');
  assert.equal(agentJson.pairingCode, 'pair_abc123');
  assert.equal(agentJson.config.username, 'irfan');
  assert.equal(agentJson.token, '');

  // PocketNode deep link QR.
  const deepLink = parsePairingPayload(
    'pocketnode://pair?url=' +
      encodeURIComponent('https://100.101.102.103:8443') +
      '&code=pair_xyz789&username=irfan'
  );
  assert.ok(deepLink);
  assert.equal(deepLink.config.endpoint, 'https://100.101.102.103:8443');
  assert.equal(deepLink.pairingCode, 'pair_xyz789');

  // Plain server URL with an embedded pairing code.
  const plainWithCode = parsePairingPayload('http://192.168.1.50:8443?pair=pair_plain1');
  assert.ok(plainWithCode);
  assert.equal(plainWithCode.config.endpoint, 'http://192.168.1.50:8443');
  assert.equal(plainWithCode.pairingCode, 'pair_plain1');
});

test('PocketNode URL builders construct v1 API routes safely', () => {
  assert.equal(
    buildThumbnailUrl('https://node.ts.net/', 'id/1'),
    'https://node.ts.net/api/v1/media/id%2F1/thumbnail'
  );
  assert.equal(
    buildStreamUrl('https://192.168.1.10:8443', 'vid_99'),
    'https://192.168.1.10:8443/api/v1/media/vid_99/stream'
  );
  assert.equal(
    normalizeServerEndpoint('http://192.168.1.50:8080/login'),
    'http://192.168.1.50:8080'
  );
  assert.equal(
    normalizeServerEndpoint('192.168.1.50:8080'),
    'http://192.168.1.50:8080'
  );

  assert.equal(classifyDriveFileMediaType('IMG_001.JPG', ''), 'photo');
  assert.equal(classifyDriveFileMediaType('CLIP.MOV', 'application/octet-stream'), 'video');
  assert.equal(classifyDriveFileMediaType('notes.pdf', 'application/pdf'), null);

  const mapped = mapV1DriveFilesToRemoteItems('http://192.168.0.2:8443/', [
    {
      id: 'file_1',
      name: 'vacation.jpg',
      mime_type: 'image/jpeg',
      size_bytes: 204800,
      checksum_sha256: 'deadbeef',
      updated_at: '2026-12-27T06:00:00Z',
      is_favorite: true,
    },
    {
      id: 'file_doc',
      name: 'readme.txt',
      mime_type: 'text/plain',
      size_bytes: 1024,
    },
  ]);
  assert.equal(mapped.length, 1);
  assert.equal(mapped[0].thumbUrl, 'http://192.168.0.2:8443/api/v1/files/file_1/preview');
  assert.equal(mapped[0].downloadUrl, 'http://192.168.0.2:8443/api/v1/files/file_1/download');
  assert.equal(mapped[0].mediaType, 'photo');
  assert.equal(mapped[0].isFavorite, true);

  const mappedFolders = mapV1DriveFilesToRemoteItems(
    'http://192.168.0.2:8443/',
    [{ id: 'file_2', name: 'clip.mp4', mime_type: 'video/mp4', size_bytes: 4096 }],
    'folders-download'
  );
  assert.equal(mappedFolders.length, 1);
  assert.equal(
    mappedFolders[0].thumbUrl,
    'http://192.168.0.2:8443/api/v1/files/file_2/download?inline=true'
  );
  assert.equal(
    mappedFolders[0].downloadUrl,
    'http://192.168.0.2:8443/api/v1/files/file_2/download?inline=false'
  );
  assert.equal(mappedFolders[0].isFavorite, false);

  const profileObj = extractAuthProfile({
    user: { username: 'irfan', display_name: 'Mohamed Irfan', role: 'admin' },
  });
  assert.deepEqual(profileObj, {
    username: 'irfan',
    displayName: 'Mohamed Irfan',
    role: 'admin',
  });

  const profileFlat = extractAuthProfile({ user: 'alice', role: 'user' });
  assert.deepEqual(profileFlat, {
    username: 'alice',
    displayName: undefined,
    role: 'user',
  });
});

test('theme design tokens match specification and accessibility target', () => {
  assert.equal(lightTheme.colors.background, '#F5F5F7');
  assert.equal(lightTheme.colors.surface, '#FFFFFF');
  assert.equal(lightTheme.colors.textPrimary, '#171717');
  assert.equal(lightTheme.colors.textSecondary, '#777777');

  assert.equal(darkTheme.colors.background, '#171719');
  assert.equal(darkTheme.colors.surface, '#252529');
  assert.equal(darkTheme.colors.textPrimary, '#FFFFFF');
  assert.equal(darkTheme.colors.textSecondary, '#AAAAAA');

  assert.ok(MIN_TOUCH_TARGET >= 48);
});
