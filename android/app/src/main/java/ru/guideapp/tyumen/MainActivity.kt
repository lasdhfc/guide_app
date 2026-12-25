package ru.guideapp.tyumen

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.*
import android.widget.FrameLayout
import org.json.JSONObject
import org.maplibre.android.MapLibre
import org.maplibre.android.maps.MapView
import java.util.concurrent.Executors
import kotlin.math.roundToInt

class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var map: GuideMap
    private val worker = Executors.newSingleThreadExecutor()
    private val service by lazy { GuideService(applicationContext) }
    private var passTouches = false
    private var wantsLocation = false
    private var chooser: ValueCallback<Array<Uri>>? = null
    private val locations by lazy { getSystemService(LocationManager::class.java) }
    private var mapError = false
    private lateinit var root: FrameLayout
    private var statusGradient: GradientDrawable? = null

    // The WebView and MapView stay inside the safe area. Paint the insets behind Android's icons.
    @Suppress("DEPRECATION")
    private fun updateBars(dark: Boolean, hero: Boolean) {
        root.setBackgroundColor(Color.parseColor(if (dark) "#10191C" else "#FFFAF1"))
        statusGradient = if (hero) {
            val stops = if (dark) listOf("#234B43", "#26413D", "#343D3A")
                        else listOf("#FFF7CF", "#FFE5AC", "#FFD39D")
            GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, stops.map(Color::parseColor).toIntArray())
        } else null
        root.invalidate()
        if (Build.VERSION.SDK_INT >= 30) {
            val mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(if (dark) 0 else mask, mask)
        } else {
            val mask = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
            val flags = window.decorView.systemUiVisibility
            window.decorView.systemUiVisibility = if (dark) flags and mask.inv() else flags or mask
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        MapLibre.getInstance(applicationContext)
        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
        } else {
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        }
        if (Build.VERSION.SDK_INT >= 29) {
            window.isNavigationBarContrastEnforced = false
            window.isStatusBarContrastEnforced = false
        }
        root = object : FrameLayout(this) {
            override fun onDraw(canvas: Canvas) {
                super.onDraw(canvas)
                statusGradient?.apply {
                    setBounds(0, 0, width, paddingTop)
                    draw(canvas)
                }
            }
        }
        root.setWillNotDraw(false)
        root.setOnApplyWindowInsetsListener { view, raw ->
            if (Build.VERSION.SDK_INT >= 30) {
                val bars = raw.getInsets(WindowInsets.Type.systemBars() or
                    WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            } else {
                @Suppress("DEPRECATION")
                view.setPadding(raw.systemWindowInsetLeft, raw.systemWindowInsetTop,
                    raw.systemWindowInsetRight, raw.systemWindowInsetBottom)
            }
            raw
        }
        map = GuideMap(MapView(this), null) { emit("place", it) }
        root.addView(map.view, FrameLayout.LayoutParams(1, 1))
        web = object : WebView(this) {
            // Let the sibling MapLibre view own the entire gesture, including pinch zoom.
            override fun dispatchTouchEvent(event: MotionEvent): Boolean {
                if (event.actionMasked == MotionEvent.ACTION_DOWN && passTouches &&
                    event.y + top >= map.view.top && event.y + top < map.view.bottom) return false
                return super.dispatchTouchEvent(event)
            }
        }
        web.setBackgroundColor(Color.TRANSPARENT)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        web.webViewClient = AssetsOnly()
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                chooser?.onReceiveValue(null)
                chooser = callback
                startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    type = "image/*"
                    addCategory(Intent.CATEGORY_OPENABLE)
                }, 7)
                return true
            }
        }
        web.addJavascriptInterface(Bridge(), "Guide")
        root.addView(web, FrameLayout.LayoutParams(-1, -1))
        setContentView(root)
        updateBars(getPreferences(MODE_PRIVATE).getBoolean("dark", false), false)
        web.loadUrl("https://appassets.androidplatform.net/index.html")
        worker.execute {
            val style = runCatching { GuideMap.prepareOfflineStyle(applicationContext) }.getOrNull()
            runOnUiThread {
                if (!isDestroyed) {
                    mapError = style == null
                    if (style != null) map.loadStyle(style)
                }
            }
        }
        if (Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(0) { emit("back") }
    }

    private inner class AssetsOnly : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
            val path = request.url.path.orEmpty().removePrefix("/")
            val mime = when (path.substringAfterLast('.')) {
                "html" -> "text/html"
                "css" -> "text/css"
                "js" -> "application/javascript"
                "woff2" -> "font/woff2"
                "webp" -> "image/webp"
                else -> null
            }
            if (request.url.scheme == "https" && request.url.authority == "appassets.androidplatform.net" &&
                mime != null && ".." !in path && (path == "index.html" || path.startsWith("assets/") || path.startsWith("photos/"))) {
                val encoding = if (mime.startsWith("text/") || mime == "application/javascript") "UTF-8" else null
                try { return WebResourceResponse(mime, encoding, assets.open(path)) }
                catch (_: java.io.IOException) { /* Return a local 404, never fall back to network. */ }
            }
            return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), null)
        }
    }

    private fun emit(type: String, data: Any = JSONObject.NULL) {
        if (isDestroyed) return
        val event = JSONObject().put("type", type).put("data", data)
        web.evaluateJavascript("window.guideEvent?.(JSON.parse(" + JSONObject.quote(event.toString()) + "))", null)
    }

    private inner class Bridge {
        @JavascriptInterface
        fun call(id: Int, operation: String, payload: String) {
            if (worker.isShutdown) return
            worker.execute {
                val response = JSONObject().put("id", id)
                try {
                    response.put("result", service.execute(operation, JSONObject(payload)))
                } catch (e: Exception) {
                    response.put("error", when (e) {
                        is GuideApiException -> e.message
                        is java.io.IOException -> if (operation == "server") "Нет связи с сервером. Проверьте подключение."
                            else "Не удалось открыть данные. Повторите попытку."
                        else -> "Не удалось выполнить действие. Повторите попытку."
                    })
                }
                runOnUiThread { emit("response", response) }
            }
        }

        @JavascriptInterface
        fun control(op: String, payload: String) = runOnUiThread {
            if (isDestroyed) return@runOnUiThread
            val data = JSONObject(payload)
            when (op) {
                "systemBars" -> {
                    val dark = data.getBoolean("dark")
                    getPreferences(MODE_PRIVATE).edit().putBoolean("dark", dark).apply()
                    updateBars(dark, data.getBoolean("hero"))
                }
                "map" -> renderMap(data)
                "hide" -> { passTouches = false; map.view.visibility = View.INVISIBLE }
                "focus" -> map.focus(data.coordinates())
                "gps" -> {
                    wantsLocation = true
                    if (allowed()) locate() else requestPermissions(arrayOf(
                        Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION), 5)
                }
                "stopGps" -> { wantsLocation = false; locations.removeUpdates(listener) }
                "share" -> startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, data.getString("text"))
                }, "Поделиться"))
                "exit" -> finish()
            }
        }
    }

    private fun renderMap(data: JSONObject) {
        if (mapError) { emit("notice", "Не удалось открыть карту. Используйте список мест."); return }
        val scale = web.width / data.getDouble("width")
        val height = (data.getDouble("height") * scale).roundToInt().coerceAtLeast(1)
        map.view.layoutParams = FrameLayout.LayoutParams(-1, height).apply {
            topMargin = (data.getDouble("top") * scale).roundToInt()
        }
        map.view.visibility = View.VISIBLE
        passTouches = !data.getBoolean("blocked")
        map.onStartPick = if (data.getBoolean("pick")) ({ point -> emit("pick", point.asRequest()) }) else null
        val items = data.getJSONArray("places")
        val markers = (0 until items.length()).associate {
            val p = items.getJSONObject(it)
            p.getString("id") to p.coordinates()
        }
        map.show(markers, data.getJSONArray("selected").strings().toSet(),
            data.optJSONObject("gps")?.coordinates(), data.optJSONObject("route")?.let { WalkRoute.parse(it.toString()) },
            data.optJSONObject("start")?.coordinates())
    }

    private fun allowed() = checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
    private val listener = object : LocationListener {
        override fun onLocationChanged(p: Location) {
            if (!wantsLocation) return
            val ageMs = (SystemClock.elapsedRealtimeNanos() - p.elapsedRealtimeNanos) / 1_000_000L
            emit("gps", Coordinates(p.latitude, p.longitude).asRequest()
                .put("accuracy", p.accuracy).put("ageMs", ageMs.coerceAtLeast(0L)))
        }
        override fun onProviderEnabled(provider: String) = Unit
        override fun onProviderDisabled(provider: String) = Unit
        @Suppress("OVERRIDE_DEPRECATION")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
    }

    @SuppressLint("MissingPermission")
    private fun locate() {
        if (!allowed()) { emit("gpsError", "Геолокация недоступна. Выберите старт на карте."); return }
        locations.removeUpdates(listener)
        val providers = locations.getProviders(true).filter {
            it == LocationManager.NETWORK_PROVIDER || (it == LocationManager.GPS_PROVIDER &&
                checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED)
        }
        if (providers.isEmpty()) { emit("gpsError", "Включите геолокацию или выберите старт вручную."); return }
        providers.mapNotNull { locations.getLastKnownLocation(it) }
            .filter { SystemClock.elapsedRealtimeNanos() - it.elapsedRealtimeNanos < 60_000_000_000L }
            .maxByOrNull { it.elapsedRealtimeNanos }?.let(listener::onLocationChanged)
        providers.forEach { locations.requestLocationUpdates(it, 4000L, 0f, listener) }
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<String>, results: IntArray) {
        if (code == 5 && wantsLocation) locate()
    }
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == 7) {
            val uri = data?.data?.takeIf { resultCode == RESULT_OK && it.scheme == "content" }
            chooser?.onReceiveValue(uri?.let { arrayOf(it) })
            chooser = null
        }
    }
    @Deprecated("For Android 12 and earlier")
    override fun onBackPressed() = emit("back")
    override fun onStart() { super.onStart(); map.view.onStart(); if (wantsLocation) locate() }
    override fun onResume() { super.onResume(); map.view.onResume(); web.onResume() }
    override fun onPause() { web.onPause(); map.view.onPause(); super.onPause() }
    override fun onStop() {
        locations.removeUpdates(listener)
        if (wantsLocation) emit("gpsStopped")
        map.view.onStop()
        super.onStop()
    }
    override fun onLowMemory() { super.onLowMemory(); map.view.onLowMemory() }
    override fun onDestroy() {
        chooser?.onReceiveValue(null)
        worker.execute { service.close() }
        worker.shutdown()
        web.removeJavascriptInterface("Guide")
        (web.parent as? FrameLayout)?.removeView(web)
        web.destroy()
        map.view.onDestroy()
        super.onDestroy()
    }
}
