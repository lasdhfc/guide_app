package ru.guideapp.tyumen

import android.content.Context
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

internal fun JSONObject.coordinates() = Coordinates(getDouble("latitude"), getDouble("longitude"))
internal fun JSONArray.strings() = List(length()) { getString(it) }

/** Called only on the activity's serial worker. Credentials never enter WebView storage. */
class GuideService(private val context: Context) {
    private val api = GuideApi(context)
    private val accounts = LocalAccounts(context)
    private val catalog by lazy {
        JSONArray(context.assets.open("places.json").bufferedReader().use { it.readText() })
    }
    private var token: String? = null
    private var draft: WalkRoute? = null

    fun close() = accounts.close()

    fun execute(op: String, data: JSONObject): Any {
        if (op == "server") return request(data)
        if (op == "auth") {
            accounts.authenticate(data.getString("email"), data.getString("password"), data.getBoolean("register"))
        } else if (op == "logout") accounts.logout()
        val user = accounts.currentUser() ?: accounts.guest()
        fun current() = accounts.activeWalk(user)
        fun active() = current()?.takeIf { it.id == data.getString("id") }
            ?: throw GuideApiException("Прогулка уже завершена. Обновите данные.")
        fun walk(w: LocalAccounts.ActiveWalk) = JSONObject().put("id", w.id)
            .put("route", JSONObject(w.route.json)).put("visited", JSONArray(w.visited))
        return when (op) {
            "load", "auth", "logout" -> {
                draft = null
                JSONObject().put("id", user.id).put("email", user.email)
                    .put("endpoint", BuildConfig.GUIDE_API)
                    .put("places", catalog).put("active", current()?.let(::walk) ?: JSONObject.NULL)
            }
            "journal" -> JSONObject().put("history", accounts.history(user))
                .put("stamps", JSONArray(accounts.passport(user).map { stamp ->
                    JSONObject().put("placeId", stamp.placeId)
                        .put("firstVisitedAt", Instant.ofEpochMilli(stamp.firstVisitedAt).toString())
                }))
            "plan", "suggest" -> {
                val origin = data.getJSONObject("start").coordinates()
                val route = if (op == "plan") api.preview(origin, data.getJSONArray("placeIds").strings())
                    else suggest(origin, data.getJSONArray("categorySlugs").strings(), data.getInt("timeBudgetMinutes"))
                draft = route
                JSONObject(route.json)
            }
            "start" -> {
                if (current() == null) accounts.begin(user, draft ?: throw GuideApiException("Постройте маршрут заново."))
                walk(checkNotNull(current()))
            }
            "visit" -> {
                val w = active()
                val id = data.getString("placeId")
                require(id in w.route.placeIds)
                if (data.getBoolean("visited")) accounts.mark(user, w.id, id) else accounts.undo(user, w.id, id)
                walk(active())
            }
            "finish" -> {
                accounts.finish(user, active().id)
                JSONObject.NULL
            }
            else -> throw GuideApiException("Неизвестная команда.")
        }
    }

    private fun suggest(origin: Coordinates, categories: List<String>, minutes: Int): WalkRoute {
        val candidates = api.places().filter { categories.isEmpty() || it.category.slug in categories }
            .sortedBy { kotlin.math.hypot(it.location.latitude - origin.latitude,
                (it.location.longitude - origin.longitude) * 0.54) }
        var best: WalkRoute? = null
        for (place in candidates.take(12)) {
            if (place.requiresBooking || place.visitSeconds == null || place.visitSeconds > minutes * 60) continue
            val candidate = try { api.preview(origin, best?.placeIds.orEmpty() + place.id) }
                catch (_: GuideApiException) { continue }
            if ((candidate.totalSeconds ?: Int.MAX_VALUE) <= minutes * 60) best = candidate
            if (best?.placeIds?.size == 6) break
        }
        return best ?: throw GuideApiException("Нет подходящего маршрута. Увеличьте время или измените интересы.")
    }

    private fun request(data: JSONObject): Any {
        val path = data.getString("path")
        val method = data.getString("method")
        require(BuildConfig.GUIDE_API.isNotEmpty() && path.matches(Regex("/[a-zA-Z0-9/-]+")))
        require(method in setOf("GET", "POST", "PUT"))
        val connection = URL(BuildConfig.GUIDE_API + "/api/v1" + path).openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 7000
            connection.readTimeout = 25000
            connection.requestMethod = method
            token?.let { connection.setRequestProperty("Authorization", "Bearer $it") }
            data.optJSONObject("body")?.let {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { stream -> stream.write(it.toString().toByteArray()) }
            }
            val code = connection.responseCode
            if (code !in 200..299) {
                val message = when (code) {
                    401 -> if (path == "/auth/login") "Неверная почта или пароль." else "Сессия истекла. Войдите заново."
                    409 -> if (path == "/auth/register") "Этот адрес занят. Войдите по паролю." else "Прогулка изменилась. Обновите данные."
                    422 -> "Маршрут недоступен. Измените старт, время или места."
                    429 -> "Слишком много попыток. Попробуйте позже."
                    else -> "Ошибка сервера ($code). Попробуйте ещё раз."
                }
                return JSONObject().put("error", message).put("status", code)
            }
            if (code == 204) return JSONObject.NULL
            val result = JSONTokener(connection.inputStream.bufferedReader().use { it.readText() }).nextValue()
            if (path == "/auth/login" || path == "/auth/register") {
                val session = result as JSONObject
                token = session.getString("accessToken")
                return session.getJSONObject("user")
            }
            return result
        } finally {
            if (path == "/auth/logout") token = null
            connection.disconnect()
        }
    }
}
