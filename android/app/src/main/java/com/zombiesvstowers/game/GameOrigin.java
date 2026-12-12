package com.zombiesvstowers.game;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/** Restricts the only native launch URL to the configured public HTTPS origin. */
final class GameOrigin {
    private GameOrigin() {}

    static String distributionChannel(String installerPackage) {
        return "com.android.vending".equals(installerPackage) ? "play" : "direct";
    }

    static String nativeLaunchUrl(String origin, int versionCode, int protocolVersion, String channel) {
        if (versionCode < 1 || versionCode > 2100000000 || protocolVersion < 0 || protocolVersion > 10000
                || !("play".equals(channel) || "direct".equals(channel))) {
            throw new IllegalArgumentException("Invalid native compatibility hint");
        }
        // Public compatibility hints only: never identity, auth, or payment proof.
        // The origin still comes exclusively from the reviewed release config.
        return launchUrl(origin) + "?zvt_native=android&zvt_native_build=" + versionCode
                + "&zvt_native_protocol=" + protocolVersion + "&zvt_native_channel=" + channel;
    }

    static String launchUrl(String origin) {
        if (origin == null || origin.isEmpty()) {
            throw new IllegalArgumentException("Game origin is not configured");
        }
        try {
            URI uri = new URI(origin);
            String host = uri.getHost();
            if (!"https".equals(uri.getScheme()) || host == null
                    || !host.equals(host.toLowerCase(Locale.ROOT))
                    || !host.matches("[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\\.[a-z]{2,}")
                    || host.contains("..") || uri.getRawUserInfo() != null
                    || (uri.getPort() != -1 && uri.getPort() != 443)
                    || !(uri.getRawPath().isEmpty() || "/".equals(uri.getRawPath()))
                    || uri.getRawQuery() != null || uri.getRawFragment() != null) {
                throw new IllegalArgumentException("Invalid game origin");
            }
            for (String label : host.split("\\.")) {
                if (label.startsWith("-") || label.endsWith("-")) {
                    throw new IllegalArgumentException("Invalid game origin");
                }
            }
            for (String reserved : new String[]{"localhost", "local", "internal", "invalid", "test", "example",
                    "example.com", "example.net", "example.org"}) {
                if (host.equals(reserved) || host.endsWith("." + reserved)) {
                    throw new IllegalArgumentException("Invalid game origin");
                }
            }
            return "https://" + host + "/";
        } catch (URISyntaxException exception) {
            throw new IllegalArgumentException("Invalid game origin");
        }
    }
}

