package com.zombiesvstowers.game;

import android.content.Context;
import android.content.ContentResolver;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.util.AtomicFile;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.net.ssl.HttpsURLConnection;

/** Independent public-art cache. It never reads browser cookies, account data or game saves. */
final class StartupArtworkStore {
    private static final Object CACHE_LOCK = new Object();
    private static final AtomicBoolean REFRESHING = new AtomicBoolean();
    private static final ExecutorService DOWNLOADS = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "zvt-startup-artwork");
        thread.setDaemon(true);
        return thread;
    });
    private final Context context;
    private final String origin;
    private final AtomicFile cache;
    private final SharedPreferences preferences;

    static final class Artwork {
        final byte[] bytes;
        final Bitmap bitmap;

        Artwork(byte[] bytes, Bitmap bitmap) {
            this.bytes = bytes;
            this.bitmap = bitmap;
        }
    }

    StartupArtworkStore(Context context, String origin) {
        this.context = context.getApplicationContext();
        this.origin = GameOrigin.launchUrl(origin);
        cache = new AtomicFile(new File(this.context.getNoBackupFilesDir(), "startup-artwork-v1"));
        preferences = this.context.getSharedPreferences("startup-artwork-refresh", Context.MODE_PRIVATE);
    }

    Artwork currentArtwork() {
        StartupArtworkPolicy.Cached cached = readCached();
        if (cached != null) {
            Bitmap bitmap = decode(cached.image);
            if (bitmap != null) return new Artwork(cached.image, bitmap);
        }
        // The original prepared cover is part of both APK and AAB; a first launch needs no download.
        // The documented android.resource scheme reads this compiled image without re-encoding.
        Uri resource = new Uri.Builder().scheme(ContentResolver.SCHEME_ANDROID_RESOURCE)
                .authority(context.getPackageName()).appendPath(String.valueOf(R.drawable.startup_cover)).build();
        try (InputStream input = context.getContentResolver().openInputStream(resource)) {
            if (input == null) throw new IOException("Bundled startup image is unavailable");
            byte[] bytes = StartupArtworkPolicy.readBounded(input, -1, StartupArtworkPolicy.MAX_IMAGE_BYTES);
            Bitmap bitmap = decode(bytes);
            return bitmap == null ? null : new Artwork(bytes, bitmap);
        } catch (IOException | RuntimeException ignored) {
            return null; // The XML layout still retains its bundled drawable.
        }
    }

    void refreshInBackground() {
        long now = System.currentTimeMillis();
        if (!StartupArtworkPolicy.shouldRefresh(now, preferences.getLong("last-attempt", 0))
                || !REFRESHING.compareAndSet(false, true)) return;
        // Record failed attempts too: repeated launches must not hammer the public endpoint.
        preferences.edit().putLong("last-attempt", now).apply();
        DOWNLOADS.execute(() -> {
            try {
                long deadline = System.nanoTime() + 10_000_000_000L;
                byte[] metadata = download(StartupArtworkPolicy.manifestUrl(origin),
                        StartupArtworkPolicy.MAX_MANIFEST_BYTES, "application/json", deadline);
                StartupArtworkPolicy.Descriptor descriptor = parseDescriptor(metadata);
                StartupArtworkPolicy.Cached previous = readCached();
                byte[] image = previous != null && StartupArtworkPolicy.matches(descriptor, previous.image)
                        ? previous.image : download(StartupArtworkPolicy.imageUrl(origin, descriptor),
                        StartupArtworkPolicy.MAX_IMAGE_BYTES, "image/webp", deadline);
                if (!StartupArtworkPolicy.matches(descriptor, image)) throw new IOException("Startup image integrity mismatch");
                Bitmap checked = decode(image);
                if (checked == null) throw new IOException("Unsupported startup image dimensions or encoding");
                checked.recycle();
                writeCached(new StartupArtworkPolicy.Cached(origin, descriptor, now, image));
            } catch (IOException | JSONException | RuntimeException ignored) {
                // Keep the last verified cache. Artwork never blocks browser startup or authentication.
            } finally {
                REFRESHING.set(false);
            }
        });
    }

    private StartupArtworkPolicy.Cached readCached() {
        synchronized (CACHE_LOCK) {
            try (InputStream input = cache.openRead()) {
                return StartupArtworkPolicy.readCache(input, origin);
            } catch (IOException | RuntimeException ignored) {
                return null;
            }
        }
    }

    private void writeCached(StartupArtworkPolicy.Cached value) throws IOException {
        synchronized (CACHE_LOCK) {
            FileOutputStream output = null;
            try {
                output = cache.startWrite();
                StartupArtworkPolicy.writeCache(output, value);
                cache.finishWrite(output);
            } catch (IOException | RuntimeException exception) {
                if (output != null) cache.failWrite(output);
                throw exception;
            }
        }
    }

    private static Bitmap decode(byte[] bytes) {
        if (bytes == null || bytes.length > StartupArtworkPolicy.MAX_IMAGE_BYTES) return null;
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
        if (bounds.outWidth != 720 || bounds.outHeight != 378 || !"image/webp".equals(bounds.outMimeType)) return null;
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inPreferredConfig = Bitmap.Config.ARGB_8888;
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
    }

    private static StartupArtworkPolicy.Descriptor parseDescriptor(byte[] bytes) throws JSONException {
        JSONObject metadata = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
        StartupArtworkPolicy.validateManifestFields(keys(metadata));
        JSONObject cover = metadata.getJSONObject("cover");
        StartupArtworkPolicy.validateCoverFields(keys(cover));
        return new StartupArtworkPolicy.Descriptor(integer(metadata, "schema"), string(metadata, "theme"),
                string(metadata, "assetVersion"), string(cover, "url"), string(cover, "sha256"),
                integer(cover, "bytes"), integer(cover, "width"), integer(cover, "height"));
    }

    private static Set<String> keys(JSONObject object) {
        Set<String> keys = new HashSet<>();
        Iterator<String> actual = object.keys();
        while (actual.hasNext()) keys.add(actual.next());
        return keys;
    }

    private static String string(JSONObject object, String key) throws JSONException {
        Object value = object.get(key);
        if (!(value instanceof String)) throw new JSONException("Startup metadata must use a string");
        return (String) value;
    }

    private static int integer(JSONObject object, String key) throws JSONException {
        Object value = object.get(key);
        if (!(value instanceof Integer) && !(value instanceof Long)) throw new JSONException("Startup metadata must use an integer");
        long number = ((Number) value).longValue();
        if (number < 0 || number > Integer.MAX_VALUE) throw new JSONException("Startup metadata integer is out of range");
        return (int) number;
    }

    private static int timeout(long deadline) throws IOException {
        long remaining = (deadline - System.nanoTime()) / 1_000_000;
        if (remaining <= 0) throw new IOException("Startup artwork request timed out");
        return (int) Math.max(1, Math.min(3000, remaining));
    }

    private static byte[] download(String address, int limit, String type, long deadline) throws IOException {
        // Callers construct addresses only from the compiled HTTPS origin and exact policy paths.
        HttpsURLConnection connection = (HttpsURLConnection) new URL(address).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(timeout(deadline));
            connection.setReadTimeout(timeout(deadline));
            connection.setRequestMethod("GET");
            connection.setRequestProperty("Accept", type);
            connection.setRequestProperty("Accept-Encoding", "identity");
            connection.setRequestProperty("Cookie", "");
            int status = connection.getResponseCode();
            String contentType = connection.getContentType();
            if (status != 200 || connection.getHeaderField("Location") != null || contentType == null
                    || !type.equalsIgnoreCase(contentType.split(";", 2)[0].trim())) {
                throw new IOException("Unexpected startup artwork response");
            }
            String encoding = connection.getContentEncoding();
            if (encoding != null && !encoding.equalsIgnoreCase("identity")) throw new IOException("Unexpected startup artwork encoding");
            long declared = -1;
            String length = connection.getHeaderField("Content-Length");
            if (length != null) {
                if (!length.matches("[0-9]{1,9}")) throw new IOException("Invalid startup artwork length");
                declared = Long.parseLong(length);
            }
            try (InputStream input = new FilterInputStream(connection.getInputStream()) {
                @Override
                public int read(byte[] buffer, int offset, int count) throws IOException {
                    connection.setReadTimeout(timeout(deadline));
                    return super.read(buffer, offset, count);
                }
            }) {
                return StartupArtworkPolicy.readBounded(input, declared, limit);
            }
        } finally {
            connection.disconnect();
        }
    }
}
