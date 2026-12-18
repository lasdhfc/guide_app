package ru.guideapp.tyumen

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.widget.Button
import android.widget.CheckBox
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.ScrollView
import android.widget.TextView
import okhttp3.Cache
import okhttp3.OkHttpClient
import org.maplibre.android.MapLibre
import org.maplibre.android.maps.MapView
import org.maplibre.android.module.http.HttpRequestUtil
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.roundToInt

class MainActivity : Activity() {
    private enum class Stage { PLANNING, WALKING, FINISHED }

    private val api = GuideApi()
    private val worker = Executors.newSingleThreadExecutor()
    private val selected = linkedSetOf<String>()
    private val visited = linkedSetOf<String>()
    private var categories = emptySet<String>()
    private var timeBudgetMinutes = 120
    private var places = emptyList<Place>()
    private var placesReady = false
    private var location: Coordinates? = null
    private var locationMessage: String? = null
    private var placeError: String? = null
    private var routeError: String? = null
    private var route: WalkRoute? = null
    private var stage = Stage.PLANNING
    private var showList = false
    private var loadingRoute = false
    private var routeRequest = 0

    private lateinit var map: GuideMap
    private lateinit var list: ScrollView
    private lateinit var attributionView: TextView
    private lateinit var cards: LinearLayout
    private lateinit var mapTab: Button
    private lateinit var listTab: Button
    private lateinit var filter: Button
    private lateinit var suggest: Button
    private lateinit var status: TextView
    private lateinit var details: TextView
    private lateinit var primary: Button
    private lateinit var secondary: Button
    private lateinit var gps: Button

    private val locationManager by lazy { getSystemService(LocationManager::class.java) }
    private val listener = object : LocationListener {
        override fun onLocationChanged(position: Location) = applyLocation(position)
        override fun onProviderEnabled(provider: String) = Unit
        override fun onProviderDisabled(provider: String) = Unit
        @Suppress("OVERRIDE_DEPRECATION")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        savedInstanceState?.let {
            selected.addAll(it.getStringArrayList("selected").orEmpty())
            visited.addAll(it.getStringArrayList("visited").orEmpty())
            categories = it.getStringArrayList("categories").orEmpty().toSet()
            timeBudgetMinutes = it.getInt("timeBudgetMinutes", 120)
            stage = Stage.valueOf(it.getString("stage", Stage.PLANNING.name))
            showList = it.getBoolean("showList")
            route = it.getString("route")?.let(WalkRoute::parse)
        }

        MapLibre.getInstance(applicationContext)
        HttpRequestUtil.setOkHttpClient(tileClient)
        map = GuideMap(MapView(this), savedInstanceState?.getBundle("map")) { id ->
            places.firstOrNull { it.id == id }?.let(::showPlace)
        }
        createScreen()
        renderPlaces()
        renderControls()
        loadPlaces()
    }

    override fun onStart() {
        super.onStart()
        map.view.onStart()
        if (hasLocationPermission()) startLocation()
        else if (location != null) clearLocation()
    }

    override fun onResume() {
        super.onResume()
        map.view.onResume()
    }

    override fun onPause() {
        map.view.onPause()
        super.onPause()
    }

    override fun onStop() {
        locationManager.removeUpdates(listener)
        map.view.onStop()
        super.onStop()
    }

    override fun onDestroy() {
        worker.shutdownNow()
        map.view.onDestroy()
        super.onDestroy()
    }

    override fun onLowMemory() {
        super.onLowMemory()
        map.view.onLowMemory()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putStringArrayList("selected", ArrayList(selected))
        outState.putStringArrayList("visited", ArrayList(visited))
        outState.putStringArrayList("categories", ArrayList(categories))
        outState.putInt("timeBudgetMinutes", timeBudgetMinutes)
        outState.putString("stage", stage.name)
        outState.putBoolean("showList", showList)
        outState.putString("route", route?.json)
        outState.putBundle("map", Bundle().also(map.view::onSaveInstanceState))
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        if (code != LOCATION_REQUEST) return
        if (hasLocationPermission()) startLocation() else {
            locationMessage = "Для старта маршрута нужен доступ к геопозиции."
            renderControls()
        }
    }

    private fun createScreen() {
        val root = column().apply { setBackgroundColor(PAPER) }
        root.setOnApplyWindowInsetsListener { view, insets ->
            @Suppress("DEPRECATION")
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                view.setPadding(bars.left + dp(12), bars.top + dp(6), bars.right + dp(12), bars.bottom + dp(6))
            } else {
                view.setPadding(dp(12), insets.systemWindowInsetTop + dp(6), dp(12), insets.systemWindowInsetBottom + dp(6))
            }
            insets
        }
        root.addView(label("Прогулка по Тюмени", 23, bold = true))
        val tabs = row()
        mapTab = action("Карта") { showList = false; renderPlaces(); renderControls() }
        listTab = action("Места") { showList = true; renderPlaces(); renderControls() }
        filter = action("Параметры") { showSettings() }
        tabs.addView(mapTab, weight())
        tabs.addView(listTab, weight())
        tabs.addView(filter, weight())
        root.addView(tabs)

        val content = FrameLayout(this)
        content.addView(map.view, FrameLayout.LayoutParams(-1, -1))
        cards = column()
        list = ScrollView(this).apply { addView(cards) }
        content.addView(list, FrameLayout.LayoutParams(-1, -1))
        val attribution = label("© OpenStreetMap", 10).apply {
            setBackgroundColor(Color.WHITE)
            setPadding(dp(4), dp(2), dp(4), dp(2))
            setOnClickListener {
                startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse("https://www.openstreetmap.org/copyright")))
            }
        }
        content.addView(attribution, FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM or Gravity.END))
        attributionView = attribution
        root.addView(content, LinearLayout.LayoutParams(-1, 0, 1f))

        status = label("", 15, bold = true).apply { setPadding(0, dp(8), 0, 0) }
        details = label("", 14)
        root.addView(status)
        root.addView(details)
        suggest = action("") { calculateRoute(recommend = true) }
        root.addView(suggest)
        val actions = row()
        primary = action("") { primaryAction() }
        gps = action("Геопозиция") { requestLocation() }
        secondary = action("") { secondaryAction() }
        actions.addView(primary, LinearLayout.LayoutParams(0, -2, 1.65f))
        actions.addView(gps, weight())
        actions.addView(secondary, weight())
        root.addView(actions)
        setContentView(root)
    }

    private fun loadPlaces() {
        placeError = null
        renderControls()
        worker.execute {
            val result = runCatching { api.places() }
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                result.onSuccess {
                    places = it
                    placesReady = true
                    if (stage == Stage.PLANNING && selected.retainAll(it.map(Place::id).toSet())) invalidateRoute()
                    categories = categories.intersect(it.map { place -> place.category.slug }.toSet())
                }.onFailure { placeError = message(it, "Не удалось загрузить места. Проверьте подключение к серверу.") }
                renderPlaces()
                renderControls()
            }
        }
    }

    private fun renderPlaces() {
        val filtered = places.filter { it.category.slug in categories || categories.isEmpty() }
        val planned = route?.placeIds?.mapNotNull { id -> places.firstOrNull { it.id == id } }
        val visible = when {
            planned == null -> filtered
            stage == Stage.PLANNING -> planned + filtered.filterNot { it.id in selected }
            else -> planned
        }
        map.view.visibility = if (showList) View.INVISIBLE else View.VISIBLE
        attributionView.visibility = if (showList) View.GONE else View.VISIBLE
        list.visibility = if (showList) View.VISIBLE else View.GONE
        map.show(visible, selected, location, route)
        if (!showList) return

        cards.removeAllViews()
        if (visible.isEmpty()) cards.addView(label(if (placesReady) "Нет доступных мест" else "Загружаем места…", 16))
        for ((index, place) in visible.withIndex()) {
            val card = column().apply {
                setPadding(dp(12), dp(8), dp(12), dp(8))
                val chosen = place.id in selected
                background = rounded(if (chosen) SELECTED else Color.WHITE)
                isClickable = true
                isFocusable = true
                setOnClickListener { showPlace(place) }
                val title = if (index < (planned?.size ?: 0)) "${index + 1}. ${place.name}" else place.name
                addView(label(title, 17, bold = true))
                addView(label(place.summary, 14))
                val tags = listOfNotNull(place.category.name, distanceFromUser(place), if (place.id in visited) "Посещено" else if (chosen) "В маршруте" else null)
                addView(label(tags.joinToString(" · "), 13))
            }
            cards.addView(card, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(6) })
        }
    }

    private fun showSettings() {
        val options = places.map { it.category }.distinctBy { it.slug }.sortedBy { it.name }
        val settings = column().apply { setPadding(dp(20), dp(12), dp(20), dp(12)) }
        settings.addView(label("Что вам интересно?", 17, bold = true))
        val interests = options.associate { category ->
            val check = CheckBox(this).apply {
                text = category.name
                isChecked = categories.isEmpty() || category.slug in categories
            }
            settings.addView(check)
            category.slug to check
        }

        settings.addView(label("Сколько времени у вас есть?", 17, bold = true))
        val times = RadioGroup(this)
        val durations = listOf(30, 60, 120, 180).associateWith { minutes ->
            val choice = RadioButton(this).apply {
                id = View.generateViewId()
                text = budgetLabel(minutes)
            }
            times.addView(choice)
            choice.id
        }
        times.check(durations.getValue(timeBudgetMinutes))
        settings.addView(times)

        AlertDialog.Builder(this).setTitle("Параметры прогулки")
            .setView(ScrollView(this).apply { addView(settings) })
            .setNegativeButton("Отмена", null)
            .setPositiveButton("Применить") { _, _ ->
                val checked = interests.filterValues { it.isChecked }.keys
                val minutes = durations.entries.first { it.value == times.checkedRadioButtonId }.key
                applySettings(checked, minutes)
            }
            .show()
    }

    private fun applySettings(slugs: Set<String>, minutes: Int) {
        if (loadingRoute) invalidateRoute()
        categories = slugs
        timeBudgetMinutes = minutes
        routeError = null
        renderPlaces()
        renderControls()
    }

    private fun budgetLabel(minutes: Int) = if (minutes < 60) "$minutes мин" else "${minutes / 60} ч"

    private fun showPlace(place: Place) {
        val info = listOfNotNull(
            place.category.name, place.address, place.summary, distanceFromUser(place),
            place.hours, place.visitSeconds?.let { "На осмотр · ${duration(it)}" },
            if (place.coordinatesApproximate) "Координаты приблизительные" else null,
        )
        val dialog = AlertDialog.Builder(this)
            .setTitle(place.name)
            .setMessage(info.joinToString("\n\n"))
            .setNegativeButton("Закрыть", null)
        if (stage == Stage.PLANNING) {
            dialog.setPositiveButton(if (place.id in selected) "Убрать" else "Добавить") { _, _ ->
                val recalculate = route != null
                if (place.id in selected) {
                    selected.remove(place.id)
                } else {
                    if (selected.size >= MAX_PLACES) {
                        routeError = "В одну прогулку можно добавить до $MAX_PLACES мест."
                        renderControls()
                        return@setPositiveButton
                    }
                    selected.add(place.id)
                }
                invalidateRoute()
                if (recalculate && selected.isNotEmpty() && location != null) {
                    calculateRoute()
                } else {
                    renderPlaces()
                    renderControls()
                }
            }
        }
        dialog.show()
    }

    private fun renderControls() {
        mapTab.isEnabled = showList
        listTab.isEnabled = !showList
        filter.visibility = if (stage == Stage.PLANNING) View.VISIBLE else View.GONE
        filter.isEnabled = places.isNotEmpty()
        gps.visibility = if (stage == Stage.PLANNING && placeError == null && location == null) View.VISIBLE else View.GONE
        secondary.visibility = View.GONE
        primary.isEnabled = true
        val calculation = route
        suggest.visibility = if (stage == Stage.PLANNING && placeError == null) View.VISIBLE else View.GONE
        suggest.text = "Подобрать маршрут · ${budgetLabel(timeBudgetMinutes)}"
        suggest.isEnabled = places.isNotEmpty() && location != null && !loadingRoute
        when (stage) {
            Stage.PLANNING -> {
                status.text = when {
                    placeError != null -> "Места недоступны"
                    !placesReady -> "Загружаем места…"
                    else -> "Выбрано мест · ${selected.size}"
                }
                details.text = placeError ?: routeError ?: calculation?.let(::routeDetails) ?: locationMessage
                    ?: if (location == null) "Для расчёта укажите геопозицию." else ""
                primary.text = when {
                    placeError != null -> "Повторить"
                    loadingRoute -> "Строим маршрут…"
                    calculation != null -> "Начать прогулку"
                    else -> "Построить маршрут"
                }
                primary.isEnabled = placeError != null || (selected.isNotEmpty() && location != null && !loadingRoute)
                if (calculation != null) {
                    secondary.visibility = View.VISIBLE
                    secondary.text = "Пересчитать"
                }
            }
            Stage.WALKING -> {
                val next = nextPlaceId()
                val name = places.firstOrNull { it.id == next }?.name
                status.text = "Посещено ${visited.size} из ${selected.size}"
                details.text = name?.let { "Далее · $it" } ?: if (next == null) "Все места посещены" else "Загружаем название места…"
                primary.text = if (next == null) "Завершить прогулку" else "Отметить посещение"
                if (next != null) {
                    secondary.visibility = View.VISIBLE
                    secondary.text = "Завершить"
                }
            }
            Stage.FINISHED -> {
                status.text = "Прогулка завершена"
                details.text = "Посещено ${visited.size} из ${selected.size}\n" + calculation?.let(::routeDetails).orEmpty()
                primary.text = "Новая прогулка"
            }
        }
        details.visibility = if (details.text.isEmpty()) View.GONE else View.VISIBLE
    }

    private fun primaryAction() = when (stage) {
        Stage.PLANNING -> when {
            placeError != null -> loadPlaces()
            route == null -> calculateRoute()
            else -> { stage = Stage.WALKING; renderPlaces(); renderControls() }
        }
        Stage.WALKING -> {
            val next = nextPlaceId()
            if (next == null) finishWalk() else {
                visited.add(next)
                renderPlaces()
                renderControls()
            }
        }
        Stage.FINISHED -> {
            selected.clear()
            visited.clear()
            invalidateRoute()
            stage = Stage.PLANNING
            renderPlaces()
            renderControls()
        }
    }

    private fun secondaryAction() {
        if (stage == Stage.PLANNING) calculateRoute() else finishWalk()
    }

    private fun finishWalk() {
        stage = Stage.FINISHED
        renderControls()
    }

    private fun nextPlaceId() = route?.placeIds?.firstOrNull { it !in visited }

    private fun invalidateRoute() {
        routeRequest++
        loadingRoute = false
        route = null
        routeError = null
    }

    private fun calculateRoute(recommend: Boolean = false) {
        val start = location ?: return
        val ids = selected.toList()
        if ((!recommend && ids.isEmpty()) || loadingRoute) return
        val interests = categories
        val budget = timeBudgetMinutes
        val request = ++routeRequest
        route = null
        routeError = null
        loadingRoute = true
        renderPlaces()
        renderControls()
        worker.execute {
            val result = runCatching {
                if (recommend) api.suggest(start, interests, budget) else api.preview(start, ids)
            }
            runOnUiThread {
                if (isDestroyed || request != routeRequest) return@runOnUiThread
                loadingRoute = false
                result.onSuccess {
                    if (recommend) {
                        selected.clear()
                        selected.addAll(it.placeIds)
                    }
                    route = it
                    showList = false
                }.onFailure { routeError = message(it, "Не удалось построить маршрут. Попробуйте ещё раз.") }
                renderPlaces()
                renderControls()
            }
        }
    }

    private fun requestLocation() {
        if (hasLocationPermission()) startLocation() else {
            requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), LOCATION_REQUEST)
        }
    }

    private fun hasLocationPermission() = hasPermission(Manifest.permission.ACCESS_FINE_LOCATION) ||
        hasPermission(Manifest.permission.ACCESS_COARSE_LOCATION)

    private fun hasPermission(permission: String) = checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    private fun startLocation() {
        val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER).filter {
            locationManager.isProviderEnabled(it) && (it != LocationManager.GPS_PROVIDER || hasPermission(Manifest.permission.ACCESS_FINE_LOCATION))
        }
        locationManager.removeUpdates(listener)
        clearLocation()
        locationMessage = if (providers.isEmpty()) "Включите геопозицию в настройках устройства." else "Определяем ваше местоположение…"
        try {
            providers.mapNotNull { locationManager.getLastKnownLocation(it) }
                .filter { SystemClock.elapsedRealtimeNanos() - it.elapsedRealtimeNanos < 60_000_000_000L }
                .maxByOrNull { it.elapsedRealtimeNanos }?.let(::applyLocation)
            providers.forEach { locationManager.requestLocationUpdates(it, 2_000L, 10f, listener, Looper.getMainLooper()) }
        } catch (_: SecurityException) {
            locationMessage = "Для старта маршрута нужен доступ к геопозиции."
        }
        renderControls()
    }

    private fun clearLocation() {
        location = null
        renderPlaces()
        renderControls()
    }

    private fun applyLocation(position: Location) {
        location = Coordinates(position.latitude, position.longitude)
        locationMessage = null
        renderPlaces()
        renderControls()
    }

    private fun distanceFromUser(place: Place): String? = location?.let { start ->
        val result = FloatArray(1)
        Location.distanceBetween(start.latitude, start.longitude, place.location.latitude, place.location.longitude, result)
        "${distance(result[0].roundToInt())} по прямой"
    }

    private fun routeDetails(route: WalkRoute): String = buildString {
        append("${distance(route.distanceMeters)} · Пешком ${duration(route.walkingSeconds)}")
        append("\nНа осмотр ${duration(route.visitSeconds)}")
        if (route.waitingSeconds > 0) append(" · Ожидание ${duration(route.waitingSeconds)}")
        route.totalSeconds?.let { append(" · Всего ${duration(it)}") }
        if (route.totalSeconds == null) append("\nУ некоторых мест нет оценки времени осмотра")
        if (route.missingHours > 0) append("\nУ некоторых мест неизвестны часы работы")
        if (route.requiresBooking > 0) append("\nДля некоторых мест нужна запись или билет по расписанию")
        if (stage == Stage.PLANNING && route.totalSeconds != null && route.totalSeconds > timeBudgetMinutes * 60) {
            append("\nПревышено выбранное время · ${budgetLabel(timeBudgetMinutes)}")
        }
    }

    private fun distance(meters: Int) = if (meters < 1_000) "$meters м" else String.format(java.util.Locale.forLanguageTag("ru"), "%.1f км", meters / 1_000.0)

    private fun duration(seconds: Int): String {
        val minutes = (seconds / 60.0).roundToInt()
        return if (minutes < 60) "$minutes мин" else "${minutes / 60} ч ${minutes % 60} мин"
    }

    private fun message(error: Throwable, fallback: String) = (error as? GuideApiException)?.message ?: fallback

    private fun action(text: String, onClick: () -> Unit) = Button(this).apply {
        this.text = text
        textSize = 14f
        isAllCaps = false
        backgroundTintList = ColorStateList(
            arrayOf(intArrayOf(-android.R.attr.state_enabled), intArrayOf()),
            intArrayOf(SELECTED, ACCENT),
        )
        setTextColor(ColorStateList(
            arrayOf(intArrayOf(-android.R.attr.state_enabled), intArrayOf()),
            intArrayOf(INK, Color.WHITE),
        ))
        setOnClickListener { onClick() }
    }

    private fun label(text: String, size: Int, bold: Boolean = false) = TextView(this).apply {
        this.text = text
        textSize = size.toFloat()
        setTextColor(INK)
        if (bold) setTypeface(typeface, Typeface.BOLD)
    }

    private fun rounded(color: Int) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(8).toFloat()
    }

    private fun column() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    private fun row() = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
    private fun weight() = LinearLayout.LayoutParams(0, -2, 1f)
    private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()

    companion object {
        private const val LOCATION_REQUEST = 100
        private const val MAX_PLACES = 20
        private val INK = Color.rgb(24, 38, 34)
        private val ACCENT = Color.rgb(22, 86, 72)
        private val PAPER = Color.rgb(245, 245, 238)
        private val SELECTED = Color.rgb(218, 234, 224)
        private var httpClient: OkHttpClient? = null
    }

    private val tileClient: OkHttpClient
        get() = httpClient ?: OkHttpClient.Builder()
            .cache(Cache(File(cacheDir, "map-tiles"), 16L * 1024 * 1024))
            .addInterceptor { interceptor ->
                val request = interceptor.request()
                val identified = request.newBuilder()
                    .header("User-Agent", "TyumenGuide/0.1.0 (Android; https://github.com/lasdhfc/guide_app)")
                    .build()
                interceptor.proceed(identified)
            }
            .build().also { httpClient = it }
}
