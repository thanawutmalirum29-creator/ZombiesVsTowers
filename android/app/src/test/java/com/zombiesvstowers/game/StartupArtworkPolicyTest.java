package com.zombiesvstowers.game;

import org.junit.BeforeClass;
import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Arrays;
import java.util.HashSet;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.*;

public class StartupArtworkPolicyTest {
    private static final String ORIGIN = "https://zombiesvstowers.thanawutmalirum29.workers.dev";
    private static final String DEFAULT_HASH = "0eadb9b9962ef852f9cb203009d8db91e825f866ae52073882d0b0cb99a1317c";
    private static byte[] image;

    @BeforeClass
    public static void loadUnmodifiedBundledCover() throws Exception {
        Path app = Path.of(System.getProperty("zvt.androidAppDir"));
        image = Files.readAllBytes(app.resolve("src/main/res/drawable-nodpi/startup_cover.webp"));
        assertArrayEquals(Files.readAllBytes(app.getParent().getParent().resolve("assets/content-loader/outpost-strip.webp")), image);
        assertEquals(DEFAULT_HASH, StartupArtworkPolicy.sha256(image));
    }

    private StartupArtworkPolicy.Descriptor descriptor(String theme) {
        String path = theme.equals("default") ? "/assets/content-loader/outpost-strip.webp"
                : "/assets/content-loader/festivals/" + theme + ".webp";
        return new StartupArtworkPolicy.Descriptor(1, theme, "fixture-v1", path + "?v=" + DEFAULT_HASH,
                DEFAULT_HASH, image.length, 720, 378);
    }

    @Test
    public void actualPublishedMetadataAndAllSixArtFilesPassTheNativeContract() throws Exception {
        Path root = Path.of(System.getProperty("zvt.androidAppDir")).getParent().getParent();
        String script = """
                import {startupMetadata} from './assets/content-loader/startupAssets.js';
                for (const theme of ['default','christmas','lunar-new-year','songkran','halloween','loy-krathong']) {
                  const m = startupMetadata(theme), c = m.cover;
                  if (![m.schema,c.bytes,c.width,c.height].every(Number.isSafeInteger)) throw Error('Integer contract changed');
                  console.log([Object.keys(m).sort().join(','),Object.keys(c).sort().join(','),m.schema,m.theme,
                    m.assetVersion,c.url,c.sha256,c.bytes,c.width,c.height].join('\\t'));
                }
                """;
        Process process = new ProcessBuilder("node", "--input-type=module", "-e", script)
                .directory(root.toFile()).redirectErrorStream(true).start();
        if (!process.waitFor(20, TimeUnit.SECONDS)) {
            process.destroyForcibly(); fail("Public startup metadata fixture timed out");
        }
        String output = new String(process.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8).trim();
        assertEquals(output, 0, process.exitValue());
        String[] rows = output.split("\\R");
        assertEquals(6, rows.length);
        for (String row : rows) {
            String[] values = row.split("\\t", -1);
            assertEquals(10, values.length);
            StartupArtworkPolicy.validateManifestFields(new HashSet<>(Arrays.asList(values[0].split(","))));
            StartupArtworkPolicy.validateCoverFields(new HashSet<>(Arrays.asList(values[1].split(","))));
            StartupArtworkPolicy.Descriptor descriptor = new StartupArtworkPolicy.Descriptor(Integer.parseInt(values[2]),
                    values[3], values[4], values[5], values[6], Integer.parseInt(values[7]), Integer.parseInt(values[8]), Integer.parseInt(values[9]));
            byte[] actualImage = Files.readAllBytes(root.resolve(descriptor.url.substring(1).split("\\?", 2)[0]));
            assertTrue(descriptor.theme, StartupArtworkPolicy.matches(descriptor, actualImage));
        }
        assertThrows(IllegalArgumentException.class, () -> StartupArtworkPolicy.validateManifestFields(
                new HashSet<>(Arrays.asList("schema", "theme", "assetVersion", "cover", "launchUrl"))));
        assertThrows(IllegalArgumentException.class, () -> StartupArtworkPolicy.validateCoverFields(
                new HashSet<>(Arrays.asList("url", "sha256", "bytes", "width", "height", "script"))));
    }

    @Test
    public void acceptsExactlyTheSixKnownVersionedPathsAndCompiledHttpsOrigin() {
        for (String theme : new String[]{"default", "christmas", "lunar-new-year", "songkran", "halloween", "loy-krathong"}) {
            StartupArtworkPolicy.Descriptor metadata = descriptor(theme);
            assertEquals(ORIGIN + metadata.url, StartupArtworkPolicy.imageUrl(ORIGIN, metadata));
        }
        assertEquals(ORIGIN + "/startup.json", StartupArtworkPolicy.manifestUrl(ORIGIN));
        assertThrows(IllegalArgumentException.class, () -> StartupArtworkPolicy.manifestUrl("http://game.owner.net"));
        assertThrows(IllegalArgumentException.class, () -> StartupArtworkPolicy.manifestUrl(ORIGIN + "/account"));
        assertThrows(IllegalArgumentException.class, () -> StartupArtworkPolicy.manifestUrl(ORIGIN + "?redirect=evil"));
    }

    @Test
    public void refusesExternalEncodedTraversalUnversionedOrExtraQueryPaths() {
        for (String url : new String[]{
                "https://other.owner.net/assets/content-loader/outpost-strip.webp?v=" + DEFAULT_HASH,
                "//other.owner.net/assets/content-loader/outpost-strip.webp?v=" + DEFAULT_HASH,
                "/assets/content-loader/outpost-strip.webp",
                "/assets/content-loader/outpost-strip.webp?v=" + DEFAULT_HASH.substring(0, 12),
                "/assets/content-loader/outpost-strip.webp?v=" + DEFAULT_HASH + "&account=1",
                "/assets/content-loader/outpost-strip.webp?v=" + DEFAULT_HASH + "#fragment",
                "/assets/content-loader/%2e%2e/private.webp?v=" + DEFAULT_HASH,
                "/assets/content-loader/../outpost-strip.webp?v=" + DEFAULT_HASH,
                "/assets/content-loader/festivals/christmas.webp?v=" + DEFAULT_HASH,
                "file:///private/cover.webp", "javascript:alert(1)", null}) {
            assertThrows(IllegalArgumentException.class, () -> new StartupArtworkPolicy.Descriptor(
                    1, "default", "fixture-v1", url, DEFAULT_HASH, image.length, 720, 378));
        }
    }

    @Test
    public void refusesUnknownThemeVersionInvalidDigestLengthAndDecodeDimensions() {
        String url = descriptor("default").url;
        for (String theme : new String[]{"new-theme", "../christmas", "Christmas", "", null})
            assertThrows(IllegalArgumentException.class, () -> new StartupArtworkPolicy.Descriptor(1, theme, "fixture-v1", url, DEFAULT_HASH, image.length, 720, 378));
        for (String version : new String[]{"", "x".repeat(81), "version/path", "version?x", null})
            assertThrows(IllegalArgumentException.class, () -> new StartupArtworkPolicy.Descriptor(1, "default", version, url, DEFAULT_HASH, image.length, 720, 378));
        for (String hash : new String[]{"a".repeat(63), "a".repeat(65), DEFAULT_HASH.toUpperCase(), "z".repeat(64), null})
            assertThrows(IllegalArgumentException.class, () -> new StartupArtworkPolicy.Descriptor(1, "default", "fixture-v1", url, hash, image.length, 720, 378));
        for (int count : new int[]{-1, 0, 11, StartupArtworkPolicy.MAX_IMAGE_BYTES + 1})
            assertThrows(IllegalArgumentException.class, () -> new StartupArtworkPolicy.Descriptor(1, "default", "fixture-v1", url, DEFAULT_HASH, count, 720, 378));
        assertThrows(IllegalArgumentException.class, () -> new StartupArtworkPolicy.Descriptor(2, "default", "fixture-v1", url, DEFAULT_HASH, image.length, 720, 378));
        assertThrows(IllegalArgumentException.class, () -> new StartupArtworkPolicy.Descriptor(1, "default", "fixture-v1", url, DEFAULT_HASH, image.length, 8192, 8192));
        assertThrows(IllegalArgumentException.class, () -> new StartupArtworkPolicy.Descriptor(1, "default", "fixture-v1", url, DEFAULT_HASH, image.length, 720, 377));
    }

    @Test
    public void checksRealWebpContainerBytesAndShaBeforeCaching() {
        assertTrue(StartupArtworkPolicy.matches(descriptor("default"), image));
        byte[] tampered = image.clone(); tampered[tampered.length - 5] ^= 1;
        assertFalse(StartupArtworkPolicy.matches(descriptor("default"), tampered));
        assertFalse(StartupArtworkPolicy.matches(descriptor("default"), Arrays.copyOf(image, image.length - 1)));
        for (int offset : new int[]{0, 4, 8}) {
            byte[] invalid = image.clone(); invalid[offset] ^= 1;
            String hash = StartupArtworkPolicy.sha256(invalid);
            StartupArtworkPolicy.Descriptor metadata = new StartupArtworkPolicy.Descriptor(1, "default", "fixture-v1",
                    "/assets/content-loader/outpost-strip.webp?v=" + hash, hash, invalid.length, 720, 378);
            assertFalse("A matching digest cannot turn another container into WebP", StartupArtworkPolicy.matches(metadata, invalid));
        }
    }

    @Test
    public void boundedReadsRejectOversizeHeadersBeforeReadingAndRejectTruncatedOrGrowingBodies() throws Exception {
        InputStream untouched = new InputStream() {
            @Override public int read() { fail("Oversize declared payload must be rejected before reading"); return -1; }
        };
        assertThrows(IOException.class, () -> StartupArtworkPolicy.readBounded(untouched, 1025, 1024));
        assertThrows(IOException.class, () -> StartupArtworkPolicy.readBounded(new ByteArrayInputStream(image), image.length + 1, StartupArtworkPolicy.MAX_IMAGE_BYTES));
        assertThrows(IOException.class, () -> StartupArtworkPolicy.readBounded(new ByteArrayInputStream(image), -1, image.length - 1));
        assertThrows(IOException.class, () -> StartupArtworkPolicy.readBounded(new ByteArrayInputStream(image), -2, StartupArtworkPolicy.MAX_IMAGE_BYTES));
        assertArrayEquals(image, StartupArtworkPolicy.readBounded(new ByteArrayInputStream(image), image.length, StartupArtworkPolicy.MAX_IMAGE_BYTES));
        assertArrayEquals(image, StartupArtworkPolicy.readBounded(new ByteArrayInputStream(image), -1, StartupArtworkPolicy.MAX_IMAGE_BYTES));
    }

    @Test
    public void oneCacheContainerRoundTripsMetadataAndImageAndCannotMoveToAnotherOrigin() throws Exception {
        long now = Instant.parse("2026-12-12T10:00:00Z").toEpochMilli();
        StartupArtworkPolicy.Cached original = new StartupArtworkPolicy.Cached(ORIGIN, descriptor("christmas"), now, image);
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        StartupArtworkPolicy.writeCache(bytes, original);
        StartupArtworkPolicy.Cached restored = StartupArtworkPolicy.readCache(new ByteArrayInputStream(bytes.toByteArray()), ORIGIN);
        assertEquals("christmas", restored.descriptor.theme);
        assertEquals(now, restored.checkedAt);
        assertEquals(DEFAULT_HASH, restored.descriptor.sha256);
        assertArrayEquals(image, restored.image);
        assertThrows(IOException.class, () -> StartupArtworkPolicy.readCache(new ByteArrayInputStream(bytes.toByteArray()), "https://other.owner.net"));
    }

    @Test
    public void incompleteCorruptMixedOrOversizeCacheCannotReplaceTheFallback() throws Exception {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        StartupArtworkPolicy.writeCache(bytes, new StartupArtworkPolicy.Cached(ORIGIN, descriptor("default"), 1, image));
        byte[] original = bytes.toByteArray();
        for (byte[] bad : new byte[][]{new byte[0], Arrays.copyOf(original, original.length - 1),
                Arrays.copyOf(original, original.length + 1), new byte[StartupArtworkPolicy.MAX_CACHE_BYTES + 1]})
            assertThrows(IOException.class, () -> StartupArtworkPolicy.readCache(new ByteArrayInputStream(bad), ORIGIN));
        byte[] changed = original.clone(); changed[changed.length - 5] ^= 1;
        assertThrows(IOException.class, () -> StartupArtworkPolicy.readCache(new ByteArrayInputStream(changed), ORIGIN));
        byte[] wrongVersion = original.clone(); wrongVersion[0] ^= 1;
        assertThrows(IOException.class, () -> StartupArtworkPolicy.readCache(new ByteArrayInputStream(wrongVersion), ORIGIN));
    }

    @Test
    public void refreshUsesSixHourAttemptsOrTheNextBangkokDayWithoutDependingOnDeviceZone() {
        long start = Instant.parse("2026-12-12T06:00:00Z").toEpochMilli();
        assertTrue(StartupArtworkPolicy.shouldRefresh(start, 0));
        assertFalse(StartupArtworkPolicy.shouldRefresh(start + 1000, start));
        assertFalse(StartupArtworkPolicy.shouldRefresh(start + StartupArtworkPolicy.REFRESH_INTERVAL_MS - 1, start));
        assertTrue(StartupArtworkPolicy.shouldRefresh(start + StartupArtworkPolicy.REFRESH_INTERVAL_MS, start));
        long beforeMidnight = Instant.parse("2026-12-12T16:59:59Z").toEpochMilli();
        assertTrue(StartupArtworkPolicy.shouldRefresh(beforeMidnight + 1000, beforeMidnight));
        assertTrue(StartupArtworkPolicy.shouldRefresh(start - 1000, start));
    }
}
