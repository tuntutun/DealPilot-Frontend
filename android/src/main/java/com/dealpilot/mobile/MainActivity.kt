package com.dealpilot.mobile

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.view.View
import android.webkit.CookieManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

class MainActivity : Activity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val controller get() = (application as MobileApplication).controller
    private lateinit var web: WebView
    private lateinit var state: TextView
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var loadedUrl: String? = null
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundColor(0xFFF5F8F2.toInt()) }
        root.setOnApplyWindowInsetsListener { view, insets ->
            val bars = insets.getInsets(android.view.WindowInsets.Type.systemBars())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom); insets
        }
        val title = TextView(this).apply { text = "DealPilot · 手机测试版"; textSize = 17f; setTextColor(0xFF195D4B.toInt()); setPadding(18, 14, 18, 4) }
        root.addView(title)
        state = TextView(this).apply { textSize = 11f; setPadding(18, 0, 18, 6) }
        root.addView(state)
        val buttons = LinearLayout(this)
        fun button(label: String, action: () -> Unit) { buttons.addView(Button(this).apply { text = label; textSize = 12f; setOnClickListener { action() } }, LinearLayout.LayoutParams(0, 48.dp(), 1f)) }
        button("豆包设置") { settings() }
        button("屏幕辅助") { AccessibilitySetup.show(this) }
        button("检查运行") { checkRuntime() }
        button("显示进度") {
            if (PhoneAccessibilityService.instance == null) toast("请先开启屏幕辅助")
            else { MobileService.send(this, "show_progress"); toast("已开启悬浮进度，切回购物应用即可查看") }
        }
        root.addView(buttons)
        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = true
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.setSupportMultipleWindows(false)
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String) {
                    view.evaluateJavascript("""(() => {
                        document.title = 'DealPilot 手机测试版';
                        const caption = document.querySelector('.sidebar-bottom p');
                        if (caption) caption.textContent = '手机本地运行 · 直连豆包 API';
                        const footer = document.querySelector('.main-footer span:last-child');
                        if (footer) footer.textContent = '手机本地任务 · 可追溯记录';
                    })()""", null)
                }
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val uri = request.url
                    if (uri.host == "127.0.0.1" && uri.scheme == "http" && uri.port == Uri.parse(controller.url ?: "").port) return false
                    if (request.isForMainFrame && uri.scheme in setOf("https", "http")) {
                        runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                    }
                    return true
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                    fileCallback?.onReceiveValue(null)
                    fileCallback = callback
                    startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE); type = "image/*"; putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                    }, 42)
                    return true
                }
            }
            setDownloadListener { url, _, disposition, mime, _ ->
                val uri = Uri.parse(url)
                if (uri.host == "127.0.0.1" && uri.port == Uri.parse(controller.url ?: "").port) {
                    val name = android.webkit.URLUtil.guessFileName(url, disposition, mime).substringAfterLast('/')
                    val request = android.app.DownloadManager.Request(uri)
                        .addRequestHeader("Cookie", "dp_mobile_session=${controller.token}")
                        .setTitle(name).setNotificationVisibility(android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                        .setDestinationInExternalPublicDir(android.os.Environment.DIRECTORY_DOWNLOADS, name)
                    (getSystemService(DOWNLOAD_SERVICE) as android.app.DownloadManager).enqueue(request)
                    toast("导出文件将保存到手机下载目录")
                }
            }
        }
        root.addView(web, LinearLayout.LayoutParams(-1, 0, 1f))
        setContentView(root)
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 43)
        MobileService.send(this)
        loadWorkbench()
    }
    private fun Int.dp() = (this * resources.displayMetrics.density).toInt()
    private fun loadWorkbench() { scope.launch {
        try {
            val url = withContext(Dispatchers.IO) { controller.start() }
            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setCookie(url, "dp_mobile_session=${controller.token}; Path=/; HttpOnly; SameSite=Strict") { _ ->
                CookieManager.getInstance().flush()
                if (loadedUrl != url) { loadedUrl = url; web.loadUrl(url) }
            }
            refreshState()
        } catch (failure: Exception) {
            state.text = controller.error ?: "工作台启动失败，可点击检查运行查看"
            toast(failure.message?.take(160) ?: "工作台启动失败")
        }
    } }
    private fun refreshState() {
        val info = controller.vault.publicInfo()
        val accessibility = AccessibilitySetup.inspect(this)
        val permissionState = when {
            accessibility.optBoolean("connected") -> "已连接"
            accessibility.optBoolean("enabled") -> "等待连接"
            accessibility.optBoolean("registered") -> "未开启（已下载的应用中）"
            else -> "系统未识别"
        }
        state.text = "${info.optString("model")} · ${if (info.optBoolean("configured")) "API 已配置" else "请先填写 API Key"} · 屏幕辅助$permissionState"
    }
    private fun settings() {
        val config = controller.vault.load()
        val content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(36, 10, 36, 10) }
        fun field(label: String, value: String, secret: Boolean = false): EditText {
            content.addView(TextView(this).apply { text = label; textSize = 13f })
            val edit = EditText(this).apply { setText(value); isSingleLine = true
                inputType = if (secret) InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD else InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS }
            content.addView(edit); return edit
        }
        val endpoint = field("豆包 API 地址（火山方舟北京地域）", config.endpoint)
        val model = field("支持看图的模型名称", config.model).apply { hint = "例如 doubao-seed-2-1-lite-260915，保留连字符" }
        val key = field("API Key（仅加密保存在本机）", "", true).apply { hint = if (config.apiKey.isBlank()) "请输入百炼 API Key" else "留空保留已保存的 Key" }
        content.addView(TextView(this).apply { text = "手机直接通过 HTTPS 请求豆包。任务、截图、候选和暂停进度保存在手机；拔线后可继续运行。"; textSize = 12f })
        val dialog = AlertDialog.Builder(this).setTitle("豆包模型配置").setView(content).setNegativeButton("取消", null)
            .setNeutralButton("检测看图 API", null).setPositiveButton("保存", null).create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener {
                val next = ModelConfig(endpoint.text.toString().trim(), model.text.toString().trim(), key.text.toString().ifBlank { config.apiKey })
                val button = dialog.getButton(AlertDialog.BUTTON_NEUTRAL)
                button.isEnabled = false
                scope.launch {
                    runCatching { withContext(Dispatchers.IO) { controller.bridge.checkModel(next) } }
                        .onSuccess { AlertDialog.Builder(this@MainActivity).setTitle("看图检查通过").setMessage(it).setPositiveButton("关闭", null).show() }
                        .onFailure { AlertDialog.Builder(this@MainActivity).setTitle("API 检测未通过").setMessage(it.message?.take(240) ?: "请求未成功").setPositiveButton("关闭", null).show() }
                    button.isEnabled = true
                }
            }
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val next = ModelConfig(endpoint.text.toString().trim(), model.text.toString().trim(), key.text.toString().ifBlank { config.apiKey })
            scope.launch { runCatching {
                withContext(Dispatchers.IO) { controller.reconfigure(next) }
            }.onSuccess { dialog.dismiss(); loadedUrl = null; loadWorkbench(); toast("模型配置已加密保存在手机") }
                .onFailure { toast(it.message?.take(160) ?: "配置保存失败") } }
            }
        }
        dialog.show()
    }
    private fun checkRuntime() { scope.launch {
        runCatching { withContext(Dispatchers.IO) { controller.start(); controller.selfCheck() } }
            .onSuccess { result ->
                val details = JSONObject(result)
                val deployment = details.getJSONObject("deployment")
                val message = "手机本地内核检查通过\nPython：${details.optString("python").substringBefore(' ')}\n后端：${deployment.optString("backend_commit").take(7)}\n算法：${deployment.optString("algorithm_commit").take(7)}\n前端：${deployment.optString("frontend_commit").take(7)}\n\n此项检查未调用豆包、未操作手机，也不代表完整购物流程已验收。"
                AlertDialog.Builder(this@MainActivity).setTitle("运行检查").setMessage(message).setPositiveButton("关闭", null).show()
            }.onFailure { toast("运行检查失败：${it.message?.take(180)}") }
    } }
    @Deprecated("Activity result compatibility")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == 42) {
            val uris = if (resultCode == RESULT_OK) data?.clipData?.let { clip -> Array(clip.itemCount) { clip.getItemAt(it).uri } }
                ?: data?.data?.let { arrayOf(it) } else null
            fileCallback?.onReceiveValue(uris); fileCallback = null
        }
    }
    override fun onResume() {
        super.onResume()
        if (::state.isInitialized) refreshState()
        if (controller.bridge.owner == "AGENT") {
            // The phone workbench shares the shop's foreground. Returning to
            // it is a human takeover, unlike opening the PC workbench.
            controller.bridge.owner = "PAUSED"
            scope.launch {
                runCatching { withContext(Dispatchers.IO) { controller.control("pause") } }
                    .onSuccess { toast("已暂停任务并保留进度；继续后会返回购物 App") }
            }
        }
    }
    override fun onBackPressed() { if (::web.isInitialized && web.canGoBack()) web.goBack() else super.onBackPressed() }
    private fun toast(message: String) { Toast.makeText(this, message, Toast.LENGTH_LONG).show() }
    override fun onDestroy() { fileCallback?.onReceiveValue(null); scope.cancel(); web.destroy(); super.onDestroy() }
}
