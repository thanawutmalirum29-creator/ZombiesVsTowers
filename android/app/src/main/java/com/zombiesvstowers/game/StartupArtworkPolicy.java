package com.zombiesvstowers.game;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/** Public image data only. None of these fields can change the browser launch URL. */
final class StartupArtworkPolicy {
    static final int MAX_MANIFEST_BYTES = 16 * 1024;
    static final int MAX_IMAGE_BYTES = 256 * 1024;
    static final int MAX_CACHE_BYTES = MAX_IMAGE_BYTES + 2048;
    static final long REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000L;
    private static final long DAY_MS = 24 * 60 * 60 * 1000L;
    private static final long BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000L;
    private static final int CACHE_MAGIC = 0x5a565431;
    private static final Set<String> THEMES = new HashSet<>(Arrays.asList(
            "default", "christmas", "lunar-new-year", "songkran", "halloween", "loy-krathong"));
    private static final Set<String> MANIFEST_FIELDS = new HashSet<>(Arrays.asList(
            "schema", "theme", "assetVersion", "cover", "favicon", "touchIcon", "webManifest", "shareImage"));
    private static final Set<String> COVER_FIELDS = new HashSet<>(Arrays.asList("url", "sha256", "bytes", "width", "height"));

    private StartupArtworkPolicy() {}

    static void validateManifestFields(Set<String> fields) {
        if (fields == null || !MANIFEST_FIELDS.containsAll(fields)
                || !fields.containsAll(Arrays.asList("schema", "theme", "assetVersion", "cover"))) {
            throw new IllegalArgumentException("Unknown or incomplete startup metadata fields");
        }
    }

    static void validateCoverFields(Set<String> fields) {
        if (!COVER_FIELDS.equals(fields)) throw new IllegalArgumentException("Unknown or incomplete startup cover fields");
    }

    static final class Descriptor {
        final String theme;
        final String assetVersion;
        final String url;
        final String sha256;
        final int bytes;
        final int width;
        final int height;

        Descriptor(int schema, String theme, String assetVersion, String url, String sha256,
                   int bytes, int width, int height) {
            if (schema != 1 || !THEMES.contains(theme) || assetVersion == null
                    || !assetVersion.matches("[A-Za-z0-9._-]{1,80}")
                    || sha256 == null || !sha256.matches("[a-f0-9]{64}")
                    || bytes < 12 || bytes > MAX_IMAGE_BYTES || width != 720 || height != 378) {
                throw new IllegalArgumentException("Invalid public startup artwork descriptor");
            }
            String path = "default".equals(theme) ? "/assets/content-loader/outpost-strip.webp"
                    : "/assets/content-loader/festivals/" + theme + ".webp";
            if (!(path + "?v=" + sha256).equals(url)) {
                throw new IllegalArgumentException("Startup artwork must use the fixed versioned theme path");
            }
            this.theme = theme;
            this.assetVersion = assetVersion;
            this.url = url;
            this.sha256 = sha256;
            this.bytes = bytes;
            this.width = width;
            this.height = height;
        }
    }

    static final class Cached {
        final String origin;
        final Descriptor descriptor;
        final long checkedAt;
        final byte[] image;

        Cached(String origin, Descriptor descriptor, long checkedAt, byte[] image) {
            this.origin = GameOrigin.launchUrl(origin);
            if (this.origin.length() > 256 || checkedAt <= 0 || descriptor == null || !matches(descriptor, image)) {
                throw new IllegalArgumentException("Invalid cached startup artwork");
            }
            this.descriptor = descriptor;
            this.checkedAt = checkedAt;
            this.image = image;
        }
    }

    static String manifestUrl(String origin) {
        return GameOrigin.launchUrl(origin) + "startup.json";
    }

    static String imageUrl(String origin, Descriptor descriptor) {
        return GameOrigin.launchUrl(origin) + descriptor.url.substring(1);
    }

    static boolean shouldRefresh(long now, long lastAttempt) {
        if (now <= 0 || lastAttempt <= 0 || now < lastAttempt || now - lastAttempt >= REFRESH_INTERVAL_MS) return true;
        // Offset arithmetic avoids device time-zone settings and overflow from adding to an epoch.
        return bangkokDay(now) != bangkokDay(lastAttempt);
    }

    private static long bangkokDay(long time) {
        return time / DAY_MS + ((time % DAY_MS) + BANGKOK_OFFSET_MS) / DAY_MS;
    }

    static String sha256(byte[] bytes) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(bytes);
            StringBuilder value = new StringBuilder(64);
            final char[] hex = "0123456789abcdef".toCharArray();
            for (byte item : digest) {
                value.append(hex[(item & 0xff) >>> 4]);
                value.append(hex[item & 0x0f]);
            }
            return value.toString();
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is unavailable", exception);
        }
    }

    static boolean matches(Descriptor descriptor, byte[] bytes) {
        if (descriptor == null || bytes == null || bytes.length != descriptor.bytes || bytes.length < 12
                || bytes.length > MAX_IMAGE_BYTES || bytes[0] != 'R' || bytes[1] != 'I'
                || bytes[2] != 'F' || bytes[3] != 'F' || bytes[8] != 'W' || bytes[9] != 'E'
                || bytes[10] != 'B' || bytes[11] != 'P') return false;
        long riffBytes = (bytes[4] & 0xffL) | ((bytes[5] & 0xffL) << 8)
                | ((bytes[6] & 0xffL) << 16) | ((bytes[7] & 0xffL) << 24);
        return riffBytes + 8 == bytes.length && descriptor.sha256.equals(sha256(bytes));
    }

    static byte[] readBounded(InputStream input, long declaredBytes, int limit) throws IOException {
        if (declaredBytes < -1 || declaredBytes > limit || limit < 0 || limit > MAX_CACHE_BYTES) {
            throw new IOException("Startup payload exceeds its size limit");
        }
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int read;
        while ((read = input.read(buffer)) != -1) {
            if (output.size() > limit - read) throw new IOException("Startup payload exceeds its size limit");
            output.write(buffer, 0, read);
        }
        if (declaredBytes >= 0 && declaredBytes != output.size()) throw new IOException("Startup payload length mismatch");
        return output.toByteArray();
    }

    static void writeCache(OutputStream output, Cached cached) throws IOException {
        // One atomic container keeps metadata and verified pixels from different downloads apart.
        DataOutputStream data = new DataOutputStream(output);
        data.writeInt(CACHE_MAGIC);
        data.writeUTF(cached.origin);
        data.writeUTF(cached.descriptor.theme);
        data.writeUTF(cached.descriptor.assetVersion);
        data.writeUTF(cached.descriptor.url);
        data.writeUTF(cached.descriptor.sha256);
        data.writeInt(cached.descriptor.bytes);
        data.writeInt(cached.descriptor.width);
        data.writeInt(cached.descriptor.height);
        data.writeLong(cached.checkedAt);
        data.write(cached.image);
        data.flush();
    }

    static Cached readCache(InputStream input, String expectedOrigin) throws IOException {
        byte[] bytes = readBounded(input, -1, MAX_CACHE_BYTES);
        DataInputStream data = new DataInputStream(new ByteArrayInputStream(bytes));
        if (data.readInt() != CACHE_MAGIC) throw new IOException("Unknown startup cache version");
        String origin = data.readUTF();
        if (!GameOrigin.launchUrl(expectedOrigin).equals(origin)) throw new IOException("Startup cache belongs to another origin");
        try {
            Descriptor descriptor = new Descriptor(1, data.readUTF(), data.readUTF(), data.readUTF(),
                    data.readUTF(), data.readInt(), data.readInt(), data.readInt());
            long checkedAt = data.readLong();
            if (data.available() != descriptor.bytes) throw new IOException("Incomplete startup cache");
            byte[] image = new byte[descriptor.bytes];
            data.readFully(image);
            return new Cached(origin, descriptor, checkedAt, image);
        } catch (IllegalArgumentException exception) {
            throw new IOException("Invalid startup cache", exception);
        }
    }
}
