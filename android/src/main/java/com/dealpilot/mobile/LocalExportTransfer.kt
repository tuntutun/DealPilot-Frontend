package com.dealpilot.mobile

import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.Proxy
import java.net.URI
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

internal data class LocalExportRequest(val url: String, val name: String, val mime: String) {
    companion object {
        fun parse(url: String, origin: String?): LocalExportRequest? {
            if (!NativeActionPolicy.isLocalUrl(url, origin)) return null
            val uri=runCatching { URI(url) }.getOrNull() ?: return null
            if (uri.rawQuery != null || uri.rawFragment != null) return null
            val task=Regex("/api/tasks/([A-Za-z0-9][A-Za-z0-9_-]{0,127})/export").matchEntire(uri.rawPath.orEmpty())
            return when {
                task != null -> LocalExportRequest(url,"task-${task.groupValues[1]}.json","application/json")
                uri.rawPath == "/api/exports/experiences" -> LocalExportRequest(url,"dealpilot-experiences.zip","application/zip")
                else -> null
            }
        }
    }
}

internal class ExportCancelled : IOException("Export cancelled")
internal interface PendingExport {
    fun open(): OutputStream
    fun publish()
    fun discard()
}
internal fun interface ExportDestination {
    fun begin(name: String, mime: String): PendingExport
}

/** HTTP and bounded streaming stay in this process. No DownloadManager, disk cache or redirect. */
internal class LocalExportTransfer(base: OkHttpClient? = null, private val sizeLimit: Long = MAX_BYTES) {
    /** [base] carries the server's pinned TLS trust; without it only plain loopback works. */
    private val client=(base?.newBuilder() ?: OkHttpClient.Builder()).proxy(Proxy.NO_PROXY)
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .connectTimeout(5,TimeUnit.SECONDS).readTimeout(30,TimeUnit.SECONDS)
        .callTimeout(90,TimeUnit.SECONDS).build()
    companion object {
        const val MAX_BYTES = 128L * 1024 * 1024
        fun copyBounded(input: InputStream, output: OutputStream, expected: Long,
                        check: () -> Unit, limit: Long = MAX_BYTES): Long {
            if (expected > limit) throw IOException("Export exceeds size limit")
            var size=0L;val buffer=ByteArray(32*1024)
            while (true) {
                check();val read=input.read(buffer);if(read<0)break
                check();size+=read
                if(size>limit)throw IOException("Export exceeds size limit")
                output.write(buffer,0,read)
            }
            check()
            if(expected>=0 && expected!=size)throw IOException("Export was incomplete")
            return size
        }
    }
    private val cancelled=AtomicBoolean(false)
    private val active=AtomicReference<Call?>(null)
    fun cancel() { cancelled.set(true);active.get()?.cancel() }
    private fun check() { if(cancelled.get())throw ExportCancelled() }
    fun download(request: LocalExportRequest, token: String, destination: ExportDestination): String {
        check()
        require(token.isNotEmpty() && token.all { it.code in 33..126 && it !in ";," }) { "Invalid local session" }
        val call=client.newCall(Request.Builder().url(request.url)
            .header("Cookie","dp_mobile_session=$token").header("Accept",request.mime).build())
        active.set(call)
        var pending: PendingExport?=null;var published=false
        try {
            check()
            call.execute().use { response ->
                check()
                if(response.code!=200)throw IOException("Export HTTP ${response.code}")
                val body=response.body ?: throw IOException("Export body missing")
                if(body.contentType()?.toString()?.substringBefore(';')!=request.mime)
                    throw IOException("Unexpected export format")
                if(body.contentLength()>sizeLimit)throw IOException("Export exceeds size limit")
                pending=destination.begin(request.name,request.mime)
                check()
                pending!!.open().use { output ->
                    body.byteStream().use { input -> copyBounded(input,output,body.contentLength(),::check,sizeLimit) }
                }
                check();pending!!.publish();published=true
                return request.name
            }
        } catch(error: IOException) {
            if(cancelled.get())throw ExportCancelled()
            throw error
        } finally {
            active.compareAndSet(call,null)
            if(!published)pending?.discard()
        }
    }
}
