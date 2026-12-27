package com.pocketgallery.nativebridge

import android.content.Context
import android.os.Environment
import android.os.StatFs
import android.os.storage.StorageManager
import java.io.File

/**
 * Measures physical storage capacity via Android StatFs for internal storage and
 * removable external SD cards when mounted.
 */
class StorageInspector(private val context: Context) {

  fun getVolumeStats(): Map<String, Any?> {
    val internalStat = StatFs(Environment.getDataDirectory().path)
    val internalTotal = internalStat.totalBytes
    val internalAvailable = internalStat.availableBytes
    val internalUsed = (internalTotal - internalAvailable).coerceAtLeast(0L)

    val internalMap = mapOf(
      "label" to "Internal Storage",
      "path" to Environment.getDataDirectory().path,
      "isRemovable" to false,
      "totalBytes" to internalTotal,
      "usedBytes" to internalUsed,
      "availableBytes" to internalAvailable
    )

    val externalSdMap = detectRemovableSdStats()

    return mapOf(
      "internal" to internalMap,
      "externalSd" to externalSdMap,
      "measuredAt" to System.currentTimeMillis()
    )
  }

  private fun detectRemovableSdStats(): Map<String, Any?>? {
    val storageManager = context.getSystemService(Context.STORAGE_SERVICE) as? StorageManager
    val externalDirs = context.getExternalFilesDirs(null)
    for (dir in externalDirs) {
      if (dir == null) continue
      val volume = storageManager?.getStorageVolume(dir)
      val isRemovable = volume?.isRemovable == true || Environment.isExternalStorageRemovable(dir)
      if (!isRemovable) continue

      val root = extractVolumeRoot(dir)
      if (!root.exists()) continue

      return try {
        val stat = StatFs(root.path)
        val total = stat.totalBytes
        if (total <= 0L) continue
        val avail = stat.availableBytes
        val used = (total - avail).coerceAtLeast(0L)
        mapOf(
          "label" to (volume?.getDescription(context) ?: "SD Card"),
          "path" to root.path,
          "isRemovable" to true,
          "totalBytes" to total,
          "usedBytes" to used,
          "availableBytes" to avail
        )
      } catch (_: Exception) {
        null
      }
    }
    return null
  }

  private fun extractVolumeRoot(appSpecificDir: File): File {
    val path = appSpecificDir.absolutePath
    val marker = "/Android/data/"
    val idx = path.indexOf(marker)
    return if (idx > 0) File(path.substring(0, idx)) else appSpecificDir
  }
}
