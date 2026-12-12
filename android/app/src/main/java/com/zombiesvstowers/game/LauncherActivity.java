package com.zombiesvstowers.game;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewTreeObserver;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.TextView;

import androidx.browser.customtabs.CustomTabColorSchemeParams;
import androidx.browser.customtabs.CustomTabsClient;
import androidx.browser.customtabs.CustomTabsCallback;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.browser.customtabs.CustomTabsService;
import androidx.browser.customtabs.CustomTabsServiceConnection;
import androidx.browser.customtabs.CustomTabsSession;
import androidx.browser.trusted.TrustedWebActivityIntentBuilder;

import java.util.ArrayList;
import java.util.List;

/** Browser-owned rendering and authentication: no WebView, token bridge, or cookie copying. */
public final class LauncherActivity extends Activity {
    private static final long CONNECT_TIMEOUT_MS = 3000;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private TextView status;
    private Button retry;
    private Uri gameUri;
    private String browserPackage;
    private CustomTabsServiceConnection connection;
    private boolean serviceBound;
    private boolean opening;
    private boolean launched;
    private boolean pausedAfterLaunch;
    private StartupArtworkStore.Artwork startupArtwork;
    private StartupSplash startupSplash;
    private final Runnable connectionTimeout = () -> openCustomTab(null);

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.launcher);
        View content = findViewById(R.id.launcher_content);
        // Respect Android 15+ edge-to-edge and larger text; the browser owns gameplay layout.
        content.setOnApplyWindowInsetsListener((view, insets) -> {
            int padding = getResources().getDimensionPixelSize(R.dimen.launcher_padding);
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(padding + bars.left, padding + bars.top, padding + bars.right, padding + bars.bottom);
            } else {
                view.setPadding(padding + insets.getSystemWindowInsetLeft(), padding + insets.getSystemWindowInsetTop(),
                        padding + insets.getSystemWindowInsetRight(), padding + insets.getSystemWindowInsetBottom());
            }
            return insets;
        });
        status = findViewById(R.id.launch_status);
        retry = findViewById(R.id.open_game);
        retry.setOnClickListener(view -> openGame());
        startupSplash = new StartupSplash(this);
        try {
            // Intents, extras and incoming URLs never override this compiled origin.
            gameUri = Uri.parse(GameOrigin.nativeLaunchUrl(BuildConfig.WEB_ORIGIN, BuildConfig.VERSION_CODE, 1, distributionChannel()));
            StartupArtworkStore artwork = new StartupArtworkStore(this, BuildConfig.WEB_ORIGIN);
            startupArtwork = artwork.currentArtwork();
            if (startupArtwork != null) ((ImageView) findViewById(R.id.startup_artwork)).setImageBitmap(startupArtwork.bitmap);
            // Only the next launch uses a downloaded cover. Never wait for network or change the current frame.
            artwork.refreshInBackground();
        } catch (IllegalArgumentException exception) {
            status.setText(R.string.game_unavailable);
            retry.setVisibility(View.GONE);
            return;
        }
        // A recreated activity must not launch a second browser while the first is open.
        launched = state != null && state.getBoolean("launched", false);
        if (launched) {
            status.setText(R.string.ready);
            launched = false;
        } else {
            openAfterFirstDraw(content);
        }
    }

    private void openAfterFirstDraw(View content) {
        content.getViewTreeObserver().addOnDrawListener(new ViewTreeObserver.OnDrawListener() {
            private boolean scheduled;

            @Override
            public void onDraw() {
                if (scheduled) return;
                scheduled = true;
                // Launch after the bundled/cached native frame, without an artificial splash timer.
                handler.post(() -> {
                    if (content.getViewTreeObserver().isAlive()) content.getViewTreeObserver().removeOnDrawListener(this);
                    openGame();
                });
            }
        });
    }

    private void openGame() {
        if (gameUri == null || opening || launched || isFinishing() || isDestroyed()) return;
        opening = true;
        retry.setEnabled(false);
        status.setText(R.string.opening_game);
        releaseConnection();
        List<String> candidates = new ArrayList<>();
        Intent serviceIntent = new Intent(CustomTabsService.ACTION_CUSTOM_TABS_CONNECTION);
        for (ResolveInfo candidate : getPackageManager().queryIntentServices(serviceIntent, 0)) {
            if (candidate.serviceInfo != null) candidates.add(candidate.serviceInfo.packageName);
        }
        browserPackage = CustomTabsClient.getPackageName(this, candidates);
        if (browserPackage == null) {
            openExternalBrowser();
            return;
        }
        connection = new CustomTabsServiceConnection() {
            @Override
            public void onCustomTabsServiceConnected(ComponentName name, CustomTabsClient client) {
                if (!opening || launched || isFinishing()) return;
                handler.removeCallbacks(connectionTimeout);
                client.warmup(0);
                CustomTabsSession session = client.newSession(new CustomTabsCallback() {
                    @Override
                    public void onNavigationEvent(int event, Bundle extras) {
                        if (event == NAVIGATION_FINISHED || event == NAVIGATION_FAILED || event == NAVIGATION_ABORTED) {
                            handler.post(() -> startupSplash.revoke());
                        }
                    }
                });
                if (session == null) {
                    openCustomTab(null);
                    return;
                }
                try {
                    TrustedWebActivityIntentBuilder builder = new TrustedWebActivityIntentBuilder(gameUri)
                            .setDefaultColorSchemeParams(browserColors());
                    Bundle splash = startupSplash.prepare(session, browserPackage, startupArtwork);
                    if (splash != null) builder.setSplashScreenParams(splash);
                    builder.build(session).launchTrustedWebActivity(LauncherActivity.this);
                    markLaunched();
                } catch (ActivityNotFoundException | SecurityException exception) {
                    openCustomTab(session);
                }
            }

            @Override
            public void onServiceDisconnected(ComponentName name) {
                if (opening && !launched) openCustomTab(null);
            }
        };
        try {
            serviceBound = CustomTabsClient.bindCustomTabsService(this, browserPackage, connection);
        } catch (SecurityException exception) {
            serviceBound = false;
        }
        if (serviceBound) handler.postDelayed(connectionTimeout, CONNECT_TIMEOUT_MS);
        else openCustomTab(null);
    }

    @SuppressWarnings("deprecation")
    private String distributionChannel() {
        String installer = null;
        try {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                installer = getPackageManager().getInstallSourceInfo(getPackageName()).getInstallingPackageName();
            } else {
                installer = getPackageManager().getInstallerPackageName(getPackageName());
            }
        } catch (PackageManager.NameNotFoundException | SecurityException ignored) {
            // A missing installer never grants a trusted relationship or permission.
        }
        return GameOrigin.distributionChannel(installer);
    }

    private CustomTabColorSchemeParams browserColors() {
        return new CustomTabColorSchemeParams.Builder()
                .setToolbarColor(getColor(R.color.background))
                .setNavigationBarColor(getColor(R.color.background))
                .build();
    }

    private void openCustomTab(CustomTabsSession session) {
        if (!opening || launched || isFinishing()) return;
        handler.removeCallbacks(connectionTimeout);
        startupSplash.revoke();
        try {
            CustomTabsIntent tab = new CustomTabsIntent.Builder(session)
                    .setDefaultColorSchemeParams(browserColors())
                    .setShowTitle(true)
                    .build();
            if (browserPackage != null) tab.intent.setPackage(browserPackage);
            tab.launchUrl(this, gameUri);
            markLaunched();
        } catch (ActivityNotFoundException | SecurityException exception) {
            openExternalBrowser();
        }
    }

    private void openExternalBrowser() {
        handler.removeCallbacks(connectionTimeout);
        startupSplash.revoke();
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, gameUri);
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            startActivity(intent);
            markLaunched();
        } catch (ActivityNotFoundException | SecurityException exception) {
            opening = false;
            status.setText(R.string.browser_required);
            retry.setEnabled(true);
            releaseConnection();
        }
    }

    private void markLaunched() {
        opening = false;
        launched = true;
        status.setText(R.string.ready);
        retry.setEnabled(true);
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (launched) pausedAfterLaunch = true;
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (launched && pausedAfterLaunch) finish();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        state.putBoolean("launched", launched);
        super.onSaveInstanceState(state);
    }

    private void releaseConnection() {
        handler.removeCallbacks(connectionTimeout);
        if (serviceBound && connection != null) {
            unbindService(connection);
        }
        serviceBound = false;
        connection = null;
    }

    @Override
    protected void onDestroy() {
        releaseConnection();
        if (startupSplash != null) startupSplash.revoke();
        super.onDestroy();
    }
}

