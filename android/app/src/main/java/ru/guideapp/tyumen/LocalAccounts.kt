package ru.guideapp.tyumen

import android.content.ContentValues
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.util.Patterns
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Locale
import java.util.UUID
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

class LocalAccounts(context: Context) : SQLiteOpenHelper(context.applicationContext, "guide.db", null, 1) {
    data class User(val id: String, val email: String)
    data class ActiveWalk(val id: String, val route: WalkRoute, val visited: Set<String>)
    data class Stamp(val placeId: String, val firstVisitedAt: Long)
    private val session = context.applicationContext.getSharedPreferences("guide-session", Context.MODE_PRIVATE)

    override fun onConfigure(db: SQLiteDatabase) { db.setForeignKeyConstraintsEnabled(true) }
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, salt BLOB NOT NULL, password_hash BLOB NOT NULL)")
        db.execSQL("CREATE TABLE walks (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), route TEXT NOT NULL, started_at INTEGER NOT NULL, completed_at INTEGER)")
        db.execSQL("CREATE UNIQUE INDEX one_active_walk ON walks(user_id) WHERE completed_at IS NULL")
        db.execSQL("CREATE TABLE visits (walk_id TEXT NOT NULL REFERENCES walks(id), place_id TEXT NOT NULL, visited_at INTEGER NOT NULL, PRIMARY KEY(walk_id, place_id))")
    }
    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

    // Empty email is reserved for the device guest and cannot pass authentication.
    fun guest(): User {
        writableDatabase.execSQL("INSERT OR IGNORE INTO users VALUES ('guest', '', X'', X'')")
        return User("guest", "")
    }

    fun history(user: User): JSONArray {
        val history = JSONArray()
        readableDatabase.rawQuery("""
            SELECT w.id, w.completed_at, w.route, GROUP_CONCAT(v.place_id)
            FROM walks w LEFT JOIN visits v ON w.id = v.walk_id
            WHERE w.user_id = ? AND w.completed_at IS NOT NULL
            GROUP BY w.id ORDER BY w.completed_at DESC
        """.trimIndent(), arrayOf(user.id)).use { cursor ->
            while (cursor.moveToNext()) {
                val route = JSONObject(cursor.getString(2))
                history.put(JSONObject().put("id", cursor.getString(0))
                    .put("completedAt", Instant.ofEpochMilli(cursor.getLong(1)).toString())
                    .put("distanceMeters", route.getInt("distanceMeters"))
                    .put("walkingTimeSeconds", route.getInt("walkingTimeSeconds"))
                    .put("stops", route.getJSONArray("orderedPlaceIds"))
                    .put("visited", JSONArray(cursor.getString(3)?.split(",").orEmpty())))
            }
        }
        return history
    }

    fun currentUser(): User? {
        val id = session.getString("id", null) ?: return null
        return readableDatabase.rawQuery("SELECT id, email FROM users WHERE id = ?", arrayOf(id)).use {
            if (it.moveToFirst()) User(it.getString(0), it.getString(1)) else null
        }
    }

    fun authenticate(rawEmail: String, password: String, register: Boolean): User {
        val email = rawEmail.trim().lowercase(Locale.ROOT)
        if (email.length > 254 || !Patterns.EMAIL_ADDRESS.matcher(email).matches()) throw GuideApiException("Введите корректную почту.")
        if (password.length > 128 || password.isEmpty()) throw GuideApiException("Введите пароль длиной до 128 символов.")
        val db = writableDatabase
        val user = if (register) {
            if (password.codePointCount(0, password.length) < 15) throw GuideApiException("Для регистрации нужен пароль от 15 символов.")
            val salt = ByteArray(16).also(SecureRandom()::nextBytes)
            val hash = hash(password, salt)
            val account = User(UUID.randomUUID().toString(), email)
            val values = ContentValues().apply { put("id", account.id); put("email", email); put("salt", salt); put("password_hash", hash) }
            if (db.insertWithOnConflict("users", null, values, SQLiteDatabase.CONFLICT_IGNORE) == -1L)
                throw GuideApiException("На этом устройстве уже есть такой аккаунт. Войдите по паролю.")
            account
        } else {
            db.rawQuery("SELECT id, salt, password_hash FROM users WHERE email = ?", arrayOf(email)).use { cursor ->
                if (!cursor.moveToFirst()) throw GuideApiException("Неверная почта или пароль.")
                if (!MessageDigest.isEqual(cursor.getBlob(2), hash(password, cursor.getBlob(1))))
                    throw GuideApiException("Неверная почта или пароль.")
                User(cursor.getString(0), email)
            }
        }
        session.edit().putString("id", user.id).commit()
        return user
    }

    fun logout() { session.edit().remove("id").commit() }

    fun begin(user: User, route: WalkRoute): String {
        val id = UUID.randomUUID().toString()
        writableDatabase.insertOrThrow("walks", null, ContentValues().apply {
            put("id", id); put("user_id", user.id); put("route", route.json); put("started_at", System.currentTimeMillis())
        })
        return id
    }

    fun activeWalk(user: User): ActiveWalk? {
        val db = readableDatabase
        return db.rawQuery("SELECT id, route FROM walks WHERE user_id = ? AND completed_at IS NULL", arrayOf(user.id)).use { walk ->
            if (!walk.moveToFirst()) null else {
                val id = walk.getString(0)
                val visited = db.rawQuery("SELECT place_id FROM visits WHERE walk_id = ?", arrayOf(id)).use { cursor ->
                    buildSet { while (cursor.moveToNext()) add(cursor.getString(0)) }
                }
                ActiveWalk(id, WalkRoute.parse(walk.getString(1)), visited)
            }
        }
    }

    fun mark(user: User, walkId: String, placeId: String) {
        writableDatabase.execSQL("INSERT OR IGNORE INTO visits(walk_id, place_id, visited_at) SELECT id, ?, ? FROM walks WHERE id = ? AND user_id = ? AND completed_at IS NULL",
            arrayOf<Any>(placeId, System.currentTimeMillis(), walkId, user.id))
    }

    fun undo(user: User, walkId: String, placeId: String) {
        writableDatabase.execSQL("DELETE FROM visits WHERE walk_id = ? AND place_id = ? AND EXISTS (SELECT 1 FROM walks WHERE id = ? AND user_id = ? AND completed_at IS NULL)",
            arrayOf(walkId, placeId, walkId, user.id))
    }

    fun finish(user: User, walkId: String) {
        writableDatabase.execSQL("UPDATE walks SET completed_at = ? WHERE id = ? AND user_id = ? AND completed_at IS NULL",
            arrayOf<Any>(System.currentTimeMillis(), walkId, user.id))
    }

    fun passport(user: User): List<Stamp> = readableDatabase.rawQuery("""
        SELECT v.place_id, MIN(v.visited_at) FROM visits v JOIN walks w ON w.id = v.walk_id
        WHERE w.user_id = ? GROUP BY v.place_id ORDER BY MIN(v.visited_at) DESC
    """.trimIndent(), arrayOf(user.id)).use { cursor ->
        buildList { while (cursor.moveToNext()) add(Stamp(cursor.getString(0), cursor.getLong(1))) }
    }

    private fun hash(password: String, salt: ByteArray): ByteArray {
        val spec = PBEKeySpec(password.toCharArray(), salt, 600_000, 256)
        return try { SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded }
        finally { spec.clearPassword() }
    }
}
