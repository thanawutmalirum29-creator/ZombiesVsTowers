package com.zombiesvstowers.game;

import org.junit.Test;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

public class GameOriginTest {
    @Test
    public void createsOnlyTheConfiguredHttpsRoot() {
        assertEquals("https://game.owner.net/", GameOrigin.launchUrl("https://game.owner.net"));
        assertEquals("https://game.owner.net/", GameOrigin.launchUrl("https://game.owner.net:443/"));
    }

    @Test
    public void reportsOnlyBoundedNativeVersionAndDistributionHints() {
        assertEquals("https://game.owner.net/?zvt_native=android&zvt_native_build=2&zvt_native_protocol=1&zvt_native_channel=direct",
                GameOrigin.nativeLaunchUrl("https://game.owner.net", 2, 1, "direct"));
        assertEquals("play", GameOrigin.distributionChannel("com.android.vending"));
        assertEquals("direct", GameOrigin.distributionChannel(null));
        assertEquals("direct", GameOrigin.distributionChannel("other.installer"));
        assertThrows(IllegalArgumentException.class, () -> GameOrigin.nativeLaunchUrl("https://game.owner.net", 0, 1, "direct"));
        assertThrows(IllegalArgumentException.class, () -> GameOrigin.nativeLaunchUrl("https://game.owner.net", 2, -1, "direct"));
        assertThrows(IllegalArgumentException.class, () -> GameOrigin.nativeLaunchUrl("https://game.owner.net", 2, 1, "direct&admin=true"));
        assertThrows(IllegalArgumentException.class, () -> GameOrigin.nativeLaunchUrl("https://game.owner.net/path", 2, 1, "play"));
    }

    @Test
    public void rejectsUrlsThatCanEscapeTheConfiguredOriginOrContainCredentials() {
        String[] rejected = {"", "http://game.owner.net", "https://game.owner.net@attacker.net",
                "https://game.owner.net/path", "https://game.owner.net?redirect=evil", "https://game.owner.net#fragment",
                "javascript:alert(1)", "file:///secret", "https://localhost", "https://127.0.0.1",
                "https://[::1]", "https://example.com", "https://game.invalid", "https://game.owner.net:8443",
                "https://game.owner.net.", "https://-game.owner.net", "https://GAME.owner.net",
                "https://game.owner.net\\@attacker.net", "https://game..owner.net", "https://game.owner.net\n"};
        for (String input : rejected) {
            assertThrows(input, IllegalArgumentException.class, () -> GameOrigin.launchUrl(input));
        }
    }
}
