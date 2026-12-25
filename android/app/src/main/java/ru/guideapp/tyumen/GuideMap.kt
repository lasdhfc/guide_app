package ru.guideapp.tyumen

import android.content.Context
import android.net.Uri
import android.os.Bundle
import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.geometry.LatLngBounds
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.Style
import org.maplibre.android.style.sources.GeoJsonSource

class GuideMap(val view: MapView, savedState: Bundle?, onPlaceTap: (String) -> Unit) {
    private var map: MapLibreMap? = null
    private var style: Style? = null
    private var pendingStyle: String? = null
    private var places = emptyMap<String, Coordinates>()
    private var selected = emptySet<String>()
    private var userLocation: Coordinates? = null
    private var route: WalkRoute? = null
    private var manualStart: Coordinates? = null
    var onStartPick: ((Coordinates) -> Unit)? = null
    private var shouldFitRoute = true

    init {
        view.onCreate(savedState)
        view.addOnLayoutChangeListener { _, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom ->
            if (right - left != oldRight - oldLeft || bottom - top != oldBottom - oldTop) {
                shouldFitRoute = true
                view.post { fitRoute() }
            }
        }
        view.getMapAsync { renderer ->
            map = renderer
            renderer.setMinZoomPreference(10.0)
            renderer.setMaxZoomPreference(19.0)
            renderer.setLatLngBoundsForCameraTarget(LatLngBounds.Builder()
                .include(LatLng(57.04, 65.34))
                .include(LatLng(57.26, 65.79)).build())
            if (savedState == null) {
                renderer.moveCamera(CameraUpdateFactory.newLatLngZoom(LatLng(57.155, 65.533), 14.2))
            }
            renderer.addOnMapClickListener { point ->
                val pick = onStartPick
                if (pick != null) {
                    pick(Coordinates(point.latitude, point.longitude))
                    return@addOnMapClickListener true
                }
                val screenPoint = renderer.projection.toScreenLocation(point)
                val place = renderer.queryRenderedFeatures(screenPoint, "place-points").firstOrNull()
                val id = place?.getStringProperty("id")
                if (id == null) false else {
                    onPlaceTap(id)
                    true
                }
            }
            applyStyle()
        }
    }

    fun loadStyle(json: String) {
        pendingStyle = json
        applyStyle()
    }

    private fun applyStyle() {
        val renderer = map ?: return
        val json = pendingStyle ?: return
        pendingStyle = null
        renderer.setStyle(Style.Builder().fromJson(json)) { ready ->
            style = ready
            render()
        }
    }

    fun show(places: Map<String, Coordinates>, selected: Set<String>, location: Coordinates?, route: WalkRoute?, start: Coordinates?) {
        if (this.route?.json != route?.json) shouldFitRoute = true
        this.places = places
        this.selected = selected
        this.userLocation = location
        this.manualStart = start
        this.route = route
        render()
    }

    fun focus(point: Coordinates) {
        map?.animateCamera(CameraUpdateFactory.newLatLngZoom(point.latLng(), 15.6))
    }

    fun fitRoute() {
        val renderer = map ?: return
        val points = route?.points?.distinct().orEmpty()
        if (!shouldFitRoute || points.isEmpty() || !view.isShown || view.width <= 96 || view.height <= 96) return
        shouldFitRoute = false
        if (points.size == 1) {
            renderer.moveCamera(CameraUpdateFactory.newLatLngZoom(points.first().latLng(), 16.0))
        } else {
            val bounds = LatLngBounds.Builder().includes(points.map { it.latLng() }).build()
            renderer.moveCamera(CameraUpdateFactory.newLatLngBounds(bounds, 48))
        }
    }

    private fun render() {
        val mapStyle = style ?: return
        val markers = places.map { (id, location) ->
            feature(point(location), JSONObject().put("id", id).put("selected", id in selected))
        }
        mapStyle.getSourceAs<GeoJsonSource>("places")?.setGeoJson(collection(markers))
        mapStyle.getSourceAs<GeoJsonSource>("position")?.setGeoJson(collection(listOfNotNull(userLocation?.let { feature(point(it)) })))
        mapStyle.getSourceAs<GeoJsonSource>("manual-start")?.setGeoJson(collection(listOfNotNull(manualStart?.let { feature(point(it)) })))
        mapStyle.getSourceAs<GeoJsonSource>("route")?.setGeoJson(collection(listOfNotNull(route?.let { feature(it.geometry) })))
        view.post { fitRoute() }
    }

    private fun Coordinates.latLng() = LatLng(latitude, longitude)

    private fun point(location: Coordinates) = JSONObject().put("type", "Point").put("coordinates", location.asGeoJson())

    private fun feature(geometry: JSONObject, properties: JSONObject = JSONObject()) = JSONObject()
        .put("type", "Feature").put("geometry", geometry).put("properties", properties)

    private fun collection(features: List<JSONObject>) = JSONObject()
        .put("type", "FeatureCollection").put("features", JSONArray(features)).toString()

    companion object {
        fun prepareOfflineStyle(context: Context): String {
            // MapLibre 13.6.1 needs a normal file for byte-range reads from PMTiles.
            // Recreate the cached archive after an application update or cache eviction.
            val updated = context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime
            val directory = File(context.cacheDir, "offline-map").apply { mkdirs() }
            val archive = File(directory, "tyumen-$updated.pmtiles")
            if (!archive.isFile) {
                val temporary = File.createTempFile("tyumen-", ".tmp", directory)
                try {
                    context.assets.open("tyumen-map.pmtiles").use { input ->
                        temporary.outputStream().use { output -> input.copyTo(output) }
                    }
                    check(temporary.renameTo(archive)) { "Unable to save offline map" }
                } finally {
                    temporary.delete()
                }
            }
            directory.listFiles()?.filter { it != archive && it.extension == "pmtiles" }?.forEach { it.delete() }
            val json = JSONObject(context.assets.open("map-style.json").bufferedReader(Charsets.UTF_8).use { it.readText() })
            json.getJSONObject("sources").getJSONObject("city")
                .put("url", "pmtiles://${Uri.fromFile(archive)}")
            return json.toString()
        }
    }

}
