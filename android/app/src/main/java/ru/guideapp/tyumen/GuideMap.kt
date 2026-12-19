package ru.guideapp.tyumen

import android.os.Bundle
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
    private var places = emptyList<Place>()
    private var selected = emptySet<String>()
    private var userLocation: Coordinates? = null
    private var route: WalkRoute? = null
    private var manualStart: Coordinates? = null
    var onStartPick: ((Coordinates) -> Unit)? = null
    private var shouldFitRoute = true

    init {
        view.onCreate(savedState)
        view.getMapAsync { renderer ->
            map = renderer
            if (savedState == null) {
                renderer.moveCamera(CameraUpdateFactory.newLatLngZoom(LatLng(57.155, 65.533), 13.5))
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
            renderer.setStyle(Style.Builder().fromUri("asset://map-style.json")) { ready ->
                style = ready
                render()
            }
        }
    }

    fun show(places: List<Place>, selected: Set<String>, location: Coordinates?, route: WalkRoute?, start: Coordinates?) {
        if (this.route !== route) shouldFitRoute = true
        this.places = places
        this.selected = selected
        this.userLocation = location
        this.manualStart = start
        this.route = route
        render()
    }

    fun fitRoute() {
        val renderer = map ?: return
        val points = route?.points?.distinct().orEmpty()
        if (!shouldFitRoute || points.isEmpty() || !view.isShown || view.width == 0) return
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
        val markers = places.map { place ->
            feature(point(place.location), JSONObject().put("id", place.id).put("selected", place.id in selected))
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
}
