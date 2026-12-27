package com.pocketgallery.nativebridge

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Safe JNI wrapper around `libpocketgallery_core.so`.
 * Gracefully degrades if the native Rust shared library is not bundled for the current ABI.
 */
object RustBridge {
  val isLoaded: Boolean = try {
    System.loadLibrary("pocketgallery_core")
    true
  } catch (_: UnsatisfiedLinkError) {
    false
  }

  private var initialized = false

  @Synchronized
  fun ensureInitialized(context: Context): Boolean {
    if (!isLoaded) return false
    if (initialized) return true
    val dbFile = File(context.filesDir, "pocketgallery.db")
    val res = parseEnvelope(initDatabase(dbFile.absolutePath))
    initialized = res.optBoolean("ok", false)
    return initialized
  }

  fun upsertMedia(items: List<Map<String, Any?>>): JSONObject? {
    if (!initialized) return null
    val arr = JSONArray()
    for (item in items) {
      val obj = JSONObject()
      obj.put("id", item["id"]?.toString() ?: "")
      obj.put("contentUri", item["contentUri"]?.toString() ?: "")
      obj.put("filename", item["filename"]?.toString() ?: "")
      obj.put("mediaType", item["mediaType"]?.toString() ?: "photo")
      obj.put("mimeType", item["mimeType"]?.toString() ?: "")
      obj.put("sizeBytes", (item["sizeBytes"] as? Number)?.toLong() ?: 0L)
      obj.put("width", (item["width"] as? Number)?.toLong() ?: 0L)
      obj.put("height", (item["height"] as? Number)?.toLong() ?: 0L)
      obj.put("duration", (item["durationMs"] as? Number)?.toLong() ?: 0L)
      obj.put("dateAdded", (item["dateAdded"] as? Number)?.toLong() ?: 0L)
      obj.put("dateModified", (item["dateModified"] as? Number)?.toLong() ?: 0L)
      obj.put("albumId", item["albumId"]?.toString() ?: "device")
      obj.put("albumName", item["albumName"]?.toString() ?: "Other")
      arr.put(obj)
    }
    return parseEnvelope(upsertMediaBatch(arr.toString()))
  }

  fun reconcileIds(activeIds: List<String>): Int {
    if (!initialized) return 0
    val arr = JSONArray(activeIds)
    val res = parseEnvelope(reconcileMissingMedia(arr.toString()))
    return res.optInt("data", 0)
  }

  fun removeIds(ids: List<String>): Int {
    if (!initialized) return 0
    val res = parseEnvelope(deleteMediaByIds(JSONArray(ids).toString()))
    return res.optInt("data", 0)
  }

  fun syncDeviceAlbums(albums: List<Map<String, Any?>>): JSONArray? {
    if (!initialized) return null
    val arr = JSONArray()
    for (a in albums) {
      val obj = JSONObject()
      obj.put("id", a["id"]?.toString() ?: "")
      obj.put("name", a["name"]?.toString() ?: "")
      obj.put("folderUri", a["folderUri"]?.toString() ?: "")
      obj.put("mediaCount", (a["mediaCount"] as? Number)?.toLong() ?: 0L)
      obj.put("kind", a["kind"]?.toString() ?: "folder")
      obj.put("coverUri", a["coverUri"]?.toString())
      obj.put("dateModified", (a["dateModified"] as? Number)?.toLong() ?: 0L)
      obj.put("isCustom", false)
      arr.put(obj)
    }
    val res = parseEnvelope(syncAlbums(arr.toString()))
    return if (res.optBoolean("ok")) res.optJSONArray("data") else null
  }

  fun queryIndexedMediaJson(queryJson: String): String {
    if (!initialized) return """{"ok":false,"error":"Rust core not initialized"}"""
    return queryMedia(queryJson)
  }

  fun toggleFavoriteSync(mediaId: String): Boolean? {
    if (!initialized) return null
    val res = parseEnvelope(toggleFavorite(mediaId))
    return if (res.optBoolean("ok")) res.optBoolean("data", false) else null
  }

  fun getIndexedStorageJson(largestLimit: Int): String {
    if (!initialized) return """{"ok":false,"error":"Rust core not initialized"}"""
    return getStorageBreakdown(largestLimit)
  }

  fun createCustomAlbumJson(albumId: String, name: String): String {
    if (!initialized) return """{"ok":false,"error":"Rust core not initialized"}"""
    return createCustomAlbum(albumId, name)
  }

  fun addToCustomAlbumJson(albumId: String, mediaIds: List<String>): String {
    if (!initialized) return """{"ok":false,"error":"Rust core not initialized"}"""
    return addMediaToCustomAlbum(albumId, JSONArray(mediaIds).toString())
  }

  fun queryCustomAlbumMediaJson(albumId: String): String {
    if (!initialized) return """{"ok":false,"error":"Rust core not initialized"}"""
    return queryCustomAlbumMedia(albumId)
  }

  fun remoteMediaPageJson(
    endpoint: String,
    token: String,
    fingerprint: String,
    limit: Int,
    offset: Int
  ): String {
    if (!isLoaded) return """{"ok":false,"error":"Rust core not loaded"}"""
    return remoteFetchMediaPage(endpoint, token, fingerprint, limit, offset)
  }

  fun remoteAlbumsJson(endpoint: String, token: String, fingerprint: String): String {
    if (!isLoaded) return """{"ok":false,"error":"Rust core not loaded"}"""
    return remoteFetchAlbums(endpoint, token, fingerprint)
  }

  fun remoteStorageJson(endpoint: String, token: String, fingerprint: String): String {
    if (!isLoaded) return """{"ok":false,"error":"Rust core not loaded"}"""
    return remoteFetchStorage(endpoint, token, fingerprint)
  }

  fun remoteDownloadJson(
    endpoint: String,
    token: String,
    fingerprint: String,
    mediaId: String,
    destPath: String,
    expectedSha256: String
  ): String {
    if (!isLoaded) return """{"ok":false,"error":"Rust core not loaded"}"""
    return remoteDownloadMedia(endpoint, token, fingerprint, mediaId, destPath, expectedSha256)
  }

  fun saveServerConnectionJson(recordJson: String): String {
    if (!initialized) return """{"ok":false,"error":"Rust core not initialized"}"""
    return saveServerConnection(recordJson)
  }

  fun moveToTrashItems(items: List<Map<String, Any?>>): Int {
    if (!initialized) return 0
    val nowSec = System.currentTimeMillis() / 1000L
    val expiresSec = nowSec + 30L * 86400L
    val arr = JSONArray()
    for (item in items) {
      val obj = JSONObject()
      obj.put("id", item["id"]?.toString() ?: "")
      obj.put("contentUri", item["contentUri"]?.toString() ?: "")
      obj.put("filename", item["filename"]?.toString() ?: "")
      obj.put("mediaType", item["mediaType"]?.toString() ?: "photo")
      obj.put("mimeType", item["mimeType"]?.toString() ?: "image/jpeg")
      obj.put("sizeBytes", (item["sizeBytes"] as? Number)?.toLong() ?: 0L)
      obj.put("duration", (item["durationMs"] as? Number)?.toLong() ?: 0L)
      obj.put("trashedAt", nowSec)
      obj.put("expiresAt", expiresSec)
      arr.put(obj)
    }
    val res = parseEnvelope(moveToTrash(arr.toString()))
    return res.optInt("data", 0)
  }

  fun listTrashJson(nowSec: Long): String {
    if (!initialized) return """{"ok":false,"error":"Rust core not initialized"}"""
    return listTrash(nowSec)
  }

  fun removeFromTrashIds(ids: List<String>): Int {
    if (!initialized) return 0
    val res = parseEnvelope(removeFromTrash(JSONArray(ids).toString()))
    return res.optInt("data", 0)
  }

  fun purgeExpiredTrashJson(nowSec: Long): String {
    if (!initialized) return """{"ok":false,"error":"Rust core not initialized"}"""
    return purgeExpiredTrash(nowSec)
  }

  private fun parseEnvelope(raw: String): JSONObject {
    return try {
      JSONObject(raw)
    } catch (_: Exception) {
      JSONObject().put("ok", false).put("error", "Invalid Rust JSON response")
    }
  }

  private external fun initDatabase(dbPath: String): String
  private external fun upsertMediaBatch(recordsJson: String): String
  private external fun reconcileMissingMedia(activeIdsJson: String): String
  private external fun deleteMediaByIds(idsJson: String): String
  private external fun syncAlbums(albumsJson: String): String
  private external fun queryMedia(queryJson: String): String
  private external fun toggleFavorite(mediaId: String): String
  private external fun getStorageBreakdown(largestLimit: Int): String
  private external fun saveServerConnection(recordJson: String): String
  private external fun createCustomAlbum(albumId: String, name: String): String
  private external fun addMediaToCustomAlbum(albumId: String, mediaIdsJson: String): String
  private external fun queryCustomAlbumMedia(albumId: String): String
  private external fun remoteFetchMediaPage(
    endpoint: String,
    token: String,
    fingerprint: String,
    limit: Int,
    offset: Int
  ): String
  private external fun remoteFetchAlbums(
    endpoint: String,
    token: String,
    fingerprint: String
  ): String
  private external fun remoteFetchStorage(
    endpoint: String,
    token: String,
    fingerprint: String
  ): String
  private external fun remoteDownloadMedia(
    endpoint: String,
    token: String,
    fingerprint: String,
    mediaId: String,
    destPath: String,
    expectedSha256: String
  ): String
  private external fun moveToTrash(itemsJson: String): String
  private external fun listTrash(nowSec: Long): String
  private external fun removeFromTrash(idsJson: String): String
  private external fun purgeExpiredTrash(nowSec: Long): String
}
