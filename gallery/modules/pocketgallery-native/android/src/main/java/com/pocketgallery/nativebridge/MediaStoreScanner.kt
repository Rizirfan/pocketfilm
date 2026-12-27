package com.pocketgallery.nativebridge

import android.content.ContentResolver
import android.content.ContentUris
import android.content.Context
import android.database.ContentObserver
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import androidx.exifinterface.media.ExifInterface

/**
 * Queries Android MediaStore incrementally with pagination, computes real device album buckets,
 * reads EXIF metadata on demand, and emits lightweight change notifications via ContentObserver.
 */
class MediaStoreScanner(private val context: Context) {

  private var observer: ContentObserver? = null

  fun startObserving(onMediaChanged: () -> Unit) {
    stopObserving()
    val contentObserver = object : ContentObserver(Handler(Looper.getMainLooper())) {
      override fun onChange(selfChange: Boolean) {
        onMediaChanged()
      }
    }
    context.contentResolver.registerContentObserver(
      MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
      true,
      contentObserver
    )
    context.contentResolver.registerContentObserver(
      MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
      true,
      contentObserver
    )
    observer = contentObserver
  }

  fun stopObserving() {
    observer?.let {
      context.contentResolver.unregisterContentObserver(it)
      observer = null
    }
  }

  /**
   * Queries a paginated slice of local photos and videos from MediaStore.Files.
   * When [modifiedAfterSec] is provided, only items modified strictly after that timestamp are returned.
   */
  fun queryMediaPage(
    limit: Int,
    offset: Int,
    albumId: String? = null,
    modifiedAfterSec: Long? = null
  ): Map<String, Any?> {
    val safeLimit = limit.coerceIn(1, 500)
    val safeOffset = offset.coerceAtLeast(0)
    val resolver = context.contentResolver
    val collection = MediaStore.Files.getContentUri("external")

    val projection = arrayOf(
      MediaStore.Files.FileColumns._ID,
      MediaStore.Files.FileColumns.MEDIA_TYPE,
      MediaStore.Files.FileColumns.DISPLAY_NAME,
      MediaStore.Files.FileColumns.MIME_TYPE,
      MediaStore.Files.FileColumns.SIZE,
      MediaStore.Files.FileColumns.WIDTH,
      MediaStore.Files.FileColumns.HEIGHT,
      MediaStore.Video.VideoColumns.DURATION,
      MediaStore.Files.FileColumns.DATE_ADDED,
      MediaStore.Files.FileColumns.DATE_MODIFIED,
      MediaStore.Images.ImageColumns.BUCKET_ID,
      MediaStore.Images.ImageColumns.BUCKET_DISPLAY_NAME,
      MediaStore.MediaColumns.RELATIVE_PATH
    )

    val selectionParts = mutableListOf(
      "(${MediaStore.Files.FileColumns.MEDIA_TYPE} = ? OR ${MediaStore.Files.FileColumns.MEDIA_TYPE} = ?)"
    )
    val selectionArgs = mutableListOf(
      MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE.toString(),
      MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO.toString()
    )

    if (!albumId.isNullOrBlank()) {
      selectionParts.add("${MediaStore.Images.ImageColumns.BUCKET_ID} = ?")
      selectionArgs.add(albumId)
    }

    if (modifiedAfterSec != null && modifiedAfterSec > 0) {
      selectionParts.add("${MediaStore.Files.FileColumns.DATE_MODIFIED} > ?")
      selectionArgs.add(modifiedAfterSec.toString())
    }

    val selection = selectionParts.joinToString(" AND ")
    val items = mutableListOf<Map<String, Any?>>()

    val cursor = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val queryArgs = Bundle().apply {
        putString(ContentResolver.QUERY_ARG_SQL_SELECTION, selection)
        putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, selectionArgs.toTypedArray())
        putStringArray(
          ContentResolver.QUERY_ARG_SORT_COLUMNS,
          arrayOf(MediaStore.Files.FileColumns.DATE_MODIFIED, MediaStore.Files.FileColumns._ID)
        )
        putInt(
          ContentResolver.QUERY_ARG_SORT_DIRECTION,
          ContentResolver.QUERY_SORT_DIRECTION_DESCENDING
        )
        putInt(ContentResolver.QUERY_ARG_LIMIT, safeLimit)
        putInt(ContentResolver.QUERY_ARG_OFFSET, safeOffset)
      }
      resolver.query(collection, projection, queryArgs, null)
    } else {
      val sortOrder = "${MediaStore.Files.FileColumns.DATE_MODIFIED} DESC, ${MediaStore.Files.FileColumns._ID} DESC LIMIT $safeLimit OFFSET $safeOffset"
      resolver.query(collection, projection, selection, selectionArgs.toTypedArray(), sortOrder)
    }

    cursor?.use { c ->
      val idCol = c.getColumnIndexOrThrow(MediaStore.Files.FileColumns._ID)
      val typeCol = c.getColumnIndexOrThrow(MediaStore.Files.FileColumns.MEDIA_TYPE)
      val nameCol = c.getColumnIndex(MediaStore.Files.FileColumns.DISPLAY_NAME)
      val mimeCol = c.getColumnIndex(MediaStore.Files.FileColumns.MIME_TYPE)
      val sizeCol = c.getColumnIndex(MediaStore.Files.FileColumns.SIZE)
      val widthCol = c.getColumnIndex(MediaStore.Files.FileColumns.WIDTH)
      val heightCol = c.getColumnIndex(MediaStore.Files.FileColumns.HEIGHT)
      val durationCol = c.getColumnIndex(MediaStore.Video.VideoColumns.DURATION)
      val addedCol = c.getColumnIndex(MediaStore.Files.FileColumns.DATE_ADDED)
      val modCol = c.getColumnIndex(MediaStore.Files.FileColumns.DATE_MODIFIED)
      val bucketIdCol = c.getColumnIndex(MediaStore.Images.ImageColumns.BUCKET_ID)
      val bucketNameCol = c.getColumnIndex(MediaStore.Images.ImageColumns.BUCKET_DISPLAY_NAME)
      val relPathCol = c.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH)

      while (c.moveToNext()) {
        val mediaId = c.getLong(idCol)
        val rawType = c.getInt(typeCol)
        val isVideo = rawType == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO
        val contentUri = ContentUris.withAppendedId(
          if (isVideo) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
          mediaId
        )
        val bucketId = if (bucketIdCol >= 0) (c.getString(bucketIdCol) ?: "device") else "device"
        val bucketName = if (bucketNameCol >= 0) (c.getString(bucketNameCol) ?: "Other") else "Other"
        val relPath = if (relPathCol >= 0) (c.getString(relPathCol) ?: "") else ""

        items.add(
          mapOf(
            "id" to mediaId.toString(),
            "contentUri" to contentUri.toString(),
            "filename" to (if (nameCol >= 0) c.getString(nameCol) else null).orEmpty().ifEmpty { "media_$mediaId" },
            "mediaType" to if (isVideo) "video" else "photo",
            "mimeType" to (if (mimeCol >= 0) c.getString(mimeCol) else null).orEmpty().ifEmpty {
              if (isVideo) "video/mp4" else "image/jpeg"
            },
            "sizeBytes" to (if (sizeCol >= 0) c.getLong(sizeCol) else 0L).coerceAtLeast(0L),
            "width" to (if (widthCol >= 0) c.getInt(widthCol) else 0).coerceAtLeast(0),
            "height" to (if (heightCol >= 0) c.getInt(heightCol) else 0).coerceAtLeast(0),
            "durationMs" to (if (durationCol >= 0 && isVideo) c.getLong(durationCol) else 0L).coerceAtLeast(0L),
            "dateAdded" to (if (addedCol >= 0) c.getLong(addedCol) else 0L).coerceAtLeast(0L),
            "dateModified" to (if (modCol >= 0) c.getLong(modCol) else 0L).coerceAtLeast(0L),
            "albumId" to bucketId,
            "albumName" to bucketName,
            "relativePath" to relPath
          )
        )
      }
    }

    return mapOf(
      "items" to items,
      "offset" to safeOffset,
      "limit" to safeLimit,
      "hasMore" to (items.size >= safeLimit)
    )
  }

  /**
   * Queries real device albums/folders from MediaStore without creating synthetic placeholder albums.
   */
  fun queryAlbums(): List<Map<String, Any?>> {
    val resolver = context.contentResolver
    val collection = MediaStore.Files.getContentUri("external")
    val projection = arrayOf(
      MediaStore.Files.FileColumns._ID,
      MediaStore.Files.FileColumns.MEDIA_TYPE,
      MediaStore.Files.FileColumns.DATE_MODIFIED,
      MediaStore.Images.ImageColumns.BUCKET_ID,
      MediaStore.Images.ImageColumns.BUCKET_DISPLAY_NAME,
      MediaStore.MediaColumns.RELATIVE_PATH
    )
    val selection = "(${MediaStore.Files.FileColumns.MEDIA_TYPE} = ? OR ${MediaStore.Files.FileColumns.MEDIA_TYPE} = ?)"
    val args = arrayOf(
      MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE.toString(),
      MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO.toString()
    )
    val sortOrder = "${MediaStore.Files.FileColumns.DATE_MODIFIED} DESC"

    data class BucketAccumulator(
      val id: String,
      val name: String,
      val folderUri: String,
      var count: Int,
      val coverUri: String,
      var dateModified: Long
    )

    val buckets = LinkedHashMap<String, BucketAccumulator>()
    resolver.query(collection, projection, selection, args, sortOrder)?.use { c ->
      val idCol = c.getColumnIndexOrThrow(MediaStore.Files.FileColumns._ID)
      val typeCol = c.getColumnIndexOrThrow(MediaStore.Files.FileColumns.MEDIA_TYPE)
      val modCol = c.getColumnIndex(MediaStore.Files.FileColumns.DATE_MODIFIED)
      val bucketIdCol = c.getColumnIndex(MediaStore.Images.ImageColumns.BUCKET_ID)
      val bucketNameCol = c.getColumnIndex(MediaStore.Images.ImageColumns.BUCKET_DISPLAY_NAME)
      val relPathCol = c.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH)

      while (c.moveToNext()) {
        val bucketId = if (bucketIdCol >= 0) c.getString(bucketIdCol) else null
        if (bucketId.isNullOrBlank()) continue

        val bucketName = (if (bucketNameCol >= 0) c.getString(bucketNameCol) else null) ?: "Folder"
        val relPath = (if (relPathCol >= 0) c.getString(relPathCol) else null) ?: ""
        val dateMod = if (modCol >= 0) c.getLong(modCol) else 0L

        val existing = buckets[bucketId]
        if (existing != null) {
          existing.count += 1
          if (dateMod > existing.dateModified) {
            existing.dateModified = dateMod
          }
        } else {
          val mediaId = c.getLong(idCol)
          val isVideo = c.getInt(typeCol) == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO
          val coverUri = ContentUris.withAppendedId(
            if (isVideo) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            mediaId
          ).toString()
          buckets[bucketId] = BucketAccumulator(
            id = bucketId,
            name = bucketName,
            folderUri = relPath,
            count = 1,
            coverUri = coverUri,
            dateModified = dateMod
          )
        }
      }
    }

    return buckets.values.map { b ->
      mapOf(
        "id" to b.id,
        "name" to b.name,
        "kind" to classifyAlbumKind(b.name, b.folderUri),
        "folderUri" to b.folderUri,
        "mediaCount" to b.count,
        "coverUri" to b.coverUri,
        "dateModified" to b.dateModified
      )
    }
  }

  /**
   * Computes MediaStore size totals and top largest files directly when SQLite index isn't populated yet.
   */
  fun queryMediaStorageSummary(largestLimit: Int = 20): Map<String, Any?> {
    val resolver = context.contentResolver
    val collection = MediaStore.Files.getContentUri("external")
    val projection = arrayOf(
      MediaStore.Files.FileColumns._ID,
      MediaStore.Files.FileColumns.MEDIA_TYPE,
      MediaStore.Files.FileColumns.DISPLAY_NAME,
      MediaStore.Files.FileColumns.MIME_TYPE,
      MediaStore.Files.FileColumns.SIZE,
      MediaStore.Files.FileColumns.WIDTH,
      MediaStore.Files.FileColumns.HEIGHT,
      MediaStore.Video.VideoColumns.DURATION,
      MediaStore.Files.FileColumns.DATE_ADDED,
      MediaStore.Files.FileColumns.DATE_MODIFIED,
      MediaStore.Images.ImageColumns.BUCKET_ID,
      MediaStore.Images.ImageColumns.BUCKET_DISPLAY_NAME
    )
    val selection = "(${MediaStore.Files.FileColumns.MEDIA_TYPE} = ? OR ${MediaStore.Files.FileColumns.MEDIA_TYPE} = ?)"
    val args = arrayOf(
      MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE.toString(),
      MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO.toString()
    )
    val sortOrder = "${MediaStore.Files.FileColumns.SIZE} DESC"

    var photoCount = 0
    var photoBytes = 0L
    var videoCount = 0
    var videoBytes = 0L
    val largest = mutableListOf<Map<String, Any?>>()

    resolver.query(collection, projection, selection, args, sortOrder)?.use { c ->
      val idCol = c.getColumnIndexOrThrow(MediaStore.Files.FileColumns._ID)
      val typeCol = c.getColumnIndexOrThrow(MediaStore.Files.FileColumns.MEDIA_TYPE)
      val nameCol = c.getColumnIndex(MediaStore.Files.FileColumns.DISPLAY_NAME)
      val mimeCol = c.getColumnIndex(MediaStore.Files.FileColumns.MIME_TYPE)
      val sizeCol = c.getColumnIndex(MediaStore.Files.FileColumns.SIZE)
      val widthCol = c.getColumnIndex(MediaStore.Files.FileColumns.WIDTH)
      val heightCol = c.getColumnIndex(MediaStore.Files.FileColumns.HEIGHT)
      val durationCol = c.getColumnIndex(MediaStore.Video.VideoColumns.DURATION)
      val addedCol = c.getColumnIndex(MediaStore.Files.FileColumns.DATE_ADDED)
      val modCol = c.getColumnIndex(MediaStore.Files.FileColumns.DATE_MODIFIED)
      val bucketIdCol = c.getColumnIndex(MediaStore.Images.ImageColumns.BUCKET_ID)
      val bucketNameCol = c.getColumnIndex(MediaStore.Images.ImageColumns.BUCKET_DISPLAY_NAME)

      while (c.moveToNext()) {
        val isVideo = c.getInt(typeCol) == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO
        val sizeBytes = (if (sizeCol >= 0) c.getLong(sizeCol) else 0L).coerceAtLeast(0L)
        if (isVideo) {
          videoCount += 1
          videoBytes += sizeBytes
        } else {
          photoCount += 1
          photoBytes += sizeBytes
        }

        if (largest.size < largestLimit && sizeBytes > 0L) {
          val mediaId = c.getLong(idCol)
          val uri = ContentUris.withAppendedId(
            if (isVideo) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            mediaId
          ).toString()
          largest.add(
            mapOf(
              "id" to mediaId.toString(),
              "contentUri" to uri,
              "filename" to (if (nameCol >= 0) c.getString(nameCol) else null).orEmpty().ifEmpty { "media_$mediaId" },
              "mediaType" to if (isVideo) "video" else "photo",
              "mimeType" to (if (mimeCol >= 0) c.getString(mimeCol) else null).orEmpty(),
              "sizeBytes" to sizeBytes,
              "width" to (if (widthCol >= 0) c.getInt(widthCol) else 0).coerceAtLeast(0),
              "height" to (if (heightCol >= 0) c.getInt(heightCol) else 0).coerceAtLeast(0),
              "durationMs" to (if (durationCol >= 0 && isVideo) c.getLong(durationCol) else 0L).coerceAtLeast(0L),
              "dateAdded" to (if (addedCol >= 0) c.getLong(addedCol) else 0L).coerceAtLeast(0L),
              "dateModified" to (if (modCol >= 0) c.getLong(modCol) else 0L).coerceAtLeast(0L),
              "albumId" to (if (bucketIdCol >= 0) c.getString(bucketIdCol) else null).orEmpty(),
              "albumName" to (if (bucketNameCol >= 0) c.getString(bucketNameCol) else null).orEmpty()
            )
          )
        }
      }
    }

    return mapOf(
      "photoCount" to photoCount,
      "photoBytes" to photoBytes,
      "videoCount" to videoCount,
      "videoBytes" to videoBytes,
      "otherCount" to 0,
      "otherBytes" to 0L,
      "largestMedia" to largest
    )
  }

  /**
   * Reads EXIF metadata for an accessible content URI without loading the full bitmap into memory.
   */
  fun readMediaMetadata(contentUriString: String): Map<String, Any?> {
    val uri = Uri.parse(contentUriString)
    val result = mutableMapOf<String, Any?>("contentUri" to contentUriString)
    try {
      context.contentResolver.openInputStream(uri)?.use { stream ->
        val exif = ExifInterface(stream)
        result["dateTimeOriginal"] = exif.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL)
        result["cameraMake"] = exif.getAttribute(ExifInterface.TAG_MAKE)
        result["cameraModel"] = exif.getAttribute(ExifInterface.TAG_MODEL)
        result["aperture"] = exif.getAttribute(ExifInterface.TAG_F_NUMBER)
        result["exposureTime"] = exif.getAttribute(ExifInterface.TAG_EXPOSURE_TIME)
        result["iso"] = exif.getAttribute(ExifInterface.TAG_PHOTOGRAPHIC_SENSITIVITY)
        result["focalLength"] = exif.getAttribute(ExifInterface.TAG_FOCAL_LENGTH)
        result["orientation"] = exif.getAttributeInt(
          ExifInterface.TAG_ORIENTATION,
          ExifInterface.ORIENTATION_NORMAL
        )
        val latLong = exif.latLong
        if (latLong != null) {
          result["latitude"] = latLong[0]
          result["longitude"] = latLong[1]
        }
      }
    } catch (_: Exception) {
      result["inaccessible"] = true
    }
    return result
  }

  private fun classifyAlbumKind(name: String, relativePath: String): String {
    val lowerName = name.lowercase()
    val lowerPath = relativePath.lowercase()
    return when {
      lowerName == "camera" || lowerPath.contains("dcim/camera") -> "camera"
      lowerName.contains("screenshot") || lowerPath.contains("screenshots") -> "screenshots"
      lowerName == "download" || lowerName == "downloads" || lowerPath.contains("download") -> "downloads"
      lowerName.contains("whatsapp") || lowerPath.contains("whatsapp") -> "whatsapp"
      else -> "folder"
    }
  }
}
