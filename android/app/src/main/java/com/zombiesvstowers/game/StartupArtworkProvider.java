package com.zombiesvstowers.game;

import androidx.core.content.FileProvider;

/** Non-exported provider with a single public-art cache directory. */
public final class StartupArtworkProvider extends FileProvider {
    public StartupArtworkProvider() {
        super();
    }
}
