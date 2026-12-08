package com.dealpilot.mobile

import java.net.URI
import java.util.Locale

/** A local suggestion only. Parsing never resolves short links or opens a shopping app. */
internal data class ProductLinkCandidate(val url: String, val platform: String)

internal object ProductLinkClipboard {
    private const val MAX_TEXT = 16384
    private const val MAX_URL = 2048
    // Share text may surround the URL; never interpret a Taobao password or arbitrary URI.
    private val links = Regex("https?://[^\\s<>\"'`，。；：！？、（）【】《》「」『』)\\]}]+", RegexOption.IGNORE_CASE)
    private val id = Regex("[1-9][0-9]{0,23}")
    private val jdItem = Regex("/([1-9][0-9]{0,23})\\.html")
    private val jdMobileItem = Regex("/product/([1-9][0-9]{0,23})\\.html")
    private val jdShort = Regex("/[A-Za-z0-9_-]{1,128}/?")
    private val taobaoShort = Regex("/h\\.[A-Za-z0-9]{1,128}/?")
    private val unsafeEncoding = Regex("%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)", RegexOption.IGNORE_CASE)

    fun extract(text: CharSequence?): ProductLinkCandidate? {
        if (text == null || text.length !in 1..MAX_TEXT) return null
        for (match in links.findAll(text)) {
            // Do not extract an inner URL from javascript:, a longer scheme, or a query value.
            if (match.range.first > 0 && text[match.range.first - 1] in
                "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+.:/_=%-\\") continue
            val token = match.value.trimEnd('.', ',', ';', ':', '!', '?', ')', ']', '}',
                '，', '。', '；', '：', '！', '？', '、', '）', '】', '》', '」', '』')
            parse(token)?.let { return it }
        }
        return null
    }

    fun parse(value: String): ProductLinkCandidate? {
        if (value.length !in 1..MAX_URL || value.any {
                Character.isISOControl(it) || Character.getType(it) == Character.FORMAT.toInt() || it == '\\'
            } || unsafeEncoding.containsMatchIn(value)) return null
        val uri = runCatching { URI(value) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        val host = uri.host?.lowercase(Locale.ROOT) ?: return null
        if (scheme !in setOf("http", "https") || uri.rawUserInfo != null || uri.port != -1) return null
        val path = uri.rawPath.orEmpty()
        fun product(platform: String, productId: String?): ProductLinkCandidate? {
            if (productId == null || !id.matches(productId)) return null
            return ProductLinkCandidate(value.substringBefore('#'), platform)
        }
        return when (host) {
            "item.jd.com" -> product("JD", jdItem.matchEntire(path)?.groupValues?.get(1))
            "item.m.jd.com" -> product("JD", if (path == "/ware/view.action") queryId(uri, "wareId")
                else jdMobileItem.matchEntire(path)?.groupValues?.get(1))
            "item.taobao.com" -> if (path == "/item.htm") product("TAOBAO_FAMILY", queryId(uri, "id")) else null
            "h5.m.taobao.com" -> if (path == "/awp/core/detail.htm") product("TAOBAO_FAMILY", queryId(uri, "id")) else null
            "detail.tmall.com", "detail.m.tmall.com" -> if (path == "/item.htm") product("TAOBAO_FAMILY", queryId(uri, "id")) else null
            "u.jd.com", "3.cn" -> if (jdShort.matches(path)) ProductLinkCandidate(value.substringBefore('#'), "JD") else null
            "m.tb.cn", "e.tb.cn" -> if (taobaoShort.matches(path)) ProductLinkCandidate(value.substringBefore('#'), "TAOBAO_FAMILY") else null
            else -> null
        }
    }

    private fun queryId(uri: URI, name: String): String? {
        val values = uri.rawQuery.orEmpty().split('&').filter { it.substringBefore('=') == name }
        return values.singleOrNull()?.substringAfter('=', "")?.takeIf { id.matches(it) }
    }

    /** Same trust boundary as native settings, restricted further to the top-level home document. */
    fun canDeliver(page: String?, origin: String?, resumed: Boolean, focused: Boolean, ready: Boolean): Boolean {
        if (!resumed || !focused || !ready || !NativeActionPolicy.isLocalUrl(page, origin)) return false
        val path = runCatching { URI(page).rawPath }.getOrNull()
        return path in setOf("", "/", "/index.html")
    }
}
