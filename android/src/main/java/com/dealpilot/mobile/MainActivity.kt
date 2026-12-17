package com.dealpilot.mobile

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.Context
import android.content.ClipboardManager
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.view.Gravity
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.window.OnBackInvokedDispatcher
import android.net.http.SslError
import android.webkit.CookieManager
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceResponse
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.FrameLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.URI

class MainActivity : Activity() {
    companion object {
        const val EXTRA_TASK_ID = "com.dealpilot.mobile.TASK_ID"
        fun taskIntent(context: Context, taskId: String?): Intent = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .apply { NativeActionPolicy.taskId(taskId)?.let { putExtra(EXTRA_TASK_ID, it) } }
    }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val controller get() = (application as MobileApplication).controller
    private lateinit var web: WebView
    private lateinit var startup: LinearLayout
    private lateinit var startupState: TextView
    private lateinit var startupActions: LinearLayout
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var loadedUrl: String? = null
    private var pageFailed = false
    private var pendingTaskId: String? = null
    private var savedWebState: Bundle? = null
    private var exportJob: Job? = null
    private var exportTransfer: LocalExportTransfer? = null
    private var exportDialog: AlertDialog? = null
    private var activityResumed = false
    private var workbenchReady = false
    private var clipboardListening = false
    private var pendingProductLink: ProductLinkCandidate? = null
    private var pendingClipboardChange = false
    private val clipboard by lazy { getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager }
    private val clipboardListener = ClipboardManager.OnPrimaryClipChangedListener {
        runOnUiThread { readProductLinkClipboard() }
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        pendingTaskId = NativeActionPolicy.taskId(intent?.getStringExtra(EXTRA_TASK_ID))
            ?: NativeActionPolicy.taskId(savedInstanceState?.getString("pendingTaskId"))
        savedWebState = savedInstanceState?.getBundle("workbenchState")
        window.setDecorFitsSystemWindows(false)
        window.statusBarColor = 0xFFFFFFFF.toInt()
        window.navigationBarColor = 0xFFFFFFFF.toInt()
        window.isNavigationBarContrastEnforced = false
        val root = FrameLayout(this).apply { setBackgroundColor(0xFFFFFFFF.toInt()) }
        root.setOnApplyWindowInsetsListener { view, insets ->
            val bars = insets.getInsets(WindowInsets.Type.systemBars())
            val keyboard = insets.getInsets(WindowInsets.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, keyboard.bottom))
            // The parent has already resized the WebView around bars and the
            // real IME. Do not let WebView apply those same insets a second time;
            // the page follows its actual visualViewport without a fake keyboard.
            WindowInsets.CONSUMED
        }
        web = WebView(this).apply {
            setBackgroundColor(0xFFFFFFFF.toInt())
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = true
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.setSupportMultipleWindows(false)
            webViewClient = object : WebViewClient() {
                override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                    workbenchReady = false
                    if (isWorkbenchUrl(url)) pageFailed = false
                }
                // The server's certificate is self-signed until it has a filed domain.
                // Proceed only for our server's origin and its built-in public-key pin.
                override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                    if (isWorkbenchUrl(error.url) && ServerClient.trusts(error.certificate.x509Certificate)) handler.proceed()
                    else { handler.cancel(); if (isWorkbenchUrl(error.url)) showStartupFailure() }
                }
                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (request.isForMainFrame) showStartupFailure()
                }
                override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
                    if (request.isForMainFrame && response.statusCode >= 400) showStartupFailure()
                }
                override fun onPageFinished(view: WebView, url: String) {
                    if (pageFailed || !isWorkbenchUrl(url)) return
                    startup.visibility = View.GONE
                    workbenchReady = true
                    refreshState()
                    openPendingTask()
                    readProductLinkClipboard()
                    deliverProductLink()
                }
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val uri = request.url
                    if (uri.scheme == "dealpilot") {
                        // Native settings are available only to a deliberate tap in our
                        // authenticated top-level page; a remote page/frame cannot call them.
                        if (!workbenchReady || !activityResumed || pageFailed || !this@MainActivity.hasWindowFocus() ||
                            request.isRedirect || request.method != "GET") return true
                        val operation = NativeActionPolicy.compareAction(uri.toString(), view.url,
                            controller.url, request.isForMainFrame, request.hasGesture())
                        if (operation != null) {
                            val (action, id) = operation
                            // A stale result cannot act on a newer task, even after a route change.
                            val current = action in setOf("stop", "resume", "pause")
                            val available = if (current) shownCompare == id else id in shownRecords
                            if (available) {
                                CompareHistory.command(this@MainActivity, action, id)
                            } else toast("记录已更新，请重新选择")
                            refreshState()
                            return true
                        }
                        when (NativeActionPolicy.action(uri.toString(), view.url, controller.url, request.isForMainFrame, request.hasGesture())) {
                            "settings" -> settings()
                            "accessibility" -> AccessibilitySetup.show(this@MainActivity)
                            "compare" -> compareSettings()
                            "compare-taobao" -> openShop("tb")
                            "compare-jd" -> openShop("jd")
                            "compare-tmall" -> openShop("tm")
                            "compare-overlay" -> overlaySettings()
                            "compare-pause" -> pausePrevious()
                            "runtime" -> checkRuntime()
                            "progress" -> showProgress()
                        }
                        return true
                    }
                    if (isWorkbenchUrl(uri.toString())) return false
                    if (request.isForMainFrame && uri.scheme in setOf("https", "http") && uri.userInfo == null) {
                        runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                            .onFailure { toast("暂时无法打开链接") }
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
            setDownloadListener { url, _, _, _, _ -> exportRecord(url) }
        }
        root.addView(web, FrameLayout.LayoutParams(-1, -1))
        startup = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER
            setPadding(28.dp(), 24.dp(), 28.dp(), 24.dp())
            setBackgroundColor(0xFFFFFFFF.toInt())
        }
        startup.addView(TextView(this).apply {
            text = "DealPilot"; textSize = 28f; setTextColor(0xFF202020.toInt())
            typeface = Typeface.create("sans-serif", Typeface.BOLD)
        })
        startupState = TextView(this).apply {
            text = "正在准备你的购物助手…"; textSize = 15f
            setTextColor(0xFF626262.toInt()); gravity = Gravity.CENTER
            setPadding(0, 18.dp(), 0, 24.dp())
        }.also { startup.addView(it) }
        startupActions = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; visibility = View.GONE }
        fun recoveryButton(label: String, action: () -> Unit) = Button(this).apply {
            text = label; textSize = 15f; isAllCaps = false
            setTextColor(0xFFFFFFFF.toInt())
            background = GradientDrawable().apply { setColor(0xFF202020.toInt()); cornerRadius = 10.dp().toFloat() }
            setOnClickListener { action() }
        }
        startupActions.addView(recoveryButton("重新连接") { loadWorkbench() }, LinearLayout.LayoutParams(-1, 52.dp()).apply { bottomMargin = 12.dp() })
        startupActions.addView(recoveryButton("模型与联网设置") { settings() }, LinearLayout.LayoutParams(-1, 52.dp()))
        startup.addView(startupActions, LinearLayout.LayoutParams(-1, -2))
        root.addView(startup, FrameLayout.LayoutParams(-1, -1))
        setContentView(root)
        // Some OEM PhoneWindow implementations dereference an uncreated DecorView
        // in Window.getInsetsController(). Wait for attachment and use the View API.
        root.post {
            if (!isDestroyed && root.isAttachedToWindow) {
                root.windowInsetsController?.setSystemBarsAppearance(
                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                )
                root.requestApplyInsets()
            }
        }
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { handleBack() }
        }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 43)
        MobileService.send(this)
        loadWorkbench()
    }
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // Keep the live document, task, streaming cursor, draft and scroll containers.
        // WebView receives the new viewport and CSS reflows without navigating home.
        web.requestLayout()
        web.requestApplyInsets()
    }
    override fun onSaveInstanceState(outState: Bundle) {
        if (::web.isInitialized && isWorkbenchUrl(web.url) && !pageFailed) {
            val saved = Bundle()
            if (web.saveState(saved) != null) {
                saved.putString("localUrl", web.url)
                outState.putBundle("workbenchState", saved)
            }
        }
        pendingTaskId?.let { outState.putString("pendingTaskId", it) }
        super.onSaveInstanceState(outState)
    }
    private fun Int.dp() = (this * resources.displayMetrics.density).toInt()
    private fun isWorkbenchUrl(value: String?): Boolean = NativeActionPolicy.isLocalUrl(value, controller.url)
    private fun showStartupFailure() {
        workbenchReady = false
        pageFailed = true; loadedUrl = null
        startup.visibility = View.VISIBLE
        startupActions.visibility = View.VISIBLE
        startupState.text = "暂时无法连接购物助手。\n请重试，或检查模型与联网设置。"
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val taskId = NativeActionPolicy.taskId(intent.getStringExtra(EXTRA_TASK_ID)) ?: return
        pendingTaskId = taskId
        if (::web.isInitialized && !pageFailed && startup.visibility == View.GONE && isWorkbenchUrl(web.url) && Uri.parse(web.url).path.orEmpty() in setOf("", "/", "/index.html")) {
            openPendingTask()
        } else {
            loadedUrl = null
            loadWorkbench()
        }
    }
    private fun openPendingTask() {
        val taskId = pendingTaskId ?: return
        if (!::web.isInitialized || pageFailed || startup.visibility != View.GONE || !isWorkbenchUrl(web.url)) return
        val detail = JSONObject().put("taskId", taskId)
        val route = JSONObject.quote("#live?task=${Uri.encode(taskId)}")
        pendingTaskId = null
        intent?.removeExtra(EXTRA_TASK_ID)
        // The ID selects a local record only. Never load an Intent-provided URL.
        web.evaluateJavascript("""(() => {
            history.replaceState(null, '', $route);
            window.dispatchEvent(new CustomEvent('dealpilot:open-task', {detail: $detail}));
        })()""", null)
    }
    private fun showProgress() {
        if (PhoneAccessibilityService.instance == null) toast("请先开启屏幕辅助")
        else { MobileService.send(this, "show_progress"); toast("已恢复悬浮助手，切回购物 App 即可查看") }
    }
    private fun loadWorkbench() { scope.launch {
        startupState.text = "正在准备你的购物助手…"
        startupActions.visibility = View.GONE
        try {
            val url = withContext(Dispatchers.IO) { controller.start() }
            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setCookie(url, "dp_mobile_session=${controller.token}; Path=/; HttpOnly; SameSite=Strict") { _ ->
                CookieManager.getInstance().flush()
                if (!isDestroyed && loadedUrl != url) {
                    loadedUrl = url
                    val saved = savedWebState
                    savedWebState = null
                    // Only restore our authenticated origin. A restarted local server
                    // may have a new port; never reuse an arbitrary saved URL.
                    val restored = saved?.takeIf { NativeActionPolicy.isLocalUrl(it.getString("localUrl"), url) }
                        ?.let { web.restoreState(it) }
                    if (restored == null) web.loadUrl(url)
                }
            }
            refreshState()
        } catch (failure: Exception) {
            showStartupFailure()
            toast(failure.message?.take(160) ?: "购物助手启动失败")
        }
    } }
    private val comparePrefs by lazy { getSharedPreferences("dp_compare_read", MODE_PRIVATE) }
    private var awaitingCompareGrant = false
    private var stateWatch: Job? = null
    private var shownTask: String? = null
    private val comparison get() = PhoneAccessibilityService.instance?.comparison
    private var shownCompare: String? = null
    private var shownRecords = emptySet<String>()

    private fun openShop(platform: String) {
        if (comparison?.homeState != "ready" || !comparePrefs.getBoolean("enabled",false) ||
            !android.provider.Settings.canDrawOverlays(this)) {
            refreshState()
            toast("请先确认悬浮比价已就绪")
            return
        }
        comparison?.openPlatform(platform)
    }

    private fun overlaySettings() {
        val action = android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION
        runCatching { startActivity(Intent(action, Uri.parse("package:$packageName"))) }
            .recoverCatching { startActivity(Intent(action)) }
            .onFailure {
                awaitingCompareGrant = false
                toast("请在系统设置中允许 DealPilot 显示在其他应用上层")
            }
    }

    private fun pausePrevious() {
        val id = shownTask ?: return refreshState()
        AlertDialog.Builder(this).setTitle("暂停之前的对话任务？")
            .setMessage("保留任务记录，暂停后可在购物车使用比价球。")
            .setNegativeButton("取消", null)
            .setPositiveButton("暂停任务") { _, _ ->
                if (comparison?.pausableTask == id) MobileService.controlTask(this,id,"pause")
                else { refreshState(); toast("任务状态已更新") }
            }.show()
    }


    private fun enableCompare() {
        if (PhoneAccessibilityService.instance == null) {
            toast("请先开启屏幕辅助，再开启悬浮比价")
            AccessibilitySetup.show(this)
            return
        }
        comparePrefs.edit().putBoolean("enabled", true).remove("notice").apply()
        startForegroundService(Intent(this, MobileService::class.java).setAction("compare_settings"))
        refreshState()
    }

    private fun compareSettings() {
        val enabled = comparePrefs.getBoolean("enabled", false)
        AlertDialog.Builder(this).setTitle("悬浮比价")
            .setMessage("拖动小球可以贴边。展开后拖动顶部可移动窗口，点「收起」变回小球。在淘宝、天猫或京东的购物车里单独勾选一件商品，点球选「标品比价」。\n\n模型会看商品行、搜索结果和规格面板的局部图。DP 从购物车灰色箭头读出已选规格和件数，去另一家搜索并选好，再回购物车核对规格和合计。\n\n加购和勾选目标商品都要你单独允许，仅限本次。不会改原购物车，不领券、不下单、不付款。关闭会暂停比价，回 DP 可结束任务。")
            .setNegativeButton("取消", null)
            .setPositiveButton(if (enabled) "关闭悬浮比价" else "开启悬浮比价") { _, _ ->
                if (enabled) {
                    comparePrefs.edit().putBoolean("enabled", false).remove("notice").apply()
                    refreshState()
                } else if (android.provider.Settings.canDrawOverlays(this)) {
                    enableCompare()
                } else {
                    awaitingCompareGrant = true
                    overlaySettings()
                }
            }.show()
    }

    private fun refreshState() {
        if (!::web.isInitialized || !activityResumed || !workbenchReady || pageFailed ||
            !NativeActionPolicy.isPrimaryPage(web.url, controller.url)) return
        val origin = runCatching {
            URI(controller.url).let { "${it.scheme}://${it.host}:${it.port}" }
        }.getOrNull() ?: return
        val accessibility = AccessibilitySetup.inspect(this)
        shownTask = comparison?.pausableTask
        val payload = JSONObject()
            // The model is configured on the server; the phone only needs its server connection.
            .put("modelConfigured", controller.vault.publicInfo().optBoolean("configured"))
            .put("searchConfigured", controller.vault.publicInfo().optBoolean("configured"))
            .put("accessibilityConnected", accessibility.optBoolean("connected"))
            .put("accessibilityEnabled", accessibility.optBoolean("enabled"))
            .put("compareHome", true)
            .put("compareState", comparison?.homeState ?: "waiting")
            .put("compareEnabled", comparePrefs.getBoolean("enabled", false))
            .put("compareNotice", comparePrefs.getString("notice", ""))
            .put("overlayGranted", android.provider.Settings.canDrawOverlays(this))
            .put("version", BuildConfig.VERSION_NAME)
        CompareHistory.attach(this, payload)
        shownCompare = payload.optJSONObject("compareCurrent")?.optString("id")
        shownRecords = payload.optJSONArray("compareRecords")?.let { rows ->
            (0 until rows.length()).mapNotNull { rows.optJSONObject(it)?.optString("id") }.toSet()
        }.orEmpty()
        // A navigation may complete between evaluation and dispatch. Recheck the top document.
        web.evaluateJavascript("""(() => {
            if (window !== window.top || location.origin !== ${JSONObject.quote(origin)} ||
                location.search || !['', '/', '/index.html'].includes(location.pathname)) return;
            document.title = 'DealPilot · 购物助手';
            document.documentElement.dataset.nativeApp = 'true';
            window.dealpilotNativeState = $payload;
            window.dispatchEvent(new CustomEvent('dealpilot:native-state', {detail: window.dealpilotNativeState}));
        })()""", null)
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
        val address = field("服务地址", config.base())
        val token = field("设备 token", "", true).apply { hint = if (config.token.isBlank()) "请输入管理员发给这台手机的 token" else "留空保留已保存的 token" }
        fun next() = ServerConfig(address.text.toString().trim(), token.text.toString().trim().ifBlank { config.token })
        content.addView(TextView(this).apply {
            text = "购物助手在 DealPilot 服务端运行，豆包 Key 只保存在服务端。手机只保存服务地址和这台设备的 token（加密保存在本机）。检测通过后点击保存。"
            textSize = 12f; setPadding(0, 12, 0, 0)
        })
        val dialog = AlertDialog.Builder(this).setTitle("服务端连接")
            .setView(ScrollView(this).apply { addView(content) }).setNegativeButton("取消", null)
            .setNeutralButton("检测连接", null).setPositiveButton("保存", null).create()
        fun showCheck(title: String, message: String) { AlertDialog.Builder(this).setTitle(title).setMessage(message).setPositiveButton("关闭", null).show() }
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener {
                val candidate = next()
                val button = dialog.getButton(AlertDialog.BUTTON_NEUTRAL)
                button.isEnabled = false
                scope.launch {
                    runCatching { withContext(Dispatchers.IO) { controller.checkServer(candidate) } }
                        .onSuccess { showCheck("服务端检查通过", it + "\n检测不会保存配置，请点击保存。") }
                        .onFailure { showCheck("服务端检查未通过", it.message?.take(300) ?: "请求未成功") }
                    button.isEnabled = true
                }
            }
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val candidate = next()
                scope.launch { runCatching {
                    withContext(Dispatchers.IO) { controller.reconfigure(candidate) }
                }.onSuccess {
                    dialog.dismiss(); loadedUrl = null; loadWorkbench()
                    toast("服务端配置已保存")
                }
                    .onFailure { toast(it.message?.take(200) ?: "配置保存失败") } }
            }
        }
        dialog.show()
    }

    private fun checkRuntime() { scope.launch {
        runCatching { withContext(Dispatchers.IO) { controller.start(); controller.selfCheck() } }
            .onSuccess { result ->
                val details = JSONObject(result)
                val deployment = details.getJSONObject("deployment")
                val message = "服务端内核检查通过\n手机连接：${if (details.optBoolean("phone_link_connected")) "已连接" else "未连接"}\n服务端：${deployment.optString("backend_commit").take(7)}\n算法：${deployment.optString("algorithm_commit").take(7)}\n前端：${deployment.optString("frontend_commit").take(7)}\n应用：${deployment.optString("app_version")}\n\n此项检查未调用豆包、未操作手机，也不代表完整购物流程已验收。"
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
        activityResumed = true
        comparison?.onDpHome()
        stateWatch?.cancel()
        stateWatch = scope.launch {
            fun current() = listOf(comparison?.homeState, comparison?.pausableTask,
                comparePrefs.getBoolean("enabled",false), android.provider.Settings.canDrawOverlays(this@MainActivity),
                CompareHistory.version(this@MainActivity))
            var last = current()
            while (activityResumed) {
                delay(900)
                val next = current()
                if (last != next) { last = next; refreshState() }
            }
        }
        if (awaitingCompareGrant) {
            awaitingCompareGrant = false
            if (android.provider.Settings.canDrawOverlays(this)) enableCompare()
            else toast("未授权上层显示，悬浮比价仍关闭")
        }
        refreshState()
        val returningTask = PhoneAccessibilityService.instance?.consumeShopReturn()
        if (returningTask != null && controller.url != null) {
            // Revoke phone input immediately, then persist through the Service so
            // leaving this Activity again cannot cancel the pause request.
            if (controller.bridge.ownerTask == returningTask && controller.bridge.owner == "AGENT")
                controller.bridge.owner = "PAUSED"
            MobileService.workbenchEntered(this, returningTask)
        }
        syncProductLinkClipboard()
    }
    override fun onPause() {
        activityResumed = false
        stateWatch?.cancel()
        syncProductLinkClipboard()
        pendingProductLink = null
        pendingClipboardChange = false
        super.onPause()
    }
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        syncProductLinkClipboard()
    }
    private fun syncProductLinkClipboard() {
        val active = activityResumed && hasWindowFocus() && !isFinishing && !isDestroyed
        if (active && !clipboardListening) {
            clipboard.addPrimaryClipChangedListener(clipboardListener)
            clipboardListening = true
        } else if (!active && clipboardListening) {
            clipboard.removePrimaryClipChangedListener(clipboardListener)
            clipboardListening = false
        }
        if (active) readProductLinkClipboard()
    }
    private fun readProductLinkClipboard() {
        if (!activityResumed || !hasWindowFocus() || isFinishing || isDestroyed) return
        // Do not coerce content URIs through ContentResolver, retain share text, or read in the background.
        pendingProductLink = runCatching {
            val clip = clipboard.primaryClip ?: return@runCatching null
            if (clip.itemCount == 0) return@runCatching null
            val item = clip.getItemAt(0)
            ProductLinkClipboard.extract(item.text ?: item.uri?.toString())
        }.getOrNull()
        pendingClipboardChange = true
        deliverProductLink()
    }
    private fun deliverProductLink() {
        if (!pendingClipboardChange) return
        val candidate = pendingProductLink
        if (!::web.isInitialized || pageFailed || !ProductLinkClipboard.canDeliver(
                web.url, controller.url, activityResumed, hasWindowFocus(), workbenchReady)) return
        val expectedOrigin = runCatching { URI(controller.url).let { "${it.scheme}://${it.host}:${it.port}" } }.getOrNull() ?: return
        val detail = JSONObject().put("url", candidate?.url.orEmpty()).put("platform", candidate?.platform.orEmpty())
        // evaluateJavascript targets the top document. Recheck its origin/path at execution time too.
        web.evaluateJavascript("""(() => {
            if (window !== window.top || location.origin !== ${JSONObject.quote(expectedOrigin)} ||
                !['', '/', '/index.html'].includes(location.pathname)) return;
            window.dispatchEvent(new CustomEvent('dealpilot:product-link', {detail: $detail}));
        })()""", null)
        pendingProductLink = null
        pendingClipboardChange = false
    }
    @Deprecated("Use platform back dispatcher on Android 13 and later")
    override fun onBackPressed() { handleBack() }
    private fun handleBack() {
        if (!::web.isInitialized || startup.visibility == View.VISIBLE) { finish(); return }
        fun nativeBack() { if (web.canGoBack()) web.goBack() else finish() }
        if (!isWorkbenchUrl(web.url)) { nativeBack(); return }
        web.evaluateJavascript("""window.dispatchEvent(new Event('dealpilot:back', {cancelable: true}))""") { result ->
            if (!isFinishing && !isDestroyed && result != "false") nativeBack()
        }
    }
    private fun exportRecord(url: String) {
        val request=LocalExportRequest.parse(url,controller.url)
            ?: return toast("这个链接不能作为记录导出")
        if(exportJob?.isActive==true)return toast("正在导出，请等待完成或取消")
        val transfer=LocalExportTransfer(controller.server.http);exportTransfer=transfer
        val token=controller.token
        val progress=AlertDialog.Builder(this).setTitle("正在导出记录")
            .setMessage("完成后保存到下载目录的 DealPilot 文件夹。")
            .setNegativeButton("取消") { _, _ -> transfer.cancel() }
            .setCancelable(false).create()
        exportDialog=progress;progress.show()
        exportJob=scope.launch {
            var failed=false
            try {
                val name=withContext(Dispatchers.IO) {
                    transfer.download(request,token,MediaStoreExportDestination(applicationContext.contentResolver))
                }
                toast("已保存到下载目录 / DealPilot：$name")
            } catch(cancelled: CancellationException) { throw cancelled
            } catch(cancelled: ExportCancelled) { toast("已取消导出")
            } catch(error: Exception) { failed=true
            } finally {
                progress.dismiss();if(exportDialog===progress)exportDialog=null
                if(exportTransfer===transfer)exportTransfer=null
            }
            if(failed && !isFinishing && !isDestroyed) {
                exportDialog=AlertDialog.Builder(this@MainActivity).setTitle("导出未完成")
                    .setMessage("连接可能已中断，或文件暂时无法保存。可以重试；若服务已重启，请重新打开记录后导出。")
                    .setPositiveButton("重试") { _, _ -> exportRecord(url) }
                    .setNegativeButton("取消",null).show()
            }
        }
    }
    private fun toast(message: String) { Toast.makeText(this, message, Toast.LENGTH_LONG).show() }
    override fun onDestroy() {
        exportTransfer?.cancel();exportDialog?.dismiss();exportDialog=null
        activityResumed = false
        stateWatch?.cancel()
        syncProductLinkClipboard()
        pendingProductLink = null
        pendingClipboardChange = false
        fileCallback?.onReceiveValue(null); scope.cancel(); web.destroy(); super.onDestroy() }
}

/** A fixed navigation allowlist; no JavaScript interface is exposed to frames. */
internal object NativeActionPolicy {
    private val actions = setOf("settings", "accessibility", "compare", "compare-taobao", "compare-tmall",
        "compare-jd", "compare-overlay", "compare-pause", "runtime", "progress")
    private val compareOperation = Regex("""dealpilot://compare-(archive|unarchive|delete|repeat|resume|stop|source|target|pause)\?id=([0-9a-f]{32})""")
    fun taskId(value: String?): String? = value?.takeIf { it.matches(Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,127}")) }
    private fun parse(value: String?): URI? = value?.let { runCatching { URI(it) }.getOrNull() }
    /** Whether [value] is on the workbench origin: the DealPilot server (https) or a loopback test server. */
    fun isLocalUrl(value: String?, origin: String?): Boolean {
        val target = parse(value) ?: return false
        val local = parse(origin) ?: return false
        val trusted = (local.scheme == "https" && !local.host.isNullOrBlank()) ||
            (local.scheme == "http" && local.host == "127.0.0.1")
        return trusted && local.port > 0
            && local.rawUserInfo == null && target.rawUserInfo == null
            && target.scheme == local.scheme && target.host == local.host && target.port == local.port
    }
    fun isPrimaryPage(source: String?, origin: String?): Boolean {
        if (!isLocalUrl(source, origin)) return false
        val page = parse(source) ?: return false
        return page.rawPath in setOf("", "/", "/index.html") && page.rawQuery == null
    }
    fun compareAction(value: String, source: String?, origin: String?, mainFrame: Boolean,
                      userGesture: Boolean): Pair<String,String>? {
        if (!mainFrame || !userGesture || !isPrimaryPage(source, origin)) return null
        val match = compareOperation.matchEntire(value) ?: return null
        return match.groupValues[1] to match.groupValues[2]
    }
    fun action(value: String, source: String?, origin: String?, mainFrame: Boolean, userGesture: Boolean): String? {
        if (!mainFrame || !userGesture || !isPrimaryPage(source, origin)) return null
        val command = parse(value) ?: return null
        if (command.scheme != "dealpilot" || command.rawUserInfo != null || command.port != -1
            || command.rawQuery != null || command.rawFragment != null || command.rawPath !in setOf("", "/")) return null
        return command.host?.takeIf { it in actions && value == "dealpilot://$it" }
    }
}
