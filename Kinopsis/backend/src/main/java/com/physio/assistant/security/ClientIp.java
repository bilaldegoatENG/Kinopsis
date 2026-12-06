package com.physio.assistant.security;

import jakarta.servlet.http.HttpServletRequest;

/**
 * The caller's IP address for rate limiting. Behind the hosting proxy (Render) the real client is
 * the LAST entry of X-Forwarded-For, which the proxy appends; earlier entries are supplied by the
 * client and could be forged to dodge per-IP limits.
 */
public final class ClientIp {
    private ClientIp() {}

    public static String of(HttpServletRequest request) {
        if (request == null) return "unknown";
        String forwarded = request.getHeader("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) {
            String[] parts = forwarded.split(",");
            String last = parts[parts.length - 1].trim();
            if (!last.isEmpty()) return truncate(last);
        }
        return truncate(request.getRemoteAddr());
    }

    private static String truncate(String ip) {
        return ip == null ? "unknown" : ip.length() > 64 ? ip.substring(0, 64) : ip;
    }
}
