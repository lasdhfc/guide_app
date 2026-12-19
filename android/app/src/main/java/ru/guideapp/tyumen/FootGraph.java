package ru.guideapp.tyumen;

import java.io.*;
import java.util.*;

/** A compact, directed street graph exported from the GraphHopper foot profile. */
public final class FootGraph {
    private final int[] latitude, longitude, head, next, destination;
    private final float[] meters, seconds, weight;
    private int arcCount;

    public FootGraph(InputStream source) throws IOException {
        try (var in = new DataInputStream(new BufferedInputStream(source))) {
            if (in.readInt() != 0x47554944 || in.readInt() != 1) throw new IOException("Unsupported graph");
            int nodes = in.readInt(), segments = in.readInt();
            latitude = new int[nodes]; longitude = new int[nodes]; head = new int[nodes];
            Arrays.fill(head, -1);
            next = new int[segments * 2]; destination = new int[segments * 2];
            meters = new float[segments * 2]; seconds = new float[segments * 2]; weight = new float[segments * 2];
            for (int i = 0; i < nodes; i++) { latitude[i] = in.readInt(); longitude[i] = in.readInt(); }
            for (int i = 0; i < segments; i++) {
                int from = in.readInt(), to = in.readInt(); float distance = in.readFloat();
                float forward = in.readFloat(), fw = in.readFloat(), reverse = in.readFloat(), rw = in.readFloat();
                if (fw >= 0) add(from, to, distance, forward, fw);
                if (rw >= 0) add(to, from, distance, reverse, rw);
            }
        }
    }

    private void add(int from, int to, float distance, float time, float cost) {
        destination[arcCount] = to; meters[arcCount] = distance; seconds[arcCount] = time; weight[arcCount] = cost;
        next[arcCount] = head[from]; head[from] = arcCount++;
    }
    public double latitude(int node) { return latitude[node] / 1e7; }
    public double longitude(int node) { return longitude[node] / 1e7; }

    /** Snap to the closest exported road geometry vertex within 700 metres. */
    public int snap(double lat, double lon) {
        double best = 700 * 700;
        int result = -1;
        double xScale = 111320 * Math.cos(Math.toRadians(lat));
        for (int i = 0; i < latitude.length; i++) {
            double dy = (latitude(i) - lat) * 111320, dx = (longitude(i) - lon) * xScale;
            double distance = dx * dx + dy * dy;
            if (distance < best) { best = distance; result = i; }
        }
        return result;
    }

    public record Leg(double distance, double seconds, int[] nodes) {}
    private record Entry(int node, double cost) {}

    /** One search from each start to every requested destination. */
    public Leg[] routes(int start, int[] targets) {
        var best = new double[latitude.length]; Arrays.fill(best, Double.POSITIVE_INFINITY);
        var previous = new int[latitude.length]; Arrays.fill(previous, -1);
        var previousArc = new int[latitude.length];
        var pending = new HashSet<Integer>();
        for (int target : targets) if (target >= 0) pending.add(target);
        var queue = new PriorityQueue<Entry>(Comparator.comparingDouble(Entry::cost));
        best[start] = 0; queue.add(new Entry(start, 0));
        while (!queue.isEmpty() && !pending.isEmpty()) {
            if (Thread.currentThread().isInterrupted()) throw new java.util.concurrent.CancellationException();
            var entry = queue.poll();
            int from = entry.node();
            if (entry.cost() != best[from]) continue;
            pending.remove(from);
            for (int arc = head[from]; arc >= 0; arc = next[arc]) {
                int to = destination[arc]; double cost = best[from] + weight[arc];
                if (cost < best[to]) {
                    best[to] = cost; previous[to] = from; previousArc[to] = arc; queue.add(new Entry(to, cost));
                }
            }
        }
        var result = new Leg[targets.length];
        for (int i = 0; i < targets.length; i++) {
            int target = targets[i];
            if (target < 0 || !Double.isFinite(best[target])) continue;
            double distance = 0, time = 0; int size = 1;
            for (int node = target; node != start; node = previous[node]) {
                int arc = previousArc[node]; distance += meters[arc]; time += seconds[arc]; size++;
            }
            int[] path = new int[size]; int node = target;
            for (int j = size - 1; j >= 0; j--) { path[j] = node; node = previous[node]; }
            result[i] = new Leg(distance, time, path);
        }
        return result;
    }
}
