import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.dataformat.yaml.YAMLFactory;
import com.graphhopper.GraphHopper;
import com.graphhopper.GraphHopperConfig;
import com.graphhopper.util.FetchMode;
import com.graphhopper.util.PMap;
import java.io.*;
import java.nio.file.*;
import java.util.*;

// Run from backend/ with the GraphHopper 11.1 jar on the classpath.
// Export foot-accessible segments and the profile's directed costs for Android.
public class ExportFootGraph {
    record Node(double lat, double lon) {}
    record Segment(int from, int to, float meters, float forwardSeconds, float forwardWeight,
                   float reverseSeconds, float reverseWeight) {}

    public static void main(String[] args) throws Exception {
        var mapper = new ObjectMapper(new YAMLFactory());
        var config = mapper.treeToValue(mapper.readTree(new File("routing/graphhopper.yml")).get("graphhopper"), GraphHopperConfig.class);
        var hopper = new GraphHopper().init(config).setAllowWrites(false);
        if (!hopper.load()) throw new IOException("GraphHopper graph must be imported first");
        try {
            var graph = hopper.getBaseGraph();
            var weighting = hopper.createWeighting(hopper.getProfile("foot"), new PMap());
            var nodes = new ArrayList<Node>();
            var segments = new ArrayList<Segment>();
            var towerIds = new HashMap<Integer, Integer>();
            var edges = graph.getAllEdges();
            var subnetwork = hopper.getEncodingManager().getBooleanEncodedValue("foot_subnetwork");
            while (edges.next()) {
                if (edges.get(subnetwork)) continue;
                double f = weighting.calcEdgeWeight(edges, false);
                double r = weighting.calcEdgeWeight(edges, true);
                if (!Double.isFinite(f) && !Double.isFinite(r)) continue;
                var geometry = edges.fetchWayGeometry(FetchMode.ALL);
                int size = geometry.size();
                if (size < 2) continue;
                if (!inside(geometry.getLat(0), geometry.getLon(0)) || !inside(geometry.getLat(size - 1), geometry.getLon(size - 1))) continue;
                var points = new Node[size];
                var lengths = new double[size - 1];
                double total = 0;
                for (int i = 0; i < size; i++) {
                    points[i] = new Node(geometry.getLat(i), geometry.getLon(i));
                    if (i > 0) { lengths[i - 1] = length(points[i - 1], points[i]); total += lengths[i - 1]; }
                }
                double fTime = Double.isFinite(f) ? weighting.calcEdgeMillis(edges, false) / 1000.0 : -1;
                double rTime = Double.isFinite(r) ? weighting.calcEdgeMillis(edges, true) / 1000.0 : -1;
                int from = tower(towerIds, nodes, edges.getBaseNode(), points[0]);
                for (int i = 1; i < size; i++) {
                    int to = i == size - 1 ? tower(towerIds, nodes, edges.getAdjNode(), points[i]) : add(nodes, points[i]);
                    double part = total > 0 ? lengths[i - 1] / total : 1.0 / (size - 1);
                    if (from != to) segments.add(new Segment(from, to, (float)(edges.getDistance() * part),
                            scaled(fTime, part), scaled(f, part), scaled(rTime, part), scaled(r, part)));
                    from = to;
                }
            }
            try (var out = new DataOutputStream(new BufferedOutputStream(Files.newOutputStream(Path.of(args[0]))))) {
                out.writeInt(0x47554944); out.writeInt(1); out.writeInt(nodes.size()); out.writeInt(segments.size());
                for (var n : nodes) { out.writeInt((int)Math.round(n.lat() * 1e7)); out.writeInt((int)Math.round(n.lon() * 1e7)); }
                for (var s : segments) {
                    out.writeInt(s.from()); out.writeInt(s.to()); out.writeFloat(s.meters());
                    out.writeFloat(s.forwardSeconds()); out.writeFloat(s.forwardWeight());
                    out.writeFloat(s.reverseSeconds()); out.writeFloat(s.reverseWeight());
                }
            }
            System.out.printf("Exported %d nodes, %d segments%n", nodes.size(), segments.size());
        } finally { hopper.close(); }
    }
    static boolean inside(double lat, double lon) { return lat >= 57.02 && lat <= 57.25 && lon >= 65.35 && lon <= 65.78; }
    static int add(List<Node> nodes, Node point) { nodes.add(point); return nodes.size() - 1; }
    static int tower(Map<Integer, Integer> ids, List<Node> nodes, int id, Node point) {
        return ids.computeIfAbsent(id, unused -> add(nodes, point));
    }
    static float scaled(double value, double part) { return Double.isFinite(value) && value >= 0 ? (float)(value * part) : -1; }
    static double length(Node a, Node b) {
        double dy = Math.toRadians(b.lat() - a.lat());
        double dx = Math.toRadians(b.lon() - a.lon()) * Math.cos(Math.toRadians((a.lat() + b.lat()) / 2));
        return Math.hypot(dx, dy) * 6371000;
    }
}
