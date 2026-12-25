package ru.guideapp.tyumen

import org.json.JSONArray
import org.json.JSONObject
import android.content.Context
import java.time.ZonedDateTime
import java.time.ZoneId
import java.time.LocalTime
import kotlin.math.roundToInt

data class Coordinates(val latitude: Double, val longitude: Double) {
    fun asGeoJson() = JSONArray().put(longitude).put(latitude)

    fun asRequest() = JSONObject().put("latitude", latitude).put("longitude", longitude)
}

data class Place(
    val id: String,
    val name: String,
    val summary: String,
    val address: String?,
    val category: Category,
    val location: Coordinates,
    val visitSeconds: Int?,
    val opensAt: String?,
    val closesAt: String?,
    val openAllDay: Boolean,
    val openingHoursNote: String?,
    val coordinatesApproximate: Boolean,
    val openWeekdays: Set<Int>,
    val requiresBooking: Boolean,
    val imageKey: String? = null,
) {
    val hours: String?
        get() = openingHoursNote ?: when {
            openAllDay -> "Круглосуточно"
            opensAt != null && closesAt != null -> "${opensAt.take(5)}–${closesAt.take(5)}"
            else -> null
        }
}

data class Category(val slug: String, val name: String)

data class WalkRoute(
    val placeIds: List<String>,
    val geometry: JSONObject,
    val points: List<Coordinates>,
    val distanceMeters: Int,
    val walkingSeconds: Int,
    val visitSeconds: Int,
    val waitingSeconds: Int,
    val totalSeconds: Int?,
    val missingHours: Int,
    val requiresBooking: Int,
    val json: String,
) {
    companion object {
        fun parse(source: String): WalkRoute {
            val value = JSONObject(source)
            val ids = value.getJSONArray("orderedPlaceIds")
            val geometry = value.getJSONObject("geometry")
            val coordinates = geometry.getJSONArray("coordinates")
            return WalkRoute(
                List(ids.length()) { ids.getString(it) }, geometry,
                List(coordinates.length()) {
                    val pair = coordinates.getJSONArray(it)
                    Coordinates(pair.getDouble(1), pair.getDouble(0))
                },
                value.getInt("distanceMeters"), value.getInt("walkingTimeSeconds"),
                value.getInt("visitTimeSeconds"), value.getInt("waitingTimeSeconds"),
                value.nullableInt("totalTimeSeconds"), value.getJSONArray("placeIdsWithoutOpeningHours").length(),
                value.optJSONArray("placeIdsRequiringBooking")?.length() ?: 0,
                source,
            )
        }
    }
}

class GuideApi(context: Context) {
    private val assets = context.applicationContext.assets
    private val graph by lazy { assets.open("tyumen-foot.bin").use(::FootGraph) }
    private val catalog by lazy {
        val list = JSONArray(assets.open("places.json").bufferedReader(Charsets.UTF_8).use { it.readText() })
        List(list.length()) { index ->
            val place = list.getJSONObject(index)
            val category = place.getJSONObject("category")
            val weekdays = place.getJSONArray("openWeekdays")
            Place(
                place.getString("id"), place.getString("name"), place.getString("summary"),
                place.nullableString("address"), Category(category.getString("slug"), category.getString("name")),
                Coordinates(place.getDouble("latitude"), place.getDouble("longitude")),
                place.nullableInt("avgVisitDurationSeconds"), place.nullableString("opensAt"),
                place.nullableString("closesAt"), place.getBoolean("isOpen24h"),
                place.nullableString("openingHoursNote"), place.optBoolean("coordinatesApproximate"),
                List(weekdays.length()) { weekdays.getInt(it) }.toSet(), place.optBoolean("requiresBooking"),
                place.nullableString("imageKey"),
            )
        }
    }

    fun places(): List<Place> = catalog

    fun preview(start: Coordinates, ids: Collection<String>): WalkRoute {
        val places = ids.distinct().map { id -> catalog.firstOrNull { it.id == id }
            ?: throw GuideApiException("Место не найдено.") }
        require(places.isNotEmpty() && places.size <= 20)
        val coordinates = listOf(start) + places.map { it.location }
        val nodes = coordinates.map { graph.snap(it.latitude, it.longitude) }.toIntArray()
        if (nodes.any { it < 0 }) throw GuideApiException("Точка вне пешеходного графа Тюмени. Выберите старт на карте города.")
        val legs = nodes.map { graph.routes(it, nodes) }
        val visitWindows = places.map(::VisitWindow)
        val now = ZonedDateTime.now(ZoneId.of("Asia/Yekaterinburg"))
        val departure = (now.dayOfWeek.value - 1) * DAY + now.toLocalTime().toSecondOfDay().toDouble()
        fun finish(from: Int, to: Int, time: Double): Double {
            val leg = legs[from][to] ?: return Double.POSITIVE_INFINITY
            val window = visitWindows[to - 1]
            return window.start(time + leg.seconds()) + window.duration
        }
        val order = if (places.size <= 10) exactOrder(places.size, departure, ::finish) else {
            val remaining = (1..places.size).toMutableSet()
            val ordered = mutableListOf<Int>()
            var from = 0
            var time = departure
            while (remaining.isNotEmpty()) {
                val next = remaining.minBy { finish(from, it, time) }
                val end = finish(from, next, time)
                if (!end.isFinite()) break
                ordered.add(next)
                remaining.remove(next)
                from = next
                time = end
            }
            ordered
        }
        if (order.size != places.size) throw GuideApiException("Не удалось построить маршрут через все места с учётом часов работы.")
        val points = mutableListOf<Coordinates>()
        var distance = 0.0
        var walking = 0.0
        var waiting = 0.0
        var time = departure
        var from = 0
        for (to in order) {
            val leg = legs[from][to] ?: throw GuideApiException("Пеший маршрут не найден.")
            val path = leg.nodes().map { Coordinates(graph.latitude(it), graph.longitude(it)) }
            points.addAll(if (points.isEmpty()) path else path.drop(1))
            distance += leg.distance()
            walking += leg.seconds()
            val arrival = time + leg.seconds()
            val visit = visitWindows[to - 1]
            val visitStart = visit.start(arrival)
            waiting += visitStart - arrival
            time = visitStart + visit.duration
            from = to
        }
        if (points.size == 1) points.add(points.first())
        val included = order.map { places[it - 1] }
        val visitSeconds = included.sumOf { it.visitSeconds ?: 0 }
        val missingVisit = included.any { it.visitSeconds == null }
        val route = JSONObject()
            .put("orderedPlaceIds", JSONArray(included.map { it.id }))
            .put("geometry", JSONObject().put("type", "LineString").put("coordinates", JSONArray(points.map { it.asGeoJson() })))
            .put("distanceMeters", distance.roundToInt())
            .put("walkingTimeSeconds", walking.roundToInt())
            .put("visitTimeSeconds", visitSeconds)
            .put("waitingTimeSeconds", waiting.roundToInt())
            .put("totalTimeSeconds", if (missingVisit) JSONObject.NULL else walking.roundToInt() + waiting.roundToInt() + visitSeconds)
            .put("placeIdsWithoutOpeningHours", JSONArray(included.filter { !it.openAllDay && it.opensAt == null }.map { it.id }))
            .put("placeIdsRequiringBooking", JSONArray(included.filter { it.requiresBooking }.map { it.id }))
        return WalkRoute.parse(route.toString())
    }

    private fun exactOrder(count: Int, departure: Double, finish: (Int, Int, Double) -> Double): List<Int> {
        val all = (1 shl count) - 1
        val costs = DoubleArray((all + 1) * count) { Double.POSITIVE_INFINITY }
        val predecessor = IntArray(costs.size) { -1 }
        for (stop in 0 until count) costs[(1 shl stop) * count + stop] = finish(0, stop + 1, departure)
        for (mask in 1..all) for (last in 0 until count) {
            val current = costs[mask * count + last]
            if (!current.isFinite()) continue
            for (next in 0 until count) {
                val bit = 1 shl next
                if (mask and bit != 0) continue
                val state = (mask or bit) * count + next
                val candidate = finish(last + 1, next + 1, current)
                if (candidate < costs[state]) {
                    costs[state] = candidate
                    predecessor[state] = last
                }
            }
        }
        var last = (0 until count).minBy { costs[all * count + it] }
        if (!costs[all * count + last].isFinite()) return emptyList()
        var mask = all
        val order = mutableListOf<Int>()
        while (last >= 0) {
            order.add(last + 1)
            val previous = predecessor[mask * count + last]
            mask = mask xor (1 shl last)
            last = previous
        }
        return order.reversed()
    }

    private class VisitWindow(place: Place) {
        val duration = (place.visitSeconds ?: 0).toDouble()
        val weekdays = place.openWeekdays
        val opening = if (place.openAllDay) null else place.opensAt?.let { LocalTime.parse(it).toSecondOfDay() }
        val closing = if (place.openAllDay) null else place.closesAt?.let { LocalTime.parse(it).toSecondOfDay() }

        fun start(arrival: Double): Double {
            if (opening == null || closing == null || !arrival.isFinite()) return arrival
            val window = (closing - opening + DAY) % DAY
            if (duration > window) return Double.POSITIVE_INFINITY
            val day = kotlin.math.floor(arrival / DAY).toInt()
            for (candidate in day - 1..day + 7) {
                if (Math.floorMod(candidate, 7) + 1 !in weekdays) continue
                val opens = candidate * DAY + opening
                val closes = opens + window
                val start = maxOf(arrival, opens)
                if (start < closes && start + duration <= closes) return start
            }
            return Double.POSITIVE_INFINITY
        }
    }

    companion object { private const val DAY = 86400.0 }
}

class GuideApiException(message: String) : Exception(message)

private fun JSONObject.nullableString(key: String) = if (isNull(key)) null else getString(key)
private fun JSONObject.nullableInt(key: String) = if (isNull(key)) null else getInt(key)
