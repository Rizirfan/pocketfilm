package com.pocketgallery.nativebridge

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.core.content.ContextCompat
import expo.modules.interfaces.permissions.Permissions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Primary Kotlin Expo Module exposing Android MediaStore, StatFs, ContentResolver share/delete,
 * thumbnail caching, and Android Keystore secure storage to PocketGallery's TypeScript layer.
 */
class PocketGalleryModule : Module() {

  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val scanner by lazy { MediaStoreScanner(context) }
  private val storageInspector by lazy { StorageInspector(context) }
  private val thumbnailProvider by lazy { ThumbnailProvider(context) }
  private val secureVault by lazy { SecureVault(context) }

  private var pendingDeletePromise: Promise? = null
  private var pendingTrashPromise: Promise? = null
  private var pendingTrashItems: List<Map<String, Any?>> = emptyList()
  private var pendingTrashActionIsTrash: Boolean = true
  private var pendingPickMediaPromise: Promise? = null
  private var networkCallback: ConnectivityManager.NetworkCallback? = null

  override fun definition() = ModuleDefinition {
    Name("PocketGalleryNative")

    Events("onMediaStoreChanged", "onNetworkChanged")

    OnStartObserving {
      scanner.startObserving {
        sendEvent("onMediaStoreChanged", mapOf("timestamp" to System.currentTimeMillis()))
      }
      registerNetworkObserver()
    }

    OnStopObserving {
      scanner.stopObserving()
      unregisterNetworkObserver()
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode == DELETE_REQUEST_CODE) {
        val promise = pendingDeletePromise
        pendingDeletePromise = null
        promise?.resolve(payload.resultCode == Activity.RESULT_OK)
      } else if (payload.requestCode == TRASH_REQUEST_CODE) {
        val promise = pendingTrashPromise
        val items = pendingTrashItems
        val isTrash = pendingTrashActionIsTrash
        pendingTrashPromise = null
        pendingTrashItems = emptyList()
        if (payload.resultCode == Activity.RESULT_OK) {
          if (RustBridge.ensureInitialized(context)) {
            if (isTrash) {
              RustBridge.moveToTrashItems(items)
            } else {
              val ids = items.mapNotNull { it["id"]?.toString() }
              RustBridge.removeFromTrashIds(ids)
            }
          }
          promise?.resolve(true)
        } else {
          promise?.resolve(false)
        }
      } else if (payload.requestCode == PICK_MEDIA_REQUEST_CODE) {
        val promise = pendingPickMediaPromise
        pendingPickMediaPromise = null
        if (payload.resultCode != Activity.RESULT_OK || payload.data == null) {
          promise?.resolve(emptyList<Map<String, Any>>())
          return@OnActivityResult
        }
        val picked = mutableListOf<Map<String, Any>>()
        val intentData = payload.data!!
        val clip = intentData.clipData
        if (clip != null && clip.itemCount > 0) {
          for (i in 0 until clip.itemCount) {
            val itemUri = clip.getItemAt(i).uri
            if (itemUri != null) {
              picked.add(describePickedUri(itemUri))
            }
          }
        } else {
          val singleUri = intentData.data
          if (singleUri != null) {
            picked.add(describePickedUri(singleUri))
          }
        }
        promise?.resolve(picked)
      }
    }

    AsyncFunction("getMediaPermissionStatusAsync") {
      resolvePermissionStatus()
    }

    AsyncFunction("requestMediaPermissionsAsync") { promise: Promise ->
      val permissionsManager = appContext.permissions
      if (permissionsManager == null) {
        promise.reject("E_NO_PERMISSIONS", "Expo permissions manager unavailable", null)
        return@AsyncFunction
      }

      val requiredPerms = requiredMediaPermissions()
      permissionsManager.askForPermissions({ _ ->
        promise.resolve(resolvePermissionStatus())
      }, *requiredPerms)
    }

    AsyncFunction("isRustCoreLoadedAsync") {
      RustBridge.ensureInitialized(context)
    }

    AsyncFunction("queryMediaPageAsync") { limit: Int, offset: Int, albumId: String?, modifiedAfterSec: Long? ->
      val page = scanner.queryMediaPage(limit, offset, albumId, modifiedAfterSec)
      if (RustBridge.ensureInitialized(context)) {
        @Suppress("UNCHECKED_CAST")
        val items = page["items"] as? List<Map<String, Any?>>
        if (!items.isNullOrEmpty()) {
          RustBridge.upsertMedia(items)
        }
      }
      page
    }

    AsyncFunction("queryAlbumsAsync") {
      val deviceAlbums = scanner.queryAlbums()
      if (RustBridge.ensureInitialized(context)) {
        RustBridge.syncDeviceAlbums(deviceAlbums)
      }
      deviceAlbums
    }

    AsyncFunction("reconcileMediaIndexAsync") {
      if (!RustBridge.ensureInitialized(context)) return@AsyncFunction 0
      val activeIds = mutableListOf<String>()
      var offset = 0
      val pageSize = 500
      while (true) {
        val page = scanner.queryMediaPage(pageSize, offset, null, null)
        @Suppress("UNCHECKED_CAST")
        val items = page["items"] as? List<Map<String, Any?>> ?: break
        if (items.isEmpty()) break
        RustBridge.upsertMedia(items)
        for (item in items) {
          item["id"]?.toString()?.let { activeIds.add(it) }
        }
        if (page["hasMore"] != true) break
        offset += items.size
      }
      RustBridge.reconcileIds(activeIds)
    }

    AsyncFunction("queryIndexedMediaJsonAsync") { queryJson: String ->
      RustBridge.ensureInitialized(context)
      RustBridge.queryIndexedMediaJson(queryJson)
    }

    AsyncFunction("toggleFavoriteRustAsync") { mediaId: String ->
      RustBridge.ensureInitialized(context)
      RustBridge.toggleFavoriteSync(mediaId)
    }

    AsyncFunction("getIndexedStorageJsonAsync") { largestLimit: Int? ->
      RustBridge.ensureInitialized(context)
      RustBridge.getIndexedStorageJson(largestLimit ?: 20)
    }

    AsyncFunction("createCustomAlbumRustAsync") { albumId: String, name: String ->
      RustBridge.ensureInitialized(context)
      RustBridge.createCustomAlbumJson(albumId, name)
    }

    AsyncFunction("addToCustomAlbumRustAsync") { albumId: String, mediaIds: List<String> ->
      RustBridge.ensureInitialized(context)
      RustBridge.addToCustomAlbumJson(albumId, mediaIds)
    }

    AsyncFunction("queryCustomAlbumMediaRustAsync") { albumId: String ->
      RustBridge.ensureInitialized(context)
      RustBridge.queryCustomAlbumMediaJson(albumId)
    }

    AsyncFunction("remoteFetchMediaPageAsync") { endpoint: String, token: String?, fingerprint: String?, limit: Int, offset: Int ->
      RustBridge.remoteMediaPageJson(endpoint, token ?: "", fingerprint ?: "", limit, offset)
    }

    AsyncFunction("remoteFetchAlbumsAsync") { endpoint: String, token: String?, fingerprint: String? ->
      RustBridge.remoteAlbumsJson(endpoint, token ?: "", fingerprint ?: "")
    }

    AsyncFunction("remoteFetchStorageAsync") { endpoint: String, token: String?, fingerprint: String? ->
      RustBridge.remoteStorageJson(endpoint, token ?: "", fingerprint ?: "")
    }

    AsyncFunction("remoteDownloadMediaAsync") { endpoint: String, token: String?, fingerprint: String?, mediaId: String, filename: String, expectedSha256: String? ->
      val downloadsDir = java.io.File(context.getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS) ?: context.filesDir, "PocketGallery")
      val safeName = filename.replace(Regex("[^a-zA-Z0-9._-]"), "_")
      val destFile = java.io.File(downloadsDir, safeName)
      RustBridge.remoteDownloadJson(
        endpoint,
        token ?: "",
        fingerprint ?: "",
        mediaId,
        destFile.absolutePath,
        expectedSha256 ?: ""
      )
    }

    AsyncFunction("downloadDirectUrlAsync") { url: String, token: String?, filename: String ->
      val downloadsDir = java.io.File(context.getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS) ?: context.filesDir, "PocketGallery")
      downloadsDir.mkdirs()
      val safeName = filename.replace(Regex("[^a-zA-Z0-9._-]"), "_")
      val destFile = java.io.File(downloadsDir, safeName)
      val conn = (java.net.URL(url).openConnection() as java.net.HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = 15_000
        readTimeout = 120_000
        if (!token.isNullOrBlank()) {
          setRequestProperty("Authorization", "Bearer ${token.trim()}")
        }
      }
      try {
        val status = conn.responseCode
        if (status !in 200..299) {
          return@AsyncFunction """{"ok":false,"error":"HTTP $status"}"""
        }
        val digest = java.security.MessageDigest.getInstance("SHA-256")
        var totalBytes = 0L
        conn.inputStream.use { input ->
          java.io.FileOutputStream(destFile).use { output ->
            val buf = ByteArray(64 * 1024)
            while (true) {
              val read = input.read(buf)
              if (read <= 0) break
              output.write(buf, 0, read)
              digest.update(buf, 0, read)
              totalBytes += read
            }
          }
        }
        val shaHex = digest.digest().joinToString("") { "%02x".format(it) }
        """{"ok":true,"data":{"outputPath":${org.json.JSONObject.quote(destFile.absolutePath)},"bytesWritten":$totalBytes,"sha256Hex":"$shaHex","resumed":false}}"""
      } catch (e: Exception) {
        """{"ok":false,"error":${org.json.JSONObject.quote(e.message ?: "Download failed")}}"""
      } finally {
        conn.disconnect()
      }
    }

    AsyncFunction("uploadMediaToServerAsync") { uploadUrl: String, token: String?, contentUri: String, mimeType: String? ->
      val uri = Uri.parse(contentUri)
      var fixedLength = -1L
      try {
        context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { afd ->
          if (afd.length >= 0) fixedLength = afd.length
        }
      } catch (_: Exception) {}
      if (fixedLength < 0L) {
        try {
          context.contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (c.moveToFirst()) {
              val idx = c.getColumnIndex(android.provider.OpenableColumns.SIZE)
              if (idx >= 0 && !c.isNull(idx)) fixedLength = c.getLong(idx)
            }
          }
        } catch (_: Exception) {}
      }

      val conn = (java.net.URL(uploadUrl).openConnection() as java.net.HttpURLConnection).apply {
        requestMethod = "POST"
        doOutput = true
        connectTimeout = 15_000
        readTimeout = 120_000
        if (fixedLength >= 0L) {
          setFixedLengthStreamingMode(fixedLength)
        } else {
          setChunkedStreamingMode(64 * 1024)
        }
        setRequestProperty("Content-Type", mimeType ?: "application/octet-stream")
        if (!token.isNullOrBlank()) {
          setRequestProperty("Authorization", "Bearer ${token.trim()}")
        }
      }
      try {
        context.contentResolver.openInputStream(uri)?.use { input ->
          conn.outputStream.use { output ->
            val buf = ByteArray(64 * 1024)
            while (true) {
              val read = input.read(buf)
              if (read <= 0) break
              output.write(buf, 0, read)
            }
            output.flush()
          }
        } ?: return@AsyncFunction """{"ok":false,"error":"Unable to open local media stream"}"""

        val status = conn.responseCode
        val stream = if (status in 200..299) conn.inputStream else conn.errorStream
        val body = stream?.bufferedReader()?.use { it.readText() } ?: ""
        if (status in 200..299) {
          """{"ok":true,"status":$status,"body":${org.json.JSONObject.quote(body)}}"""
        } else {
          """{"ok":false,"status":$status,"error":${org.json.JSONObject.quote(body.ifBlank { "HTTP $status" })}}"""
        }
      } catch (e: Exception) {
        """{"ok":false,"error":${org.json.JSONObject.quote(e.message ?: "Upload failed")}}"""
      } finally {
        conn.disconnect()
      }
    }

    AsyncFunction("uploadMediaChunkedV1Async") { baseUrl: String, token: String?, contentUri: String, fileName: String, mimeType: String? ->
      val cleanBase = baseUrl.trimEnd('/')
      val uri = Uri.parse(contentUri)
      var totalSize = -1L
      try {
        context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { afd ->
          if (afd.length >= 0) totalSize = afd.length
        }
      } catch (_: Exception) {}
      if (totalSize < 0L) {
        try {
          context.contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (c.moveToFirst()) {
              val idx = c.getColumnIndex(android.provider.OpenableColumns.SIZE)
              if (idx >= 0 && !c.isNull(idx)) totalSize = c.getLong(idx)
            }
          }
        } catch (_: Exception) {}
      }
      if (totalSize < 0L) {
        context.contentResolver.openInputStream(uri)?.use { input ->
          var counted = 0L
          val skipBuf = ByteArray(64 * 1024)
          while (true) {
            val n = input.read(skipBuf)
            if (n <= 0) break
            counted += n
          }
          totalSize = counted
        } ?: return@AsyncFunction """{"ok":false,"error":"Unable to open local media stream"}"""
      }

      val defaultChunkSize = 1024 * 1024
      val authHeader = if (!token.isNullOrBlank()) "Bearer ${token.trim()}" else null
      val resolvedMime = mimeType ?: "application/octet-stream"

      // Try /api/v1/transfers/upload/init first; fall back to /api/v1/uploads if not supported.
      var useTransfersApi = true
      var sessionId = ""
      var chunkSize = defaultChunkSize

      val transferInitJson = org.json.JSONObject().apply {
        put("filename", fileName)
        put("total_bytes", totalSize)
        put("mime_type", resolvedMime)
        put("chunk_size", defaultChunkSize)
      }.toString()

      val transferInitConn = (java.net.URL("$cleanBase/api/v1/transfers/upload/init").openConnection() as java.net.HttpURLConnection).apply {
        requestMethod = "POST"
        doOutput = true
        connectTimeout = 15_000
        readTimeout = 30_000
        val bytes = transferInitJson.toByteArray(Charsets.UTF_8)
        setFixedLengthStreamingMode(bytes.size)
        setRequestProperty("Content-Type", "application/json")
        if (authHeader != null) setRequestProperty("Authorization", authHeader)
        outputStream.use { it.write(bytes) }
      }
      try {
        val status = transferInitConn.responseCode
        val stream = if (status in 200..299) transferInitConn.inputStream else transferInitConn.errorStream
        val body = stream?.bufferedReader()?.use { it.readText() } ?: ""
        if (status in 200..299) {
          val parsed = org.json.JSONObject(body)
          sessionId = parsed.getString("id")
          chunkSize = parsed.optInt("chunk_size", defaultChunkSize).coerceAtLeast(64 * 1024)
        } else if (status == 404 || status == 405) {
          useTransfersApi = false
        } else {
          return@AsyncFunction """{"ok":false,"status":$status,"error":${org.json.JSONObject.quote(body.ifBlank { "HTTP $status" })}}"""
        }
      } catch (e: Exception) {
        return@AsyncFunction """{"ok":false,"error":${org.json.JSONObject.quote(e.message ?: "Upload init failed")}}"""
      } finally {
        transferInitConn.disconnect()
      }

      if (!useTransfersApi) {
        val initJson = org.json.JSONObject().apply {
          put("file_name", fileName)
          put("total_size", totalSize)
          put("chunk_size", defaultChunkSize)
          put("mime_type", resolvedMime)
        }.toString()

        val initConn = (java.net.URL("$cleanBase/api/v1/uploads").openConnection() as java.net.HttpURLConnection).apply {
          requestMethod = "POST"
          doOutput = true
          connectTimeout = 15_000
          readTimeout = 30_000
          val bytes = initJson.toByteArray(Charsets.UTF_8)
          setFixedLengthStreamingMode(bytes.size)
          setRequestProperty("Content-Type", "application/json")
          if (authHeader != null) setRequestProperty("Authorization", authHeader)
          outputStream.use { it.write(bytes) }
        }
        try {
          val status = initConn.responseCode
          val stream = if (status in 200..299) initConn.inputStream else initConn.errorStream
          val body = stream?.bufferedReader()?.use { it.readText() } ?: ""
          if (status !in 200..299) {
            return@AsyncFunction """{"ok":false,"status":$status,"error":${org.json.JSONObject.quote(body.ifBlank { "HTTP $status" })}}"""
          }
          val parsed = org.json.JSONObject(body)
          sessionId = parsed.getString("id")
          chunkSize = parsed.optInt("chunk_size", defaultChunkSize).coerceAtLeast(64 * 1024)
        } catch (e: Exception) {
          return@AsyncFunction """{"ok":false,"error":${org.json.JSONObject.quote(e.message ?: "Upload init failed")}}"""
        } finally {
          initConn.disconnect()
        }
      }

      val digest = java.security.MessageDigest.getInstance("SHA-256")
      val chunkBuf = ByteArray(chunkSize)
      try {
        context.contentResolver.openInputStream(uri)?.use { input ->
          var chunkIdx = 0
          var byteOffset = 0L
          while (true) {
            var offset = 0
            while (offset < chunkSize) {
              val read = input.read(chunkBuf, offset, chunkSize - offset)
              if (read <= 0) break
              offset += read
            }
            if (offset == 0 && (chunkIdx > 0 || totalSize > 0L)) break
            if (offset > 0) {
              digest.update(chunkBuf, 0, offset)
            }
            val chunkUrl = if (useTransfersApi) {
              "$cleanBase/api/v1/transfers/$sessionId/chunk?offset=$byteOffset"
            } else {
              "$cleanBase/api/v1/uploads/$sessionId/chunks/$chunkIdx"
            }
            val chunkConn = (java.net.URL(chunkUrl).openConnection() as java.net.HttpURLConnection).apply {
              requestMethod = "PUT"
              doOutput = true
              connectTimeout = 15_000
              readTimeout = 60_000
              setFixedLengthStreamingMode(offset)
              setRequestProperty("Content-Type", "application/octet-stream")
              if (authHeader != null) setRequestProperty("Authorization", authHeader)
              outputStream.use { out ->
                if (offset > 0) out.write(chunkBuf, 0, offset)
              }
            }
            try {
              val cStatus = chunkConn.responseCode
              if (cStatus !in 200..299) {
                val errBody = chunkConn.errorStream?.bufferedReader()?.use { it.readText() } ?: ""
                return@AsyncFunction """{"ok":false,"status":$cStatus,"error":${org.json.JSONObject.quote(errBody.ifBlank { "Chunk HTTP $cStatus" })}}"""
              }
            } finally {
              chunkConn.disconnect()
            }
            chunkIdx += 1
            byteOffset += offset
            if (totalSize == 0L) break
          }
        } ?: return@AsyncFunction """{"ok":false,"error":"Unable to reopen local media stream"}"""
      } catch (e: Exception) {
        return@AsyncFunction """{"ok":false,"error":${org.json.JSONObject.quote(e.message ?: "Chunk upload failed")}}"""
      }

      val shaHex = digest.digest().joinToString("") { "%02x".format(it) }
      val completeUrl = if (useTransfersApi) {
        "$cleanBase/api/v1/transfers/$sessionId/complete"
      } else {
        "$cleanBase/api/v1/uploads/$sessionId/complete"
      }
      val completeJson = org.json.JSONObject().apply {
        put("checksum_sha256", shaHex)
      }.toString()
      val completeConn = (java.net.URL(completeUrl).openConnection() as java.net.HttpURLConnection).apply {
        requestMethod = "POST"
        doOutput = !useTransfersApi
        connectTimeout = 15_000
        readTimeout = 60_000
        if (authHeader != null) setRequestProperty("Authorization", authHeader)
        if (!useTransfersApi) {
          val bytes = completeJson.toByteArray(Charsets.UTF_8)
          setFixedLengthStreamingMode(bytes.size)
          setRequestProperty("Content-Type", "application/json")
          outputStream.use { it.write(bytes) }
        } else {
          setFixedLengthStreamingMode(0)
        }
      }
      try {
        val status = completeConn.responseCode
        val stream = if (status in 200..299) completeConn.inputStream else completeConn.errorStream
        val body = stream?.bufferedReader()?.use { it.readText() } ?: ""
        if (status in 200..299) {
          """{"ok":true,"status":$status,"body":${org.json.JSONObject.quote(body)}}"""
        } else {
          """{"ok":false,"status":$status,"error":${org.json.JSONObject.quote(body.ifBlank { "HTTP $status" })}}"""
        }
      } catch (e: Exception) {
        """{"ok":false,"error":${org.json.JSONObject.quote(e.message ?: "Upload finalize failed")}}"""
      } finally {
        completeConn.disconnect()
      }
    }

    AsyncFunction("queryMediaStorageSummaryAsync") { largestLimit: Int? ->
      scanner.queryMediaStorageSummary(largestLimit ?: 20)
    }

    AsyncFunction("getStorageVolumeStatsAsync") {
      storageInspector.getVolumeStats()
    }

    AsyncFunction("getThumbnailUriAsync") { contentUri: String, mediaType: String, sizePx: Int? ->
      thumbnailProvider.getOrCreateThumbnailUri(contentUri, mediaType, sizePx ?: 360)
    }

    AsyncFunction("getThumbnailCacheStatsAsync") {
      thumbnailProvider.getCacheStats()
    }

    AsyncFunction("clearThumbnailCacheAsync") {
      thumbnailProvider.clearCache()
    }

    AsyncFunction("readMediaMetadataAsync") { contentUri: String ->
      scanner.readMediaMetadata(contentUri)
    }

    AsyncFunction("shareMediaAsync") { contentUris: List<String>, mimeType: String? ->
      val activity = appContext.throwingActivity
      val uris = ArrayList(contentUris.map { Uri.parse(it) })
      if (uris.isEmpty()) return@AsyncFunction false

      val intent = if (uris.size == 1) {
        Intent(Intent.ACTION_SEND).apply {
          type = mimeType ?: "*/*"
          putExtra(Intent.EXTRA_STREAM, uris[0])
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
      } else {
        Intent(Intent.ACTION_SEND_MULTIPLE).apply {
          type = mimeType ?: "*/*"
          putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
      }
      val chooser = Intent.createChooser(intent, "Share media")
      activity.startActivity(chooser)
      true
    }

    AsyncFunction("pickDeviceMediaAsync") { promise: Promise ->
      val activity = appContext.throwingActivity
      if (pendingPickMediaPromise != null) {
        promise.reject("E_PICK_IN_PROGRESS", "Media picker is already open", null)
        return@AsyncFunction
      }
      val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = "*/*"
        putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/*", "video/*"))
        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      try {
        pendingPickMediaPromise = promise
        activity.startActivityForResult(intent, PICK_MEDIA_REQUEST_CODE)
      } catch (e: Exception) {
        pendingPickMediaPromise = null
        promise.reject("E_PICK_FAILED", e.message ?: "Unable to open device gallery picker", e)
      }
    }

    AsyncFunction("requestDeleteMediaAsync") { contentUris: List<String>, promise: Promise ->
      val activity = appContext.throwingActivity
      val uris = contentUris.map { Uri.parse(it) }
      if (uris.isEmpty()) {
        promise.resolve(false)
        return@AsyncFunction
      }

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        try {
          val pendingIntent = MediaStore.createDeleteRequest(context.contentResolver, uris)
          pendingDeletePromise = promise
          activity.startIntentSenderForResult(
            pendingIntent.intentSender,
            DELETE_REQUEST_CODE,
            null,
            0,
            0,
            0
          )
        } catch (e: Exception) {
          pendingDeletePromise = null
          promise.reject("E_DELETE_FAILED", e.message ?: "Delete request failed", e)
        }
      } else {
        var deletedCount = 0
        for (uri in uris) {
          try {
            deletedCount += context.contentResolver.delete(uri, null, null)
          } catch (_: Exception) {
            // Skip inaccessible items safely.
          }
        }
        promise.resolve(deletedCount > 0)
      }
    }

    AsyncFunction("requestTrashMediaAsync") { items: List<Map<String, Any?>>, trashed: Boolean, promise: Promise ->
      val activity = appContext.throwingActivity
      val uris = items.mapNotNull { it["contentUri"]?.toString() }.map { Uri.parse(it) }
      if (uris.isEmpty()) {
        promise.resolve(false)
        return@AsyncFunction
      }

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        try {
          val pendingIntent = MediaStore.createTrashRequest(context.contentResolver, uris, trashed)
          pendingTrashPromise = promise
          pendingTrashItems = items
          pendingTrashActionIsTrash = trashed
          activity.startIntentSenderForResult(
            pendingIntent.intentSender,
            TRASH_REQUEST_CODE,
            null,
            0,
            0,
            0
          )
        } catch (e: Exception) {
          pendingTrashPromise = null
          pendingTrashItems = emptyList()
          promise.reject("E_TRASH_FAILED", e.message ?: "Trash request failed", e)
        }
      } else {
        if (RustBridge.ensureInitialized(context)) {
          if (trashed) {
            RustBridge.moveToTrashItems(items)
          } else {
            RustBridge.removeFromTrashIds(items.mapNotNull { it["id"]?.toString() })
          }
        }
        promise.resolve(true)
      }
    }

    AsyncFunction("queryTrashItemsJsonAsync") {
      val nowSec = System.currentTimeMillis() / 1000L
      if (RustBridge.ensureInitialized(context)) {
        val expiredJson = RustBridge.purgeExpiredTrashJson(nowSec)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
          try {
            val env = org.json.JSONObject(expiredJson)
            val arr = env.optJSONArray("data")
            if (arr != null) {
              for (i in 0 until arr.length()) {
                val uriStr = arr.getJSONObject(i).optString("contentUri", "")
                if (uriStr.isNotBlank()) {
                  try {
                    context.contentResolver.delete(Uri.parse(uriStr), null, null)
                  } catch (_: Exception) {}
                }
              }
            }
          } catch (_: Exception) {}
        }
        return@AsyncFunction RustBridge.listTrashJson(nowSec)
      }
      """{"ok":true,"data":[]}"""
    }

    AsyncFunction("removeTrashRecordsAsync") { ids: List<String> ->
      if (RustBridge.ensureInitialized(context)) {
        RustBridge.removeFromTrashIds(ids)
      } else {
        0
      }
    }

    AsyncFunction("setSecureSecretAsync") { key: String, value: String ->
      secureVault.setSecret(key, value)
      true
    }

    AsyncFunction("getSecureSecretAsync") { key: String ->
      secureVault.getSecret(key)
    }

    AsyncFunction("getNetworkStatusAsync") {
      currentNetworkState()
    }

    AsyncFunction("requestCameraPermissionAsync") { promise: Promise ->
      val permissionsManager = appContext.permissions
      if (permissionsManager == null) {
        promise.resolve(false)
        return@AsyncFunction
      }
      if (isGranted(Manifest.permission.CAMERA)) {
        promise.resolve(true)
        return@AsyncFunction
      }
      permissionsManager.askForPermissions({ _ ->
        promise.resolve(isGranted(Manifest.permission.CAMERA))
      }, Manifest.permission.CAMERA)
    }

    AsyncFunction("saveServerConnectionRustAsync") { recordJson: String ->
      RustBridge.ensureInitialized(context)
      RustBridge.saveServerConnectionJson(recordJson)
    }

    AsyncFunction("removeSecureSecretAsync") { key: String ->
      secureVault.removeSecret(key)
      true
    }

    View(PocketGalleryZoomImageView::class) {
      Name("PocketGalleryZoomImageView")
      Events("onSingleTap", "onZoomChange")

      Prop("uri") { view: PocketGalleryZoomImageView, uri: String? ->
        view.setUri(uri)
      }

      Prop("highRes") { view: PocketGalleryZoomImageView, highRes: Boolean? ->
        view.setHighRes(highRes ?: false)
      }
    }

    View(PocketGalleryVideoView::class) {
      Name("PocketGalleryVideoView")
      Events("onStatus", "onTap")

      Prop("uri") { view: PocketGalleryVideoView, uri: String? ->
        view.setUri(uri)
      }

      Prop("paused") { view: PocketGalleryVideoView, paused: Boolean? ->
        view.setPaused(paused ?: false)
      }

      Prop("seekToMs") { view: PocketGalleryVideoView, seekToMs: Double? ->
        view.setSeekToMs(seekToMs)
      }

      Prop("headersJson") { view: PocketGalleryVideoView, headersJson: String? ->
        view.setHeadersJson(headersJson)
      }
    }

    View(PocketGalleryQrScannerView::class) {
      Name("PocketGalleryQrScannerView")
      Events("onQrScanned")

      Prop("active") { view: PocketGalleryQrScannerView, active: Boolean? ->
        view.setActive(active ?: true)
      }
    }
  }

  private fun requiredMediaPermissions(): Array<String> {
    return when {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE -> arrayOf(
        Manifest.permission.READ_MEDIA_IMAGES,
        Manifest.permission.READ_MEDIA_VIDEO,
        Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
      )
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU -> arrayOf(
        Manifest.permission.READ_MEDIA_IMAGES,
        Manifest.permission.READ_MEDIA_VIDEO
      )
      else -> arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
    }
  }

  private fun isGranted(permission: String): Boolean {
    return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
  }

  private fun resolvePermissionStatus(): String {
    return when {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE -> {
        val fullImages = isGranted(Manifest.permission.READ_MEDIA_IMAGES)
        val fullVideo = isGranted(Manifest.permission.READ_MEDIA_VIDEO)
        val selected = isGranted(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
        when {
          fullImages || fullVideo -> "granted"
          selected -> "limited"
          else -> "denied"
        }
      }
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU -> {
        if (isGranted(Manifest.permission.READ_MEDIA_IMAGES) || isGranted(Manifest.permission.READ_MEDIA_VIDEO)) {
          "granted"
        } else {
          "denied"
        }
      }
      else -> {
        if (isGranted(Manifest.permission.READ_EXTERNAL_STORAGE)) "granted" else "denied"
      }
    }
  }

  private fun registerNetworkObserver() {
    unregisterNetworkObserver()
    val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
    val cb = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        sendEvent("onNetworkChanged", currentNetworkState())
      }

      override fun onLost(network: Network) {
        sendEvent("onNetworkChanged", currentNetworkState())
      }

      override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
        sendEvent("onNetworkChanged", currentNetworkState())
      }
    }
    try {
      cm.registerDefaultNetworkCallback(cb)
      networkCallback = cb
    } catch (_: Exception) {
      networkCallback = null
    }
  }

  private fun unregisterNetworkObserver() {
    val cb = networkCallback ?: return
    val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    try {
      cm?.unregisterNetworkCallback(cb)
    } catch (_: Exception) {
      // Ignore if already unregistered.
    } finally {
      networkCallback = null
    }
  }

  private fun currentNetworkState(): Map<String, Any> {
    val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      ?: return mapOf("connected" to false, "transport" to "none")
    val active = cm.activeNetwork ?: return mapOf("connected" to false, "transport" to "none")
    val caps = cm.getNetworkCapabilities(active) ?: return mapOf("connected" to false, "transport" to "none")
    val connected = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    val transport = when {
      caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "vpn"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
      else -> "other"
    }
    return mapOf("connected" to connected, "transport" to transport)
  }

  private fun describePickedUri(uri: Uri): Map<String, Any> {
    var displayName = "media_${System.currentTimeMillis()}"
    var sizeBytes = 0L
    try {
      context.contentResolver.query(
        uri,
        arrayOf(
          android.provider.OpenableColumns.DISPLAY_NAME,
          android.provider.OpenableColumns.SIZE
        ),
        null,
        null,
        null
      )?.use { cursor ->
        if (cursor.moveToFirst()) {
          val nameIdx = cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME)
          if (nameIdx >= 0 && !cursor.isNull(nameIdx)) {
            val resolvedName = cursor.getString(nameIdx)
            if (!resolvedName.isNullOrBlank()) displayName = resolvedName
          }
          val sizeIdx = cursor.getColumnIndex(android.provider.OpenableColumns.SIZE)
          if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
            sizeBytes = cursor.getLong(sizeIdx)
          }
        }
      }
    } catch (_: Exception) {}

    val mime = context.contentResolver.getType(uri) ?: "application/octet-stream"
    val mediaType = if (mime.lowercase().startsWith("video/")) "video" else "photo"
    return mapOf(
      "contentUri" to uri.toString(),
      "filename" to displayName,
      "mimeType" to mime,
      "mediaType" to mediaType,
      "sizeBytes" to sizeBytes
    )
  }

  companion object {
    private const val DELETE_REQUEST_CODE = 4401
    private const val TRASH_REQUEST_CODE = 4402
    private const val PICK_MEDIA_REQUEST_CODE = 4403
  }
}
