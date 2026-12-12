package com.zombiesvstowers.game;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.AtomicFile;
import android.widget.ImageView;

import androidx.browser.customtabs.CustomTabsService;
import androidx.browser.customtabs.CustomTabsSession;
import androidx.browser.trusted.splashscreens.SplashScreenParamKey;
import androidx.browser.trusted.splashscreens.SplashScreenVersion;
import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/** Shares only the already-visible public cover with the selected browser, never account files. */
final class StartupSplash {
    private final Activity activity;
    private Uri grantedUri;

    StartupSplash(Activity activity) {
        this.activity = activity;
    }

    Bundle prepare(CustomTabsSession session, String browserPackage, StartupArtworkStore.Artwork artwork) {
        revoke();
        if (session == null || browserPackage == null || artwork == null) return null;
        File directory = new File(activity.getCacheDir(), "startup-browser");
        if (!directory.isDirectory() && !directory.mkdirs()) return null;
        AtomicFile shared = new AtomicFile(new File(directory, "cover.webp"));
        FileOutputStream output = null;
        try {
            output = shared.startWrite();
            output.write(artwork.bytes);
            shared.finishWrite(output);
            output = null;
            grantedUri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".startup-artwork", shared.getBaseFile());
            activity.grantUriPermission(browserPackage, grantedUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (!session.receiveFile(grantedUri, CustomTabsService.FILE_PURPOSE_TRUSTED_WEB_ACTIVITY_SPLASH_IMAGE, null)) {
                revoke();
                return null;
            }
            Bundle params = new Bundle();
            params.putString(SplashScreenParamKey.KEY_VERSION, SplashScreenVersion.V1);
            params.putInt(SplashScreenParamKey.KEY_BACKGROUND_COLOR, activity.getColor(R.color.background));
            params.putInt(SplashScreenParamKey.KEY_SCALE_TYPE, ImageView.ScaleType.FIT_CENTER.ordinal());
            params.putInt(SplashScreenParamKey.KEY_FADE_OUT_DURATION_MS, 0);
            return params;
        } catch (IOException | RuntimeException ignored) {
            if (output != null) shared.failWrite(output);
            revoke();
            return null; // An unsupported image transfer never prevents normal TWA launch.
        }
    }

    void revoke() {
        if (grantedUri != null) {
            activity.revokeUriPermission(grantedUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            grantedUri = null;
        }
    }
}
