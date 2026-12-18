package ru.guideapp.tyumen

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URI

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

class GuideApi(private val origin: String = BuildConfig.GUIDE_API_URL) {
    fun places(): List<Place> {
        val list = JSONArray(request("/api/v1/places"))
        return List(list.length()) { index ->
            val place = list.getJSONObject(index)
            val category = place.getJSONObject("category")
            Place(
                place.getString("id"), place.getString("name"), place.getString("summary"),
                place.nullableString("address"), Category(category.getString("slug"), category.getString("name")),
                Coordinates(place.getDouble("latitude"), place.getDouble("longitude")),
                place.nullableInt("avgVisitDurationSeconds"), place.nullableString("opensAt"),
                place.nullableString("closesAt"), place.getBoolean("isOpen24h"),
                place.nullableString("openingHoursNote"), place.optBoolean("coordinatesApproximate"),
            )
        }
    }

    fun preview(start: Coordinates, places: Collection<String>): WalkRoute {
        val body = JSONObject().put("start", start.asRequest()).put("placeIds", JSONArray(places))
        return WalkRoute.parse(request("/api/v1/routes/preview", body))
    }

    fun suggest(start: Coordinates, categories: Collection<String>, timeBudgetMinutes: Int): WalkRoute {
        val body = JSONObject()
            .put("start", start.asRequest())
            .put("categorySlugs", JSONArray(categories))
            .put("timeBudgetMinutes", timeBudgetMinutes)
        return WalkRoute.parse(request("/api/v1/routes/suggest", body))
    }

    private fun request(path: String, body: JSONObject? = null): String {
        val connection = URI.create(origin + path).toURL().openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 5_000
            connection.readTimeout = 20_000
            connection.setRequestProperty("Accept", "application/json")
            if (body != null) {
                connection.requestMethod = "POST"
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            }
            return when (connection.responseCode) {
                200 -> connection.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                404 -> throw GuideApiException("Место больше не доступно.")
                422 -> throw GuideApiException(if (path.endsWith("/suggest")) {
                    "Не удалось подобрать прогулку на выбранное время. Измените время или интересы."
                } else {
                    "Пеший маршрут через выбранные места не найден."
                })
                503 -> throw GuideApiException("Маршрутизатор временно недоступен.")
                else -> throw GuideApiException("Сервер не смог обработать запрос.")
            }
        } finally {
            connection.disconnect()
        }
    }
}

class GuideApiException(message: String) : Exception(message)

private fun JSONObject.nullableString(key: String) = if (isNull(key)) null else getString(key)
private fun JSONObject.nullableInt(key: String) = if (isNull(key)) null else getInt(key)
