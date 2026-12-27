package com.pocketgallery.nativebridge

import android.content.Context
import android.graphics.Bitmap
import android.media.ThumbnailUtils
import android.net.Uri
import android.os.Build
import android.os.CancellationSignal
import android.provider.MediaStore
import android.util.Size
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest

/**
 * Generates and disk-caches bounded JPEG thumbnails using Android's native ContentResolver.loadThumbnail
 * (API 29+) with graceful fallback, returning file:// URIs so raw bitmap bytes never cross the JS bridge.
 */
class ThumbnailProvider(private val context: Context) {

  private val cacheDir: File by lazy {
    File(context.cacheDir, "pg_thumbs").apply { mkdirs() }
  }

  fun getOrCreateThumbnailUri(contentUriString: String, mediaType: String, sizePx: Int = 360): String? {
    val targetSize = sizePx.coerceIn(128, 720)
    val key = sha256Hex("$contentUriString|$targetSize")
    val outFile = File(cacheDir, "$key.jpg")
    if (outFile.exists() && outFile.length() > 0L) {
      outFile.setLastModified(System.currentTimeMillis())
      return Uri.fromFile(outFile).toString()
    }

    val uri = Uri.parse(contentUriString)
    val bitmap: Bitmap? = try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        context.contentResolver.loadThumbnail(uri, Size(targetSize, targetSize), CancellationSignal())
      } else {
        loadLegacyThumbnail(uri, mediaType)
      }
    } catch (_: Exception) {
      null
    }

    if (bitmap == null) return null

    return try {
      val tmpFile = File(cacheDir, "$key.tmp")
      FileOutputStream(tmpFile).use { stream ->
        bitmap.compress(Bitmap.CompressFormat.JPEG, 82, stream)
      }
      bitmap.recycle()
      if (tmpFile.renameTo(outFile)) {
        trimCacheIfNeeded(maxBytes = 96L * 1024L * 1024L)
        Uri.fromFile(outFile).toString()
      } else {
        tmpFile.delete()
        null
      }
    } catch (_: Exception) {
      bitmap.recycle()
      null
    }
  }

  fun getCacheStats(): Map<String, Any> {
    val files = cacheDir.listFiles() ?: emptyArray()
    var totalBytes = 0L
    for (f in files) {
      totalBytes += f.length()
    }
    return mapOf(
      "fileCount" to files.size,
      "totalBytes" to totalBytes,
      "cacheDir" to cacheDir.absolutePath
    )
  }

  fun clearCache(): Boolean {
    val files = cacheDir.listFiles() ?: return true
    var ok = true
    for (f in files) {
      if (!f.delete()) ok = false
    }
    return ok
  }

  @Suppress("DEPRECATION")
  private fun loadLegacyThumbnail(uri: Uri, mediaType: String): Bitmap? {
    val id = uri.lastPathSegment?.toLongOrNull() ?: return null
    return if (mediaType == "video") {
      MediaStore.Video.Thumbnails.getThumbnail(
        context.contentResolver,
        id,
        MediaStore.Video.Thumbnails.MINI_KIND,
        null
      ) ?: ThumbnailUtils.createVideoThumbnail(
        uri.path ?: return null,
        MediaStore.Images.Thumbnails.MINI_KIND
      )
    } else {
      MediaStore.Images.Thumbnails.getThumbnail(
        context.contentResolver,
        id,
        MediaStore.Images.Thumbnails.MINI_KIND,
        null
      )
    }
  }

  private fun trimCacheIfNeeded(maxBytes: Long) {
    val files = cacheDir.listFiles() ?: return
    var total = files.sumOf { it.length() }
    if (total <= maxBytes) return

    val sorted = files.sortedBy { it.lastModified() }
    for (file in sorted) {
      if (total <= maxBytes * 3 / 4) break
      val len = file.length()
      if (file.delete()) {
        total -= len
      }
    }
  }

  private fun sha256Hex(input: String): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
    return digest.joinToString("") { "%02x".format(it) }
  }
}
