package com.dealpilot.mobile

import android.content.ContentResolver
import android.content.ContentValues
import android.os.Environment
import android.provider.MediaStore
import java.io.IOException
import java.io.OutputStream

/** The system receives file metadata and bytes, never the HTTP session header. */
internal class MediaStoreExportDestination(private val resolver: ContentResolver) : ExportDestination {
    override fun begin(name: String, mime: String): PendingExport {
        val values=ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME,name)
            put(MediaStore.Downloads.MIME_TYPE,mime)
            put(MediaStore.Downloads.RELATIVE_PATH,Environment.DIRECTORY_DOWNLOADS + "/DealPilot")
            put(MediaStore.Downloads.IS_PENDING,1)
        }
        val uri=resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI,values)
            ?: throw IOException("Cannot create export")
        return object : PendingExport {
            override fun open(): OutputStream = resolver.openOutputStream(uri,"w")
                ?: throw IOException("Cannot open export")
            override fun publish() {
                if(resolver.update(uri,ContentValues().apply { put(MediaStore.Downloads.IS_PENDING,0) },null,null)!=1)
                    throw IOException("Cannot complete export")
            }
            override fun discard() { resolver.delete(uri,null,null) }
        }
    }
}
