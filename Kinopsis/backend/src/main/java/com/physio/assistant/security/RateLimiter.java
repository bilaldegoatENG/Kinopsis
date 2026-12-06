package com.physio.assistant.security;

import java.time.Duration;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Sliding-window counter per key (a username, an IP address, ...), kept in memory.
 *
 * In memory is enough for the current deployment (one backend instance). With several instances
 * each would count separately, so the effective limit would multiply; the database-side limits
 * on recovery codes (attempts per code, codes per user) still hold in that case.
 */
public class RateLimiter {

    private static final int MAX_KEYS = 50_000;

    private final int maxEvents;
    private final long windowMillis;
    private final Map<String, Deque<Long>> events = new ConcurrentHashMap<>();

    public RateLimiter(int maxEvents, Duration window) {
        this.maxEvents = maxEvents;
        this.windowMillis = window.toMillis();
    }

    /** True while the key has fewer than maxEvents events in the window (does not record one). */
    public boolean allowed(String key) {
        Deque<Long> q = events.get(key);
        if (q == null) return true;
        synchronized (q) {
            prune(q, System.currentTimeMillis());
            return q.size() < maxEvents;
        }
    }

    /** Records an event for the key. */
    public void record(String key) {
        if (events.size() > MAX_KEYS) cleanup();
        Deque<Long> q = events.computeIfAbsent(key, k -> new ArrayDeque<>());
        synchronized (q) {
            long now = System.currentTimeMillis();
            prune(q, now);
            q.addLast(now);
        }
    }

    /** Records an event and returns whether it was within the limit. */
    public boolean tryAcquire(String key) {
        Deque<Long> q = events.computeIfAbsent(key, k -> new ArrayDeque<>());
        synchronized (q) {
            long now = System.currentTimeMillis();
            prune(q, now);
            if (q.size() >= maxEvents) return false;
            q.addLast(now);
            return true;
        }
    }

    /** Milliseconds since the newest event for the key, or Long.MAX_VALUE if none. */
    public long millisSinceLast(String key) {
        Deque<Long> q = events.get(key);
        if (q == null) return Long.MAX_VALUE;
        synchronized (q) {
            Long last = q.peekLast();
            return last == null ? Long.MAX_VALUE : System.currentTimeMillis() - last;
        }
    }

    public void reset(String key) {
        events.remove(key);
    }

    private void prune(Deque<Long> q, long now) {
        while (!q.isEmpty() && now - q.peekFirst() > windowMillis) q.pollFirst();
    }

    private void cleanup() {
        long now = System.currentTimeMillis();
        for (Iterator<Map.Entry<String, Deque<Long>>> it = events.entrySet().iterator(); it.hasNext(); ) {
            Deque<Long> q = it.next().getValue();
            synchronized (q) {
                prune(q, now);
                if (q.isEmpty()) it.remove();
            }
        }
    }
}
