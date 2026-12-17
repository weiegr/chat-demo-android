package xyz.app566512.apidemo;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.ActivityNotFoundException;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.drawable.GradientDrawable;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.Address;
import android.location.Geocoder;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.provider.MediaStore;
import android.provider.DocumentsContract;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.util.Size;
import android.util.TypedValue;
import android.view.Display;
import android.view.Gravity;
import android.view.Surface;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsAnimation;
import android.view.WindowInsetsController;
import android.view.inputmethod.InputMethodManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedOutputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.zip.CRC32;
import java.util.zip.CheckedOutputStream;

public class MainActivity extends Activity {
    private DiagnosticLog diagnosticLog;
    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final String APP_ORIGIN = "https://" + APP_HOST;
    private static final String APP_PAGE = APP_ORIGIN + "/index.html";
    private static final String MEDIA_PREFIX = "/__android_media__/";
    private static final String PROXY_PATH = "/__android_proxy__";
    private static final String PREF_RENDER = "render_recovery";
    private static final String KEY_RENDER_EXIT = "last_renderer_exit";
    private static final long GLASS_RECOVERY_MS = 10 * 60 * 1000L;
    private static final String PREF_IME_LAYOUT = "ime_layout_prefs";
    private static final String KEY_LAST_IME_RAISE_CSS = "last_ime_raise_css";
    private static final String PREF_THEME_LAYOUT = "theme_layout_prefs";
    private static final String KEY_DARK_BG_COLOR = "dark_bg_color";
    private static final int APP_BG_COLOR_DARK = 0xFF18181A;
    /** 弹出动画前瞻时间（ms），温和抵消 WebView 跨进程渲染上屏的 ~2 帧延迟 */
    private static final float IME_OPEN_LEAD_MS = 18f;
    /** 弹出前瞻速度上限（css px / ms）与单帧前瞻偏移上限（css px），防止中途打断或跳帧时冲过头再回砸 */
    private static final float MAX_IME_LEAD_VEL = 2.4f;
    private static final float MAX_IME_OPEN_LEAD_PX = 36f;
    /** 非动画 Insets 确认延迟（ms），避免 120Hz 下 onApplyWindowInsets 早于 onPrepare 1~2 帧到达时提前闪现回原位 */
    private static final long NON_ANIM_INSETS_DELAY_MS = 28L;
    private static final long IME_ANIM_WATCHDOG_MS = 450L;
    /** 陀螺仪/重力融合姿态推送最小间隔（ns），约 60Hz 节流以兼顾顺滑与功耗 */
    private static final long TILT_DISPATCH_INTERVAL_NS = 16_000_000L;
    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int REQ_AUDIO_PERMISSION = 1002;
    private static final int REQ_GALLERY_PERMISSION = 1003;
    private static final int REQ_LOCATION_PERMISSION = 1004;
    private static final int REQ_GEOLOCATION_PROMPT = 1005;
    private static long lastRenderCrashAt = 0L;
    private static int renderCrashCount = 0;

    private final ExecutorService mediaExecutor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private volatile Map<String, Uri> recentMediaUris = Collections.emptyMap();
    private final Map<Integer, ActiveExportSession> activeExports = new ConcurrentHashMap<>();
    private final VideoAudio videoAudio = new VideoAudio();

    private static final class ActiveExportSession {
        final int requestId;
        final String safeName;
        final Uri mediaUri;
        final File targetFile;
        final OutputStream outputStream;
        final CRC32 autoBackupCrc;
        long bytesWritten;

        ActiveExportSession(int requestId, String safeName, Uri mediaUri, File targetFile, OutputStream outputStream) {
            this(requestId, safeName, mediaUri, targetFile, outputStream, false);
        }

        ActiveExportSession(int requestId, String safeName, Uri mediaUri, File targetFile,
                OutputStream outputStream, boolean autoBackup) {
            this.requestId = requestId;
            this.safeName = safeName;
            this.mediaUri = mediaUri;
            this.targetFile = targetFile;
            this.autoBackupCrc = autoBackup ? new CRC32() : null;
            this.outputStream = autoBackup ? new CheckedOutputStream(outputStream, autoBackupCrc) : outputStream;
        }
    }

    private FrameLayout rootContainer;
    private WebView webView;
    private final Object generationOwner = new Object();
    private ApiKeyStorage apiKeyStorage;
    private AgnesImageGeneration agnesImageGeneration;
    private SensorManager sensorManager;
    private Sensor tiltSensor;
    private boolean tiltSensorRequested = false;
    private boolean tiltSensorRegistered = false;
    private boolean tiltDispatchInFlight = false;
    private long lastTiltDispatchNs = 0L;
    private int cachedWebViewMajorVersion = -1;
    private volatile String cachedWebViewPackageName = null;
    private final float[] tiltRotationMatrix = new float[9];
    private final float[] tiltRotationVector4 = new float[4];
    private final SensorEventListener tiltSensorListener = new SensorEventListener() {
        @Override
        public void onSensorChanged(SensorEvent event) {
            if (event == null || event.sensor == null || event.values == null
                    || event.values.length < 3 || webView == null || tiltDispatchInFlight
                    || isDestroyed()) {
                return;
            }
            long nowNs = System.nanoTime();
            if (lastTiltDispatchNs != 0L && nowNs - lastTiltDispatchNs < TILT_DISPATCH_INTERVAL_NS) {
                return;
            }
            lastTiltDispatchNs = nowNs;

            float ux;
            float uy;
            float uz;
            try {
                int type = event.sensor.getType();
                if (type == Sensor.TYPE_GAME_ROTATION_VECTOR || type == Sensor.TYPE_ROTATION_VECTOR) {
                    float[] vector = event.values;
                    // 部分高通/定制 ROM 会返回 5 个元素（末尾附带航向精度），按前 4 元素截断以防异常。
                    if (vector.length > 4) {
                        System.arraycopy(vector, 0, tiltRotationVector4, 0, 4);
                        vector = tiltRotationVector4;
                    }
                    SensorManager.getRotationMatrixFromVector(tiltRotationMatrix, vector);
                    ux = tiltRotationMatrix[6];
                    uy = tiltRotationMatrix[7];
                    uz = tiltRotationMatrix[8];
                } else {
                    float vx = event.values[0];
                    float vy = event.values[1];
                    float vz = event.values[2];
                    float len = (float) Math.sqrt(vx * vx + vy * vy + vz * vz);
                    if (len < 0.01f) {
                        return;
                    }
                    ux = vx / len;
                    uy = vy / len;
                    uz = vz / len;
                }
            } catch (Throwable ignored) {
                return;
            }

            float sx;
            float sy;
            int rotation = getCurrentDisplayRotation();
            if (rotation == Surface.ROTATION_90) {
                sx = -uy;
                sy = ux;
            } else if (rotation == Surface.ROTATION_180) {
                sx = -ux;
                sy = -uy;
            } else if (rotation == Surface.ROTATION_270) {
                sx = uy;
                sy = -ux;
            } else {
                sx = ux;
                sy = uy;
            }
            float sz = uz;

            double roll = -Math.atan2(sx, Math.hypot(sy, sz));
            double pitch = Math.atan2(sz, sy);
            if (!Double.isFinite(roll) || !Double.isFinite(pitch)) {
                return;
            }
            String js = String.format(
                    Locale.US,
                    "window.__tiltBridge&&window.__tiltBridge(%.4f,%.4f);",
                    roll,
                    pitch
            );
            tiltDispatchInFlight = true;
            if (!safeEvaluateJs(js, value -> tiltDispatchInFlight = false)) {
                tiltDispatchInFlight = false;
            }
        }

        @Override
        public void onAccuracyChanged(Sensor sensor, int accuracy) {
        }
    };
    private ValueCallback<Uri[]> filePathCallback;
    private PermissionRequest pendingPermissionRequest;
    private GeolocationPermissions.Callback pendingGeolocationCallback;
    private String pendingGeolocationOrigin;
    private Integer pendingLocationRequestId;
    private Runnable cancelActiveLocation;
    private long lastLocationPermissionRequestAt = 0L;
    private boolean lastLocationPermissionHadCoarse = false;
    private Uri pendingCameraUri;
    private volatile String nextPickerMode = "file";
    private volatile String nextVideoAudioSelection;
    private String pendingVideoAudioSelection;
    private volatile String cachedUserAgent = "Mozilla/5.0";
    private int safeTopCss = 24;
    private int safeBottomCss = 0;
    private int lastNavBottomPx = 0;
    private float lastDispatchedSystemFontScale = -1f;
    private volatile float currentImeRaiseCss = 0f;
    private float lastDispatchedImeRaiseCss = -1f;
    private volatile int lastKnownImeRaiseCss = 0;
    private final Set<WindowInsetsAnimation> activeImeAnims = new HashSet<>();
    private boolean imeAnimating = false;
    private boolean isImeVisible = false;
    private boolean imeAnimOpening = false;
    private boolean waitingForAnimTarget = false;
    private boolean hasAnimTarget = false;
    private float animStartRaiseCss = 0f;
    private float animTargetRaiseCss = 0f;
    private float prevAnimRawRaiseCss = 0f;
    private float smoothedOpenVel = 0f;
    private long prevAnimFrameNs = 0L;
    private boolean imeProgressInFlight = false;
    private float pendingImeProgressRaiseCss = -1f;
    private WindowInsets pendingNonAnimInsets = null;
    private final Runnable applyPendingNonAnimInsets = () -> {
        WindowInsets pending = pendingNonAnimInsets;
        pendingNonAnimInsets = null;
        if (!imeAnimating && pending != null) {
            applyWindowInsetsNow(pending, false);
        }
    };
    private final Runnable imeAnimWatchdog = () -> {
        activeImeAnims.clear();
        imeAnimating = false;
        imeAnimOpening = false;
        waitingForAnimTarget = false;
        hasAnimTarget = false;
        animTargetRaiseCss = 0f;
        smoothedOpenVel = 0f;
        prevAnimFrameNs = 0L;
        imeProgressInFlight = false;
        pendingImeProgressRaiseCss = -1f;
        if (rootContainer != null) {
            WindowInsets rootInsets = rootContainer.getRootWindowInsets();
            if (rootInsets != null) {
                syncFinalWindowInsetsState(rootInsets);
            }
        }
        lastDispatchedImeRaiseCss = currentImeRaiseCss;
        dispatchImeEnd(currentImeRaiseCss, isImeVisible);
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        diagnosticLog = new DiagnosticLog(this);
        diagnosticLog.recordNativeEvent("activity_start", Build.VERSION.SDK_INT);

        lastDispatchedSystemFontScale = readSystemFontScale();
        lastKnownImeRaiseCss = getSharedPreferences(PREF_IME_LAYOUT, MODE_PRIVATE)
                .getInt(KEY_LAST_IME_RAISE_CSS, 0);

        boolean isDark = (getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int bgColor = isDark ? getSavedDarkBgColor() : Color.WHITE;

        rootContainer = new FrameLayout(this);
        rootContainer.setBackgroundColor(bgColor);
        setContentView(rootContainer);
        try {
            webView = new WebView(this);
        } catch (Throwable error) {
            Log.e("ApiDemoWebView", "Failed to initialize WebView", error);
            setupEdgeToEdge();
            applySystemBarsTheme(isDark);
            showWebViewInitFallback(error);
            return;
        }
        webView.setBackgroundColor(bgColor);
        rootContainer.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
            } catch (Throwable ignored) {
            }
        }
        setupEdgeToEdge();
        applySystemBarsTheme(isDark);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setSupportMultipleWindows(true);
        settings.setSupportZoom(false);
        settings.setTextZoom(100);
        disableWebViewForceDark(settings);
        cachedUserAgent = settings.getUserAgentString();

        apiKeyStorage = new ApiKeyStorage(getSafeNoBackupDir());
        agnesImageGeneration = new AgnesImageGeneration(apiKeyStorage);
        webView.addJavascriptInterface(new AndroidBridge(), "AndroidHost");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri != null && "https".equals(uri.getScheme()) && APP_HOST.equals(uri.getHost())) {
                    String path = uri.getPath();
                    if (AttachmentMirror.PATH.equals(path)) {
                        WebResourceResponse response = AttachmentMirror.get(MainActivity.this).serve(request);
                        return response != null ? response : notFoundResponse();
                    }
                    if (PROXY_PATH.equals(path)) {
                        return proxyExternalGet(request, uri);
                    }
                    if (path != null && path.startsWith(MEDIA_PREFIX)) {
                        return serveMediaUri(path.substring(MEDIA_PREFIX.length()), uri.getQueryParameter("thumb") != null);
                    }
                    if (path != null && path.startsWith(VideoAudio.PATH_PREFIX)) {
                        if (request.isForMainFrame() || !"GET".equals(request.getMethod())) {
                            return notFoundResponse();
                        }
                        return videoAudio.serve(
                                getContentResolver(), path.substring(VideoAudio.PATH_PREFIX.length()));
                    }
                    if (path == null || path.isEmpty() || "/".equals(path)) {
                        path = "/index.html";
                    }
                    String assetPath = "web" + path;
                    try {
                        InputStream stream = getAssets().open(assetPath);
                        String mimeType = guessMimeType(path);
                        String encoding = mimeType.startsWith("text/") || mimeType.contains("javascript") || mimeType.contains("json")
                                ? "UTF-8"
                                : null;
                        WebResourceResponse response = new WebResourceResponse(mimeType, encoding, stream);
                        Map<String, String> headers = new HashMap<>();
                        headers.put("Access-Control-Allow-Origin", APP_ORIGIN);
                        headers.put("Cache-Control", "no-cache");
                        response.setResponseHeaders(headers);
                        return response;
                    } catch (IOException e) {
                        return notFoundResponse();
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) {
                    return false;
                }
                if ("https".equals(uri.getScheme()) && APP_HOST.equals(uri.getHost())) {
                    return false;
                }
                openExternalUri(uri);
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                GenerationService.setActive(MainActivity.this, generationOwner, false);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                injectThemeAndDownloadHooks();
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                diagnosticLog.recordMemory(MainActivity.this,
                        detail != null && detail.didCrash() ? "webview_crash" : "webview_terminated", -1);
                Log.e("ApiDemoWebView", "WebView render process gone, didCrash="
                        + (detail != null && detail.didCrash()));
                stopTiltSensor();
                mainHandler.removeCallbacksAndMessages(null);
                if (view == webView) {
                    // 仅主页面退出时启用短期保护。重建 Activity 后也不能马上再创建 WebGL。
                    getSharedPreferences(PREF_RENDER, MODE_PRIVATE).edit()
                            .putLong(KEY_RENDER_EXIT, System.currentTimeMillis()).apply();
                    GenerationService.setActive(MainActivity.this, generationOwner, false);
                    destroyWebViewSafely(view);
                    webView = null;
                } else {
                    destroyWebViewSafely(view);
                }
                if (isFinishing() || isDestroyed()) {
                    return true;
                }
                long now = System.currentTimeMillis();
                if (now - lastRenderCrashAt > 5000L) {
                    renderCrashCount = 0;
                }
                lastRenderCrashAt = now;
                renderCrashCount++;
                if (renderCrashCount <= 2) {
                    recreate();
                } else {
                    showRenderCrashFallback(detail);
                }
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    for (String res : request.getResources()) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                                request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                            } else {
                                pendingPermissionRequest = request;
                                requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_AUDIO_PERMISSION);
                            }
                            return;
                        }
                    }
                    request.deny();
                });
            }

            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                cancelFileCallback();
                MainActivity.this.filePathCallback = filePathCallback;

                String mode = nextPickerMode;
                nextPickerMode = "file";
                String selection = nextVideoAudioSelection;
                nextVideoAudioSelection = null;
                if ("video".equals(mode)) {
                    pendingVideoAudioSelection = selection;
                } else {
                    videoAudio.releaseSelection(selection);
                }
                if ("file".equals(mode) && fileChooserParams != null && fileChooserParams.isCaptureEnabled()) {
                    mode = "camera";
                }

                if ("camera".equals(mode)) {
                    return launchCameraChooser();
                }
                if ("gallery".equals(mode)) {
                    return launchGalleryChooser(fileChooserParams);
                }
                if ("video".equals(mode)) {
                    return launchVideoChooser();
                }
                return launchGenericFileChooser(fileChooserParams);
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                WebView.HitTestResult result = view.getHitTestResult();
                String data = result != null ? result.getExtra() : null;
                if (data != null && !data.startsWith("blob:")) {
                    openExternalUri(Uri.parse(data));
                    return false;
                }
                if (resultMsg == null || !(resultMsg.obj instanceof WebView.WebViewTransport)) {
                    return false;
                }
                try {
                    WebView tempView = new WebView(MainActivity.this);
                    tempView.setWebViewClient(new WebViewClient() {
                        @Override
                        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                            Uri u = req.getUrl();
                            if (u != null && !"blob".equals(u.getScheme())) {
                                openExternalUri(u);
                            }
                            destroyWebViewSafely(v);
                            return true;
                        }

                        @Override
                        public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                            destroyWebViewSafely(v);
                            return true;
                        }
                    });
                    WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                    transport.setWebView(tempView);
                    resultMsg.sendToTarget();
                    return true;
                } catch (Throwable ignored) {
                    return false;
                }
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(final String origin, final GeolocationPermissions.Callback callback) {
                runOnUiThread(() -> {
                    if (origin == null || !origin.startsWith(APP_ORIGIN)) {
                        callback.invoke(origin, false, false);
                        return;
                    }
                    if (checkLocationPermission()) {
                        callback.invoke(origin, true, false);
                        return;
                    }
                    pendingGeolocationCallback = callback;
                    pendingGeolocationOrigin = origin;
                    requestPermissions(
                            new String[]{
                                    Manifest.permission.ACCESS_FINE_LOCATION,
                                    Manifest.permission.ACCESS_COARSE_LOCATION
                            },
                            REQ_GEOLOCATION_PROMPT
                    );
                });
            }
        });

        webView.loadUrl(APP_PAGE);
    }

    private File getSafeNoBackupDir() {
        File dir = getNoBackupFilesDir();
        return dir != null ? dir : getFilesDir();
    }

    private void destroyWebViewSafely(WebView view) {
        if (view == null) {
            return;
        }
        try {
            if (rootContainer != null) {
                rootContainer.removeView(view);
            }
        } catch (Throwable ignored) {
        }
        try {
            view.setWebChromeClient(null);
            view.setWebViewClient(new WebViewClient() {
                @Override
                public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                    return true;
                }
            });
            view.stopLoading();
            view.destroy();
        } catch (Throwable ignored) {
        }
    }

    private boolean safeEvaluateJs(String script, ValueCallback<String> callback) {
        WebView current = webView;
        if (current == null || isDestroyed()) {
            return false;
        }
        try {
            current.evaluateJavascript(script, callback);
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private void showWebViewInitFallback(Throwable error) {
        if (rootContainer == null || isFinishing() || isDestroyed()) {
            return;
        }
        boolean isDark = (getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int bgColor = isDark ? getSavedDarkBgColor() : Color.WHITE;
        int titleColor = isDark ? Color.WHITE : 0xFF1F2329;
        int descColor = isDark ? 0xFFA3A7B0 : 0xFF646A73;
        int cardBgColor = isDark ? 0xFF1C1D22 : 0xFFF5F6F7;
        int cardTextColor = isDark ? 0xFFC8CCD4 : 0xFF4E5969;

        rootContainer.removeAllViews();
        rootContainer.setBackgroundColor(bgColor);

        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER);
        panel.setPadding(dpToPx(24), dpToPx(32), dpToPx(24), dpToPx(32));

        TextView titleView = new TextView(this);
        titleView.setText("系统 WebView 暂不可用");
        titleView.setTextColor(titleColor);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        titleView.setGravity(Gravity.CENTER);
        panel.addView(titleView);

        TextView descView = new TextView(this);
        descView.setText("系统 WebView 组件初始化失败（可能正在更新或被禁用），请稍后重试或更新系统 WebView：");
        descView.setTextColor(descColor);
        descView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        descView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams descLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        descLp.topMargin = dpToPx(10);
        panel.addView(descView, descLp);

        TextView infoView = new TextView(this);
        String reason = error != null && error.getClass() != null ? error.getClass().getSimpleName() : "unknown";
        infoView.setText(buildRenderCrashDiagnostics(null) + "\nInitError: " + reason);
        infoView.setTextColor(cardTextColor);
        infoView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        infoView.setTextIsSelectable(true);
        int cardPad = dpToPx(12);
        infoView.setPadding(cardPad, cardPad, cardPad, cardPad);
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(cardBgColor);
        cardBg.setCornerRadius(dpToPx(12));
        infoView.setBackground(cardBg);
        LinearLayout.LayoutParams infoLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        infoLp.topMargin = dpToPx(14);
        panel.addView(infoView, infoLp);

        Button retryBtn = new Button(this);
        retryBtn.setText("重试");
        retryBtn.setAllCaps(false);
        retryBtn.setTextColor(Color.WHITE);
        retryBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        retryBtn.setPadding(dpToPx(28), dpToPx(10), dpToPx(28), dpToPx(10));
        GradientDrawable btnBg = new GradientDrawable();
        btnBg.setColor(0xFF4D6BFE);
        btnBg.setCornerRadius(dpToPx(999));
        retryBtn.setBackground(btnBg);
        retryBtn.setOnClickListener(v -> recreate());
        LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        btnLp.topMargin = dpToPx(18);
        panel.addView(retryBtn, btnLp);

        rootContainer.addView(panel, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
    }

    @SuppressWarnings("deprecation")
    private void disableWebViewForceDark(WebSettings settings) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            settings.setAlgorithmicDarkeningAllowed(false);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            settings.setForceDark(WebSettings.FORCE_DARK_OFF);
        }
    }

    private int dpToPx(int dp) {
        return Math.round(dp * getDisplayDensity());
    }

    private String buildRenderCrashDiagnostics(RenderProcessGoneDetail detail) {
        String appVersion = "unknown";
        try {
            PackageInfo appPkg = getPackageManager().getPackageInfo(getPackageName(), 0);
            if (appPkg != null && appPkg.versionName != null) {
                appVersion = appPkg.versionName;
            }
        } catch (Throwable ignored) {
        }
        String webViewInfo = "unknown";
        try {
            PackageInfo wvPkg = WebView.getCurrentWebViewPackage();
            if (wvPkg != null) {
                webViewInfo = wvPkg.packageName + " " + (wvPkg.versionName != null ? wvPkg.versionName : "?");
            }
        } catch (Throwable ignored) {
        }
        String reason = detail == null ? "unknown" : (detail.didCrash() ? "renderer crashed" : "killed by system");
        return "App: v" + appVersion
                + "\nDevice: " + Build.MANUFACTURER + " " + Build.MODEL
                + " (Android " + Build.VERSION.RELEASE + ", API " + Build.VERSION.SDK_INT + ")"
                + "\nWebView: " + webViewInfo
                + "\nReason: " + reason;
    }

    private int resolveWebViewMajorVersion() {
        if (cachedWebViewMajorVersion >= 0) {
            return cachedWebViewMajorVersion;
        }
        int major = 0;
        try {
            PackageInfo wvPkg = WebView.getCurrentWebViewPackage();
            if (wvPkg != null && wvPkg.versionName != null) {
                String version = wvPkg.versionName.trim();
                int dotIdx = version.indexOf('.');
                String head = dotIdx > 0 ? version.substring(0, dotIdx) : version;
                major = Integer.parseInt(head.replaceAll("[^0-9]", ""));
            }
        } catch (Throwable ignored) {
            major = 0;
        }
        cachedWebViewMajorVersion = Math.max(0, major);
        return cachedWebViewMajorVersion;
    }

    private String resolveWebViewPackageName() {
        String cached = cachedWebViewPackageName;
        if (cached != null) {
            return cached;
        }
        String pkgName = "";
        try {
            PackageInfo wvPkg = WebView.getCurrentWebViewPackage();
            if (wvPkg != null && wvPkg.packageName != null) {
                pkgName = wvPkg.packageName.trim();
            }
        } catch (Throwable ignored) {
            pkgName = "";
        }
        cachedWebViewPackageName = pkgName;
        return pkgName;
    }

    private boolean isLowRamDeviceInternal() {
        try {
            ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
            return am != null && am.isLowRamDevice();
        } catch (Throwable ignored) {
            return false;
        }
    }

    private String resolveSocModelInternal() {
        StringBuilder sb = new StringBuilder();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            String soc = Build.SOC_MODEL;
            if (soc != null && !soc.isEmpty() && !"unknown".equalsIgnoreCase(soc)) {
                sb.append(soc.trim());
            }
        }
        for (String field : new String[]{Build.HARDWARE, Build.BOARD}) {
            if (field != null && !field.isEmpty() && !"unknown".equalsIgnoreCase(field)) {
                if (sb.length() > 0) {
                    sb.append(' ');
                }
                sb.append(field.trim());
            }
        }
        return sb.toString();
    }

    private void showRenderCrashFallback(RenderProcessGoneDetail detail) {
        if (rootContainer == null || isFinishing() || isDestroyed()) {
            return;
        }
        boolean isDark = (getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int bgColor = isDark ? getSavedDarkBgColor() : Color.WHITE;
        int titleColor = isDark ? Color.WHITE : 0xFF1F2329;
        int descColor = isDark ? 0xFFA3A7B0 : 0xFF646A73;
        int cardBgColor = isDark ? 0xFF1C1D22 : 0xFFF5F6F7;
        int cardTextColor = isDark ? 0xFFC8CCD4 : 0xFF4E5969;

        rootContainer.removeAllViews();
        rootContainer.setBackgroundColor(bgColor);

        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER);
        int padH = dpToPx(24);
        int padV = dpToPx(32);
        panel.setPadding(padH, padV, padH, padV);

        TextView titleView = new TextView(this);
        titleView.setText("页面渲染异常");
        titleView.setTextColor(titleColor);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        titleView.setGravity(Gravity.CENTER);
        panel.addView(titleView);

        TextView descView = new TextView(this);
        descView.setText("系统 WebView 渲染进程多次异常退出，请点击下方按钮重新加载；若仍复现，请截图下方信息反馈给开发者：");
        descView.setTextColor(descColor);
        descView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        descView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams descLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        descLp.topMargin = dpToPx(10);
        panel.addView(descView, descLp);

        TextView infoView = new TextView(this);
        infoView.setText(buildRenderCrashDiagnostics(detail));
        infoView.setTextColor(cardTextColor);
        infoView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        infoView.setTextIsSelectable(true);
        int cardPad = dpToPx(12);
        infoView.setPadding(cardPad, cardPad, cardPad, cardPad);
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(cardBgColor);
        cardBg.setCornerRadius(dpToPx(12));
        infoView.setBackground(cardBg);
        LinearLayout.LayoutParams infoLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        infoLp.topMargin = dpToPx(14);
        panel.addView(infoView, infoLp);

        Button retryBtn = new Button(this);
        retryBtn.setText("重新加载");
        retryBtn.setAllCaps(false);
        retryBtn.setTextColor(Color.WHITE);
        retryBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        retryBtn.setPadding(dpToPx(28), dpToPx(10), dpToPx(28), dpToPx(10));
        GradientDrawable btnBg = new GradientDrawable();
        btnBg.setColor(0xFF4D6BFE);
        btnBg.setCornerRadius(dpToPx(999));
        retryBtn.setBackground(btnBg);
        retryBtn.setOnClickListener(v -> {
            renderCrashCount = 0;
            lastRenderCrashAt = 0L;
            recreate();
        });
        LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        btnLp.topMargin = dpToPx(18);
        panel.addView(retryBtn, btnLp);

        rootContainer.addView(panel, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (rootContainer != null) {
            rootContainer.requestApplyInsets();
        }
        if (tiltSensorRequested) {
            startTiltSensorIfNeeded();
        }
        // 从系统设置修改权限切回应用时，主动同步最新定位授权级别给设置页
        if (webView != null) {
            dispatchLocationPermissionState(false);
        }
        dispatchSystemFontScaleIfChanged();
    }

    @Override
    protected void onPause() {
        stopTiltSensor();
        super.onPause();
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (diagnosticLog != null) diagnosticLog.recordMemory(this, "memory_trim", level);
    }

    @Override
    protected void onDestroy() {
        GenerationService.setActive(this, generationOwner, false);
        tiltSensorRequested = false;
        stopTiltSensor();
        if (cancelActiveLocation != null) {
            cancelActiveLocation.run();
            cancelActiveLocation = null;
        }
        mainHandler.removeCallbacksAndMessages(null);
        abortAllActiveExports();
        videoAudio.clear();
        if (agnesImageGeneration != null) {
            agnesImageGeneration.shutdown();
        }
        mediaExecutor.shutdownNow();
        destroyWebViewSafely(webView);
        webView = null;
        super.onDestroy();
    }

    private void closeQuietly(OutputStream out) {
        if (out == null) {
            return;
        }
        try {
            out.close();
        } catch (Throwable ignored) {
        }
    }

    private void cleanupExportSession(ActiveExportSession session, boolean deleteIncomplete) {
        if (session == null) {
            return;
        }
        closeQuietly(session.outputStream);
        if (!deleteIncomplete) {
            return;
        }
        if (session.mediaUri != null) {
            try {
                getContentResolver().delete(session.mediaUri, null, null);
            } catch (Throwable ignored) {
            }
        }
        if (session.targetFile != null && session.targetFile.exists()) {
            try {
                //noinspection ResultOfMethodCallIgnored
                session.targetFile.delete();
            } catch (Throwable ignored) {
            }
        }
    }

    private void abortAllActiveExports() {
        for (Integer key : new ArrayList<>(activeExports.keySet())) {
            ActiveExportSession session = activeExports.remove(key);
            cleanupExportSession(session, true);
        }
    }

    @SuppressWarnings("deprecation")
    private int getCurrentDisplayRotation() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Display display = getDisplay();
                return display != null ? display.getRotation() : Surface.ROTATION_0;
            }
            Display display = getWindowManager() != null ? getWindowManager().getDefaultDisplay() : null;
            return display != null ? display.getRotation() : Surface.ROTATION_0;
        } catch (Throwable ignored) {
            return Surface.ROTATION_0;
        }
    }

    private Sensor resolveTiltSensor() {
        if (sensorManager == null) {
            sensorManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        }
        if (sensorManager == null) {
            return null;
        }
        if (tiltSensor != null) {
            return tiltSensor;
        }
        int[] candidates = {
                Sensor.TYPE_GAME_ROTATION_VECTOR,
                Sensor.TYPE_ROTATION_VECTOR,
                Sensor.TYPE_GRAVITY,
                Sensor.TYPE_ACCELEROMETER
        };
        for (int type : candidates) {
            Sensor candidate = sensorManager.getDefaultSensor(type);
            if (candidate != null) {
                tiltSensor = candidate;
                return tiltSensor;
            }
        }
        return null;
    }

    private void startTiltSensorIfNeeded() {
        if (tiltSensorRegistered || isFinishing() || isDestroyed()) {
            return;
        }
        Sensor sensor = resolveTiltSensor();
        if (sensor == null || sensorManager == null) {
            return;
        }
        lastTiltDispatchNs = 0L;
        try {
            tiltSensorRegistered = sensorManager.registerListener(
                    tiltSensorListener,
                    sensor,
                    SensorManager.SENSOR_DELAY_GAME
            );
        } catch (Throwable ignored) {
            tiltSensorRegistered = false;
        }
    }

    private void stopTiltSensor() {
        if (tiltSensorRegistered && sensorManager != null) {
            try {
                sensorManager.unregisterListener(tiltSensorListener);
            } catch (Throwable ignored) {
            }
        }
        tiltSensorRegistered = false;
        tiltDispatchInFlight = false;
        lastTiltDispatchNs = 0L;
    }

    private WebResourceResponse errorTextResponse(int statusCode, String reason, String body) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Access-Control-Allow-Origin", APP_ORIGIN);
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse(
                "text/plain",
                "UTF-8",
                statusCode,
                reason,
                headers,
                new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8))
        );
    }

    private WebResourceResponse proxyExternalGet(WebResourceRequest request, Uri requestUri) {
        if (!"GET".equalsIgnoreCase(request.getMethod())) {
            return errorTextResponse(405, "Method Not Allowed", "Method Not Allowed");
        }
        String rawUrl = requestUri.getQueryParameter("url");
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            return errorTextResponse(400, "Bad Request", "Missing url");
        }
        HttpURLConnection conn = null;
        try {
            URL currentUrl = new URL(rawUrl.trim());
            for (int redirects = 0; redirects < 6; redirects++) {
                String scheme = currentUrl.getProtocol().toLowerCase(Locale.US);
                if (!"http".equals(scheme) && !"https".equals(scheme)) {
                    return errorTextResponse(400, "Bad Request", "Unsupported URL scheme");
                }
                if (APP_HOST.equalsIgnoreCase(currentUrl.getHost())) {
                    return errorTextResponse(400, "Bad Request", "Invalid target host");
                }
                conn = (HttpURLConnection) currentUrl.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("Accept", "*/*");
                conn.setRequestProperty("User-Agent", cachedUserAgent);
                int status = conn.getResponseCode();
                if (status == HttpURLConnection.HTTP_MOVED_PERM
                        || status == HttpURLConnection.HTTP_MOVED_TEMP
                        || status == HttpURLConnection.HTTP_SEE_OTHER
                        || status == 307
                        || status == 308) {
                    String location = conn.getHeaderField("Location");
                    conn.disconnect();
                    conn = null;
                    if (location == null || location.isEmpty()) {
                        return errorTextResponse(502, "Bad Gateway", "Redirect missing Location");
                    }
                    currentUrl = new URL(currentUrl, location);
                    continue;
                }

                String reason = conn.getResponseMessage();
                if (reason == null || reason.trim().isEmpty()) {
                    reason = status >= 400 ? "Error" : "OK";
                } else {
                    reason = reason.replace('\r', ' ').replace('\n', ' ').trim();
                }

                String rawContentType = conn.getContentType();
                String mimeType = "application/octet-stream";
                String encoding = null;
                if (rawContentType != null && !rawContentType.trim().isEmpty()) {
                    String[] parts = rawContentType.split(";");
                    if (parts[0] != null && !parts[0].trim().isEmpty()) {
                        mimeType = parts[0].trim();
                    }
                    for (int i = 1; i < parts.length; i++) {
                        String part = parts[i].trim();
                        if (part.toLowerCase(Locale.US).startsWith("charset=")) {
                            encoding = part.substring(8).trim().replace("\"", "");
                            break;
                        }
                    }
                }

                InputStream rawStream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                Map<String, String> headers = new HashMap<>();
                headers.put("Access-Control-Allow-Origin", APP_ORIGIN);
                headers.put("Cache-Control", "no-store");
                long contentLength = conn.getContentLengthLong();
                if (contentLength >= 0) {
                    headers.put("Content-Length", String.valueOf(contentLength));
                    // WebView 可能过滤拦截响应的 Content-Length，通过自定义头保留下载总量。
                    headers.put("X-Archive-Content-Length", String.valueOf(contentLength));
                }

                if (rawStream == null) {
                    conn.disconnect();
                    return new WebResourceResponse(
                            mimeType,
                            encoding,
                            status,
                            reason,
                            headers,
                            new ByteArrayInputStream(new byte[0])
                    );
                }

                final HttpURLConnection activeConn = conn;
                InputStream wrappedStream = new FilterInputStream(rawStream) {
                    @Override
                    public void close() throws IOException {
                        try {
                            super.close();
                        } finally {
                            activeConn.disconnect();
                        }
                    }
                };
                return new WebResourceResponse(mimeType, encoding, status, reason, headers, wrappedStream);
            }
            return errorTextResponse(502, "Bad Gateway", "Too many redirects");
        } catch (Exception e) {
            if (conn != null) {
                conn.disconnect();
            }
            Log.w("ApiDemoProxy", "Proxy GET failed", e);
            String msg = e.getMessage() != null ? e.getMessage() : "Download failed";
            return errorTextResponse(502, "Bad Gateway", msg);
        }
    }

    private WebResourceResponse notFoundResponse() {
        return new WebResourceResponse(
                "text/plain",
                "UTF-8",
                404,
                "Not Found",
                null,
                new ByteArrayInputStream("Not Found".getBytes(StandardCharsets.UTF_8))
        );
    }

    private WebResourceResponse serveMediaUri(String id, boolean thumbnail) {
        Uri mediaUri = recentMediaUris.get(id);
        if (mediaUri == null) {
            return notFoundResponse();
        }
        try {
            InputStream stream = thumbnail ? openThumbnail(mediaUri) : getContentResolver().openInputStream(mediaUri);
            if (stream == null) {
                return notFoundResponse();
            }
            String mimeType = thumbnail ? "image/jpeg" : getContentResolver().getType(mediaUri);
            if (mimeType == null || mimeType.isEmpty()) {
                mimeType = "image/jpeg";
            }
            WebResourceResponse response = new WebResourceResponse(mimeType, null, stream);
            Map<String, String> headers = new HashMap<>();
            headers.put("Access-Control-Allow-Origin", APP_ORIGIN);
            headers.put("Cache-Control", "no-store");
            response.setResponseHeaders(headers);
            return response;
        } catch (Exception e) {
            return notFoundResponse();
        }
    }

    private boolean launchCameraChooser() {
        clearPendingCameraUri();
        try {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Images.Media.DISPLAY_NAME, "IMG_" + System.currentTimeMillis() + ".jpg");
            values.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES);
            }
            Uri uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                cancelFileCallback();
                return false;
            }
            pendingCameraUri = uri;
            Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            intent.putExtra(MediaStore.EXTRA_OUTPUT, uri);
            intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(intent, REQ_FILE_CHOOSER);
            return true;
        } catch (Exception e) {
            clearPendingCameraUri();
            cancelFileCallback();
            Toast.makeText(this, "无法打开相机", Toast.LENGTH_SHORT).show();
            return false;
        }
    }

    private boolean launchGalleryChooser(WebChromeClient.FileChooserParams params) {
        boolean allowMultiple = params == null || params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                Intent intent = new Intent(MediaStore.ACTION_PICK_IMAGES);
                intent.setType("image/*");
                if (allowMultiple) {
                    intent.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, 9);
                }
                startActivityForResult(intent, REQ_FILE_CHOOSER);
                return true;
            } catch (Exception ignored) {
            }
        }
        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("image/*");
        if (allowMultiple) {
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        try {
            startActivityForResult(Intent.createChooser(intent, null), REQ_FILE_CHOOSER);
            return true;
        } catch (Exception e) {
            cancelFileCallback();
            return false;
        }
    }

    private boolean launchVideoChooser() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                Intent intent = new Intent(MediaStore.ACTION_PICK_IMAGES);
                intent.setType("video/*");
                startActivityForResult(intent, REQ_FILE_CHOOSER);
                return true;
            } catch (ActivityNotFoundException ignored) {
            }
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("video/*");
        try {
            startActivityForResult(intent, REQ_FILE_CHOOSER);
        } catch (ActivityNotFoundException ignored) {
            cancelFileCallback();
        }
        return true;
    }

    private boolean launchGenericFileChooser(WebChromeClient.FileChooserParams params) {
        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        if (params != null && params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) {
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        try {
            startActivityForResult(Intent.createChooser(intent, null), REQ_FILE_CHOOSER);
            return true;
        } catch (Exception e) {
            cancelFileCallback();
            return false;
        }
    }

    private void cancelFileCallback() {
        videoAudio.releaseSelection(pendingVideoAudioSelection);
        pendingVideoAudioSelection = null;
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
        }
    }

    private void clearPendingCameraUri() {
        if (pendingCameraUri != null) {
            try {
                getContentResolver().delete(pendingCameraUri, null, null);
            } catch (Exception ignored) {
            }
            pendingCameraUri = null;
        }
    }

    private boolean checkGalleryPermission() {
        if (Build.VERSION.SDK_INT >= 34) {
            return checkSelfPermission("android.permission.READ_MEDIA_IMAGES") == PackageManager.PERMISSION_GRANTED
                    || checkSelfPermission("android.permission.READ_MEDIA_VISUAL_USER_SELECTED") == PackageManager.PERMISSION_GRANTED;
        }
        if (Build.VERSION.SDK_INT >= 33) {
            return checkSelfPermission("android.permission.READ_MEDIA_IMAGES") == PackageManager.PERMISSION_GRANTED;
        }
        return checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    private void loadRecentPhotosAsync(final int limit) {
        if (mediaExecutor.isShutdown()) {
            return;
        }
        try {
            mediaExecutor.execute(() -> {
                boolean granted = checkGalleryPermission();
                Map<String, Uri> uris = new HashMap<>();
                JSONArray photos = new JSONArray();
                if (granted) {
                    try {
                        queryRecentPhotos(limit, uris, photos);
                    } catch (SecurityException e) {
                        granted = false;
                        uris.clear();
                        photos = new JSONArray();
                    } catch (Exception e) {
                        Log.w("ApiDemoMedia", "Could not query recent photos", e);
                    }
                }
                recentMediaUris = uris;
                JSONObject result = new JSONObject();
                try {
                    result.put("granted", granted);
                    result.put("photos", photos);
                } catch (JSONException e) {
                    return;
                }
                dispatchCustomEventJson("android-recent-photos", result);
            });
        } catch (Throwable ignored) {
        }
    }

    private void queryRecentPhotos(int limit, Map<String, Uri> uris, JSONArray photos) throws JSONException {
        Uri collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
        String[] projection = {
                MediaStore.Images.Media._ID, MediaStore.Images.Media.DISPLAY_NAME, MediaStore.Images.Media.MIME_TYPE,
                MediaStore.Images.Media.DATE_ADDED, MediaStore.Images.Media.DATE_MODIFIED, MediaStore.Images.Media.SIZE
        };
        Bundle args = new Bundle();
        args.putString(ContentResolver.QUERY_ARG_SQL_SELECTION, MediaStore.Images.Media.SIZE + " > 0");
        args.putString(ContentResolver.QUERY_ARG_SQL_SORT_ORDER,
                MediaStore.Images.Media.DATE_ADDED + " DESC, " + MediaStore.Images.Media._ID + " DESC");
        args.putInt(ContentResolver.QUERY_ARG_LIMIT, limit);
        try (Cursor cursor = getContentResolver().query(collection, projection, args, null)) {
            if (cursor == null) {
                return;
            }
            int idCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID);
            int nameCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME);
            int mimeCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.MIME_TYPE);
            int modifiedCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_MODIFIED);
            int sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.SIZE);
            while (photos.length() < limit && cursor.moveToNext()) {
                long id = cursor.getLong(idCol);
                String idStr = String.valueOf(id);
                String name = cursor.getString(nameCol);
                String type = cursor.getString(mimeCol);
                String url = APP_ORIGIN + MEDIA_PREFIX + idStr;
                JSONObject item = new JSONObject();
                item.put("id", idStr);
                item.put("name", name == null || name.isEmpty() ? "image_" + idStr + ".jpg" : name);
                item.put("mimeType", type == null || type.isEmpty() ? "image/jpeg" : type);
                item.put("url", url);
                item.put("thumb", url + "?thumb=" + cursor.getLong(modifiedCol) + "-" + cursor.getLong(sizeCol));
                photos.put(item);
                uris.put(idStr, ContentUris.withAppendedId(collection, id));
            }
        }
    }

    // WebView 的资源请求在后台线程按需读取缩略图。原图只在用户选中后读取。
    @SuppressWarnings("deprecation")
    private InputStream openThumbnail(Uri uri) throws IOException {
        Bitmap bitmap = null;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                bitmap = getContentResolver().loadThumbnail(uri, new Size(200, 200), null);
            } else {
                bitmap = MediaStore.Images.Thumbnails.getThumbnail(
                        getContentResolver(), ContentUris.parseId(uri), MediaStore.Images.Thumbnails.MINI_KIND, null);
            }
            if (bitmap == null) {
                return null;
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            return bitmap.compress(Bitmap.CompressFormat.JPEG, 75, out)
                    ? new ByteArrayInputStream(out.toByteArray()) : null;
        } finally {
            if (bitmap != null && !bitmap.isRecycled()) {
                bitmap.recycle();
            }
        }
    }

    private void setupEdgeToEdge() {
        Window window = getWindow();
        View decor = window.getDecorView();
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false);
        } else {
            int flags = decor.getSystemUiVisibility()
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
            decor.setSystemUiVisibility(flags);
        }
        rootContainer.setOnApplyWindowInsetsListener((v, insets) -> {
            if (insets == null) {
                return null;
            }
            try {
                if (waitingForAnimTarget) {
                    // Android 规范保证：onPrepare() 与 onStart() 之间派发的 onApplyWindowInsets 即为本次动画的终态目标 Insets。
                    syncSafeAreasFromInsets(insets);
                    float density = getDisplayDensity();
                    int navBottomPx = extractNavBottomPx(insets);
                    int imeBottomPx = extractImeBottomPx(insets);
                    lastNavBottomPx = navBottomPx;
                    animTargetRaiseCss = imeBottomPx > navBottomPx
                            ? Math.max(0f, (imeBottomPx - navBottomPx) / density)
                            : 0f;
                    hasAnimTarget = true;
                    waitingForAnimTarget = false;
                } else if (imeAnimating) {
                    syncSafeAreasFromInsets(insets);
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                        && hasPendingImeInsetsChange(insets)) {
                    // 延迟确认是否进入 WindowInsetsAnimation，彻底避免 120Hz 下 onApplyWindowInsets 比 onPrepare 早到 1~3 帧时
                    // 提前发 dispatchImeEnd 闪现回原位，以及提前改写 isImeVisible / currentImeRaiseCss 引发后续动画方向反判。
                    syncSafeAreasFromInsets(insets);
                    pendingNonAnimInsets = insets;
                    mainHandler.removeCallbacks(applyPendingNonAnimInsets);
                    mainHandler.postDelayed(applyPendingNonAnimInsets, NON_ANIM_INSETS_DELAY_MS);
                } else {
                    pendingNonAnimInsets = null;
                    mainHandler.removeCallbacks(applyPendingNonAnimInsets);
                    applyWindowInsetsNow(insets, false);
                }
                return consumeBottomInsets(insets, Math.max(extractImeBottomPx(insets), lastNavBottomPx));
            } catch (Throwable ignored) {
                return insets;
            }
        });

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            rootContainer.setWindowInsetsAnimationCallback(new WindowInsetsAnimation.Callback(
                    WindowInsetsAnimation.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
                @Override
                public void onPrepare(WindowInsetsAnimation animation) {
                    if (animation == null || (animation.getTypeMask() & WindowInsets.Type.ime()) == 0) {
                        return;
                    }
                    try {
                        pendingNonAnimInsets = null;
                        mainHandler.removeCallbacks(applyPendingNonAnimInsets);
                        boolean wasEmpty = activeImeAnims.isEmpty();
                        // 每次新动画（含中途打断反转）都以当前实时高度为起点，并等待紧随其后的终态 onApplyWindowInsets
                        animStartRaiseCss = currentImeRaiseCss;
                        waitingForAnimTarget = true;
                        hasAnimTarget = false;
                        prevAnimRawRaiseCss = currentImeRaiseCss;
                        smoothedOpenVel = 0f;
                        prevAnimFrameNs = 0L;
                        if (wasEmpty) {
                            dispatchImePrepare();
                        }
                        activeImeAnims.add(animation);
                        imeAnimating = true;
                        mainHandler.removeCallbacks(imeAnimWatchdog);
                        mainHandler.postDelayed(imeAnimWatchdog, IME_ANIM_WATCHDOG_MS);
                    } catch (Throwable ignored) {
                    }
                }

                @Override
                public WindowInsetsAnimation.Bounds onStart(
                        WindowInsetsAnimation animation, WindowInsetsAnimation.Bounds bounds) {
                    try {
                        if (animation != null && (animation.getTypeMask() & WindowInsets.Type.ime()) != 0) {
                            waitingForAnimTarget = false;
                            float density = getDisplayDensity();
                            Insets upper = bounds != null ? bounds.getUpperBound() : null;
                            int upperBottom = upper != null ? upper.bottom : 0;
                            float upperRaiseCss = Math.max(0f, (upperBottom - lastNavBottomPx) / density);
                            float targetRaiseCss;
                            boolean opening;
                            if (hasAnimTarget) {
                                targetRaiseCss = animTargetRaiseCss;
                                opening = targetRaiseCss > animStartRaiseCss + 1f;
                            } else {
                                // 兜底：若个别系统未在 onPrepare 与 onStart 间派发 onApplyWindowInsets，根据起点高度判定方向
                                opening = animStartRaiseCss <= 1f && upperRaiseCss > 1f;
                                targetRaiseCss = opening ? upperRaiseCss : 0f;
                                animTargetRaiseCss = targetRaiseCss;
                            }
                            imeAnimOpening = opening;
                            prevAnimRawRaiseCss = currentImeRaiseCss;
                            smoothedOpenVel = 0f;
                            prevAnimFrameNs = 0L;
                            if (opening && targetRaiseCss > 80f) {
                                rememberKeyboardRaiseCss(Math.round(targetRaiseCss));
                            }
                            long rawDuration = animation.getDurationMillis();
                            long duration = rawDuration > 0 ? Math.max(180L, Math.min(360L, rawDuration)) : 220L;
                            dispatchImeStart(targetRaiseCss, duration, opening);
                        }
                    } catch (Throwable ignored) {
                    }
                    return bounds;
                }

                @Override
                public WindowInsets onProgress(WindowInsets insets, List<WindowInsetsAnimation> runningAnimations) {
                    if (insets == null) {
                        return null;
                    }
                    try {
                        boolean hasImeAnim = false;
                        if (runningAnimations != null) {
                            for (WindowInsetsAnimation anim : runningAnimations) {
                                if (anim != null && (anim.getTypeMask() & WindowInsets.Type.ime()) != 0) {
                                    hasImeAnim = true;
                                    break;
                                }
                            }
                        }
                        if (hasImeAnim) {
                            applyWindowInsetsNow(insets, true);
                        }
                        return consumeBottomInsets(insets, Math.max(extractImeBottomPx(insets), lastNavBottomPx));
                    } catch (Throwable ignored) {
                        return insets;
                    }
                }

                @Override
                public void onEnd(WindowInsetsAnimation animation) {
                    if (animation == null || (animation.getTypeMask() & WindowInsets.Type.ime()) == 0) {
                        return;
                    }
                    try {
                        activeImeAnims.remove(animation);
                        if (!activeImeAnims.isEmpty()) {
                            return;
                        }
                        mainHandler.removeCallbacks(imeAnimWatchdog);
                        imeAnimating = false;
                        imeAnimOpening = false;
                        waitingForAnimTarget = false;
                        hasAnimTarget = false;
                        animTargetRaiseCss = 0f;
                        smoothedOpenVel = 0f;
                        prevAnimFrameNs = 0L;
                        imeProgressInFlight = false;
                        pendingImeProgressRaiseCss = -1f;
                        if (rootContainer != null) {
                            WindowInsets rootInsets = rootContainer.getRootWindowInsets();
                            if (rootInsets != null) {
                                syncFinalWindowInsetsState(rootInsets);
                            }
                        }
                        if (isImeVisible && currentImeRaiseCss > 80f) {
                            rememberKeyboardRaiseCss(Math.round(currentImeRaiseCss));
                        }
                        lastDispatchedImeRaiseCss = currentImeRaiseCss;
                        dispatchImeEnd(currentImeRaiseCss, isImeVisible);
                    } catch (Throwable ignored) {
                    }
                }
            });
        }
        rootContainer.requestApplyInsets();
    }

    private void rememberKeyboardRaiseCss(int raiseCss) {
        if (raiseCss <= 80 || raiseCss == lastKnownImeRaiseCss) {
            return;
        }
        lastKnownImeRaiseCss = raiseCss;
        SharedPreferences prefs = getSharedPreferences(PREF_IME_LAYOUT, MODE_PRIVATE);
        prefs.edit().putInt(KEY_LAST_IME_RAISE_CSS, raiseCss).apply();
    }

    @SuppressWarnings("deprecation")
    private int extractStatusTopPx(WindowInsets insets) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return insets.getInsets(WindowInsets.Type.statusBars()).top;
        }
        return insets.getSystemWindowInsetTop();
    }

    @SuppressWarnings("deprecation")
    private int extractNavBottomPx(WindowInsets insets) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            int navBottom = insets.getInsets(WindowInsets.Type.navigationBars()).bottom;
            int tappableBottom = insets.getInsets(WindowInsets.Type.tappableElement()).bottom;
            return Math.max(navBottom, tappableBottom);
        }
        return Math.min(insets.getSystemWindowInsetBottom(), insets.getStableInsetBottom());
    }

    @SuppressWarnings("deprecation")
    private int extractImeBottomPx(WindowInsets insets) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return insets.getInsets(WindowInsets.Type.ime()).bottom;
        }
        int sysBottom = insets.getSystemWindowInsetBottom();
        int stableBottom = insets.getStableInsetBottom();
        return sysBottom > stableBottom ? sysBottom : 0;
    }

    private boolean hasPendingImeInsetsChange(WindowInsets insets) {
        int navBottomPx = extractNavBottomPx(insets);
        int imeBottomPx = extractImeBottomPx(insets);
        boolean nextVisible = imeBottomPx > navBottomPx;
        if (nextVisible != isImeVisible) {
            return true;
        }
        if (!nextVisible) {
            return false;
        }
        float nextRaiseCss = Math.max(0f, (imeBottomPx - navBottomPx) / getDisplayDensity());
        return Math.abs(nextRaiseCss - currentImeRaiseCss) >= 0.5f;
    }

    private float getDisplayDensity() {
        float density = getResources().getDisplayMetrics().density;
        return density > 0f ? density : 1f;
    }

    private void syncSafeAreasFromInsets(WindowInsets insets) {
        float density = getDisplayDensity();
        int navBottomPx = extractNavBottomPx(insets);
        lastNavBottomPx = navBottomPx;
        int nextSafeTop = Math.round(extractStatusTopPx(insets) / density);
        int nextSafeBottom = Math.round(navBottomPx / density);
        if (nextSafeTop != safeTopCss || nextSafeBottom != safeBottomCss) {
            safeTopCss = nextSafeTop;
            safeBottomCss = nextSafeBottom;
            syncSafeAreaToWeb();
        }
    }

    /** 仅同步终态 Insets 到原生状态与安全区变量，不重复发送 progress，交由紧随其后的 dispatchImeEnd 一次落位 */
    private void syncFinalWindowInsetsState(WindowInsets insets) {
        float density = getDisplayDensity();
        int topPx = extractStatusTopPx(insets);
        int navBottomPx = extractNavBottomPx(insets);
        int imeBottomPx = extractImeBottomPx(insets);
        lastNavBottomPx = navBottomPx;
        isImeVisible = imeBottomPx > navBottomPx;
        currentImeRaiseCss = isImeVisible ? Math.max(0f, (imeBottomPx - navBottomPx) / density) : 0f;
        int nextSafeTop = Math.round(topPx / density);
        int nextSafeBottom = Math.round(navBottomPx / density);
        boolean safeChanged = nextSafeTop != safeTopCss || nextSafeBottom != safeBottomCss;
        safeTopCss = nextSafeTop;
        safeBottomCss = nextSafeBottom;
        if (safeChanged && webView != null) {
            syncSafeAreaToWeb();
        }
    }

    private void applyWindowInsetsNow(WindowInsets insets, boolean fromAnimation) {
        float density = getDisplayDensity();
        int topPx = extractStatusTopPx(insets);
        int navBottomPx = extractNavBottomPx(insets);
        int imeBottomPx = extractImeBottomPx(insets);
        lastNavBottomPx = navBottomPx;

        boolean prevVisible = isImeVisible;
        isImeVisible = imeBottomPx > navBottomPx;
        // WebView 始终保持全屏物理尺寸，不再在键盘动画期间逐帧 setPadding 触发 WebView.onSizeChanged，
        // 仅将高出导航栏的键盘实时 CSS 像素高度同步给网页侧做纯 GPU transform 位移。
        float raiseCss = isImeVisible ? Math.max(0f, (imeBottomPx - navBottomPx) / density) : 0f;
        currentImeRaiseCss = raiseCss;
        int nextSafeTop = Math.round(topPx / density);
        int nextSafeBottom = Math.round(navBottomPx / density);
        boolean safeChanged = nextSafeTop != safeTopCss || nextSafeBottom != safeBottomCss;
        safeTopCss = nextSafeTop;
        safeBottomCss = nextSafeBottom;

        if (isImeVisible && !imeAnimating && raiseCss > 80f) {
            rememberKeyboardRaiseCss(Math.round(raiseCss));
        }

        if (safeChanged && webView != null) {
            syncSafeAreaToWeb();
        }
        if (fromAnimation) {
            float effectiveRaise = raiseCss;
            if (imeAnimating) {
                long nowNs = System.nanoTime();
                float rawDelta = raiseCss - prevAnimRawRaiseCss;
                // 运行期方向自纠：只要检测到键盘高度实际在回落，立即退出弹出前瞻，杜绝任何方向误判下的死锁顿挫
                if (imeAnimOpening && prevAnimFrameNs != 0L && rawDelta < -0.5f) {
                    imeAnimOpening = false;
                    smoothedOpenVel = 0f;
                }
                if (imeAnimOpening && raiseCss > 0f && animTargetRaiseCss > 0f) {
                    if (prevAnimFrameNs != 0L) {
                        float dtMs = (nowNs - prevAnimFrameNs) / 1_000_000f;
                        if (dtMs >= 3f && dtMs <= 45f && rawDelta > 0f) {
                            float instVel = Math.min(MAX_IME_LEAD_VEL, rawDelta / dtMs);
                            smoothedOpenVel = smoothedOpenVel <= 0f
                                    ? instVel
                                    : (smoothedOpenVel * 0.45f + instVel * 0.55f);
                        } else if (rawDelta <= 0f) {
                            smoothedOpenVel *= 0.5f;
                        }
                    }
                    float leadPx = Math.min(MAX_IME_OPEN_LEAD_PX, smoothedOpenVel * IME_OPEN_LEAD_MS);
                    float predicted = Math.min(animTargetRaiseCss, raiseCss + leadPx);
                    // 仅在确凿单调上升且未越过终值时防止前瞻减速导致的微回缩，绝不锁死下降帧
                    if (rawDelta >= 0f && lastDispatchedImeRaiseCss >= 0f && lastDispatchedImeRaiseCss <= animTargetRaiseCss) {
                        effectiveRaise = Math.max(lastDispatchedImeRaiseCss, predicted);
                    } else {
                        effectiveRaise = predicted;
                    }
                }
                prevAnimFrameNs = nowNs;
                prevAnimRawRaiseCss = raiseCss;
            }
            if (Math.abs(effectiveRaise - lastDispatchedImeRaiseCss) >= 0.25f) {
                lastDispatchedImeRaiseCss = effectiveRaise;
                dispatchImeProgress(effectiveRaise);
            }
            return;
        }
        if (!prevVisible && isImeVisible) {
            lastDispatchedImeRaiseCss = raiseCss;
            dispatchImeInstant(raiseCss, true);
        } else if (prevVisible && !isImeVisible) {
            lastDispatchedImeRaiseCss = 0f;
            dispatchImeEnd(0f, false);
        } else if (isImeVisible && Math.abs(raiseCss - lastDispatchedImeRaiseCss) >= 0.5f) {
            lastDispatchedImeRaiseCss = raiseCss;
            dispatchImeEnd(raiseCss, true);
        }
    }

    @SuppressWarnings("deprecation")
    private WindowInsets consumeBottomInsets(WindowInsets insets, int consumedBottomPx) {
        if (insets == null) {
            return null;
        }
        int safeBottom = Math.max(0, consumedBottomPx);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                WindowInsets base = safeBottom > 0 ? insets.inset(0, 0, 0, safeBottom) : insets;
                return new WindowInsets.Builder(base)
                        .setInsets(WindowInsets.Type.ime(), Insets.NONE)
                        .build();
            }
            if (safeBottom <= 0) {
                return insets;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                return insets.inset(0, 0, 0, safeBottom);
            }
            return insets.replaceSystemWindowInsets(
                    insets.getSystemWindowInsetLeft(),
                    insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(),
                    Math.max(0, insets.getSystemWindowInsetBottom() - safeBottom));
        } catch (Throwable ignored) {
            return insets;
        }
    }

    private String formatCssPx(float px) {
        return String.format(Locale.US, "%.2f", Math.max(0f, px));
    }

    private void dispatchImePrepare() {
        pendingImeProgressRaiseCss = -1f;
        safeEvaluateJs("window.__imeBridge&&window.__imeBridge.prepare();", null);
    }

    private void dispatchImeStart(float targetRaiseCss, long durationMs, boolean opening) {
        pendingImeProgressRaiseCss = -1f;
        safeEvaluateJs(
                "window.__imeBridge&&window.__imeBridge.start("
                        + formatCssPx(targetRaiseCss) + "," + durationMs + "," + opening + ");",
                null);
    }

    private void dispatchImeProgress(float raiseCss) {
        if (webView == null) {
            return;
        }
        if (imeProgressInFlight) {
            pendingImeProgressRaiseCss = raiseCss;
            return;
        }
        sendImeProgressNow(raiseCss);
    }

    private void sendImeProgressNow(float raiseCss) {
        if (webView == null) {
            imeProgressInFlight = false;
            pendingImeProgressRaiseCss = -1f;
            return;
        }
        imeProgressInFlight = true;
        pendingImeProgressRaiseCss = -1f;
        boolean dispatched = safeEvaluateJs(
                "window.__imeBridge&&window.__imeBridge.progress(" + formatCssPx(raiseCss) + ");",
                value -> {
                    imeProgressInFlight = false;
                    if (imeAnimating && pendingImeProgressRaiseCss >= 0f && webView != null) {
                        float next = pendingImeProgressRaiseCss;
                        pendingImeProgressRaiseCss = -1f;
                        sendImeProgressNow(next);
                    } else {
                        pendingImeProgressRaiseCss = -1f;
                    }
                });
        if (!dispatched) {
            imeProgressInFlight = false;
            pendingImeProgressRaiseCss = -1f;
        }
    }

    private void dispatchImeEnd(float finalRaiseCss, boolean visible) {
        imeProgressInFlight = false;
        pendingImeProgressRaiseCss = -1f;
        safeEvaluateJs(
                "window.__imeBridge&&window.__imeBridge.end("
                        + formatCssPx(finalRaiseCss) + "," + visible + ");",
                null);
    }

    private void dispatchImeInstant(float raiseCss, boolean visible) {
        imeProgressInFlight = false;
        pendingImeProgressRaiseCss = -1f;
        String px = formatCssPx(raiseCss);
        safeEvaluateJs(
                "window.__imeBridge&&(window.__imeBridge.start(" + px + ",180," + visible
                        + "),window.__imeBridge.end(" + px + "," + visible + "));",
                null);
    }

    private void syncSafeAreaToWeb() {
        String js = "document.documentElement.style.setProperty('--safe-top','" + safeTopCss + "px');"
                + "document.documentElement.style.setProperty('--safe-bottom','" + safeBottomCss + "px');";
        safeEvaluateJs(js, null);
    }

    private void injectThemeAndDownloadHooks() {
        syncSafeAreaToWeb();
        dispatchImeEnd(currentImeRaiseCss, isImeVisible);
        String js = "(function(){"
                + "if(window.__androidHooksInstalled)return;"
                + "window.__androidHooksInstalled=true;"
                + "var toneMap={soft:'#212124',balanced:'#18181a',deep:'#0e0e10',oled:'#000000'};"
                + "var syncTheme=function(){"
                + "var dark=Boolean(document.body&&document.body.hasAttribute('data-ds-dark-theme'));"
                + "var tone=(document.body&&document.body.getAttribute('data-ds-dark-tone'))||'balanced';"
                + "var bgHex=dark?(toneMap[tone]||'#18181a'):'#ffffff';"
                + "if(window.AndroidHost&&window.AndroidHost.onThemeChangedWithBg){window.AndroidHost.onThemeChangedWithBg(dark,bgHex);}"
                + "else if(window.AndroidHost&&window.AndroidHost.onThemeChanged){window.AndroidHost.onThemeChanged(dark);}"
                + "};"
                + "syncTheme();"
                + "if(document.body){new MutationObserver(syncTheme).observe(document.body,{attributes:true,attributeFilter:['data-ds-dark-theme','data-ds-dark-tone','class']});}"
                + "document.addEventListener('click',function(e){"
                + "var a=e.target&&e.target.closest?e.target.closest('a[download]'):null;"
                + "if(a&&a.href&&a.href.indexOf('blob:')===0&&window.AndroidHost){"
                + "e.preventDefault();"
                + "var name=a.getAttribute('download')||'chat-history.zip';"
                + "fetch(a.href).then(function(r){return r.blob();}).then(function(b){"
                + "var reader=new FileReader();"
                + "reader.onloadend=function(){"
                + "var res=String(reader.result||'');"
                + "var idx=res.indexOf(',');"
                + "if(idx!==-1){window.AndroidHost.saveBlobBase64(res.slice(idx+1),name,b.type||'application/zip');}"
                + "};"
                + "reader.readAsDataURL(b);"
                + "});"
                + "}"
                + "},true);"
                + "})();";
        safeEvaluateJs(js, null);
    }

    private void applySystemBarsTheme(boolean isDark) {
        Window window = getWindow();
        View decor = window.getDecorView();
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = decor.getWindowInsetsController();
            if (controller != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                controller.setSystemBarsAppearance(isDark ? 0 : mask, mask);
            }
        } else {
            int flags = decor.getSystemUiVisibility();
            int mask = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            if (isDark) {
                flags &= ~mask;
            } else {
                flags |= mask;
            }
            decor.setSystemUiVisibility(flags);
        }
    }

    private int getSavedDarkBgColor() {
        return getSharedPreferences(PREF_THEME_LAYOUT, MODE_PRIVATE)
                .getInt(KEY_DARK_BG_COLOR, APP_BG_COLOR_DARK);
    }

    private int parseHexBgColor(String hex, int fallback) {
        if (hex == null) {
            return fallback;
        }
        try {
            return Color.parseColor(hex.trim());
        } catch (IllegalArgumentException ignored) {
            return fallback;
        }
    }

    private void applyThemeBgOnUiThread(final boolean isDark, final int bgColor) {
        runOnUiThread(() -> {
            applySystemBarsTheme(isDark);
            if (rootContainer != null) {
                rootContainer.setBackgroundColor(bgColor);
            }
            if (webView != null) {
                webView.setBackgroundColor(bgColor);
            }
        });
    }

    private boolean tryStartActivity(Intent intent) {
        try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private void openExternalUri(Uri uri) {
        tryStartActivity(new Intent(Intent.ACTION_VIEW, uri));
    }

    private String guessMimeType(String path) {
        String lower = path.toLowerCase();
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "text/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".ttf")) return "font/ttf";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    private float readSystemFontScale() {
        float scale = getResources().getConfiguration().fontScale;
        return (Float.isFinite(scale) && scale > 0f) ? scale : 1.0f;
    }

    private void dispatchSystemFontScaleIfChanged() {
        float current = readSystemFontScale();
        if (lastDispatchedSystemFontScale > 0f && Math.abs(current - lastDispatchedSystemFontScale) < 0.001f) {
            return;
        }
        lastDispatchedSystemFontScale = current;
        safeEvaluateJs("window.dispatchEvent(new Event('os-font-scale-change'));", null);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        safeEvaluateJs("window.dispatchEvent(new Event('os-theme-change'));", null);
        dispatchSystemFontScaleIfChanged();
    }

    @Override
    public void onBackPressed() {
        if (webView == null || isDestroyed()) {
            super.onBackPressed();
            return;
        }
        String checkJs = "(function(){"
                + "var hasLayer=Boolean(document.querySelector('[role=\"dialog\"][aria-modal=\"true\"]')"
                + "||document.querySelector('[data-open=\"true\"]')"
                + "||document.querySelector('aside[class*=\"panel\"]')"
                + "||document.querySelector('[data-session-selecting=\"true\"]'));"
                + "if(hasLayer){"
                + "document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));"
                + "return true;"
                + "}"
                + "return false;"
                + "})()";
        boolean dispatched = safeEvaluateJs(checkJs, value -> {
            if (!"true".equals(value)) {
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) {
                        return;
                    }
                    try {
                        MainActivity.super.onBackPressed();
                    } catch (Throwable ignored) {
                    }
                });
            }
        });
        if (!dispatched && !isFinishing() && !isDestroyed()) {
            super.onBackPressed();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback == null) {
                clearPendingCameraUri();
                cancelFileCallback();
                return;
            }
            Uri[] results = null;
            if (pendingCameraUri != null) {
                if (resultCode == Activity.RESULT_OK) {
                    results = new Uri[]{pendingCameraUri};
                    pendingCameraUri = null;
                } else {
                    clearPendingCameraUri();
                }
            } else if (resultCode == Activity.RESULT_OK && data != null) {
                ClipData clipData = data.getClipData();
                if (clipData != null && clipData.getItemCount() > 0) {
                    results = new Uri[clipData.getItemCount()];
                    for (int i = 0; i < clipData.getItemCount(); i++) {
                        results[i] = clipData.getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            videoAudio.acceptSelection(pendingVideoAudioSelection,
                    results != null && results.length == 1 ? results[0] : null);
            pendingVideoAudioSelection = null;
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == REQ_AUDIO_PERMISSION) {
            if (pendingPermissionRequest != null) {
                if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                    pendingPermissionRequest.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                } else {
                    pendingPermissionRequest.deny();
                }
                pendingPermissionRequest = null;
            }
            return;
        }
        if (requestCode == REQ_GALLERY_PERMISSION) {
            loadRecentPhotosAsync(10);
            return;
        }
        if (requestCode == REQ_LOCATION_PERMISSION) {
            boolean granted = checkLocationPermission();
            boolean fineGranted = checkFineLocationPermission();
            long elapsed = lastLocationPermissionRequestAt > 0L
                    ? System.currentTimeMillis() - lastLocationPermissionRequestAt
                    : Long.MAX_VALUE;
            boolean hadCoarse = lastLocationPermissionHadCoarse;
            lastLocationPermissionRequestAt = 0L;
            lastLocationPermissionHadCoarse = false;
            boolean blockedUpgrade = !fineGranted && elapsed < 250L && (
                    hadCoarse || !shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_FINE_LOCATION)
            );
            dispatchLocationPermissionState(blockedUpgrade);
            Integer reqId = pendingLocationRequestId;
            pendingLocationRequestId = null;
            if (reqId != null) {
                if (granted) {
                    fetchCurrentLocationAsync(reqId);
                } else {
                    dispatchLocationError(reqId, "permission_denied", "Location permission denied");
                }
            }
            return;
        }
        if (requestCode == REQ_GEOLOCATION_PROMPT) {
            boolean granted = checkLocationPermission();
            if (pendingGeolocationCallback != null) {
                pendingGeolocationCallback.invoke(pendingGeolocationOrigin, granted, false);
                pendingGeolocationCallback = null;
                pendingGeolocationOrigin = null;
            }
            return;
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }

    private boolean checkFineLocationPermission() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean checkLocationPermission() {
        return checkFineLocationPermission()
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private String getLocationPermissionLevelInternal() {
        if (checkFineLocationPermission()) {
            return "fine";
        }
        if (checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
            return "coarse";
        }
        return "none";
    }

    private void dispatchLocationPermissionState(final boolean blockedUpgrade) {
        final boolean granted = checkLocationPermission();
        final boolean fineGranted = checkFineLocationPermission();
        final String level = getLocationPermissionLevelInternal();
        runOnUiThread(() -> safeEvaluateJs(
                "window.dispatchEvent(new CustomEvent('android-location-permission',{detail:{granted:"
                        + granted
                        + ",fineGranted:"
                        + fineGranted
                        + ",level:'"
                        + level
                        + "',blockedUpgrade:"
                        + blockedUpgrade
                        + "}}));",
                null
        ));
    }

    private boolean isSystemLocationEnabled(LocationManager manager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return manager.isLocationEnabled();
        }
        return manager.isProviderEnabled(LocationManager.GPS_PROVIDER)
                || manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
    }

    @SuppressWarnings("MissingPermission")
    private void fetchCurrentLocationAsync(final int requestId) {
        if (cancelActiveLocation != null) {
            cancelActiveLocation.run();
            cancelActiveLocation = null;
        }
        LocationManager manager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (manager == null) {
            dispatchLocationError(requestId, "unavailable", "Location service unavailable");
            return;
        }

        final boolean hasFine = checkFineLocationPermission();
        if (!hasFine && !checkLocationPermission()) {
            dispatchLocationError(requestId, "permission_denied", "Location permission denied");
            return;
        }
        if (!isSystemLocationEnabled(manager)) {
            dispatchLocationError(requestId, "location_disabled", "System location services are disabled");
            return;
        }

        List<String> providers = new ArrayList<>();
        // 仅在授予精确位置时使用 GPS_PROVIDER；仅大致位置时若强行注册 GPS 会被系统静默挂起并拖到超时
        if (hasFine && manager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
            providers.add(LocationManager.GPS_PROVIDER);
        }
        if (manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
            providers.add(LocationManager.NETWORK_PROVIDER);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && manager.isProviderEnabled(LocationManager.FUSED_PROVIDER)) {
            providers.add(LocationManager.FUSED_PROVIDER);
        }
        if (providers.isEmpty()) {
            Location fallback = pickBestLastKnownLocation(manager, hasFine);
            if (fallback != null) {
                resolveAndDispatchLocation(requestId, fallback, !hasFine);
                return;
            }
            if (!hasFine) {
                dispatchLocationError(
                        requestId,
                        "precise_location_required",
                        "Only approximate location permission is granted and no network fix is available"
                );
            } else {
                dispatchLocationError(requestId, "location_disabled", "System location services are disabled");
            }
            return;
        }

        final AtomicBoolean finished = new AtomicBoolean(false);
        final List<Runnable> cleanups = new ArrayList<>();
        final Runnable cleanupAll = () -> {
            List<Runnable> snapshot = new ArrayList<>(cleanups);
            cleanups.clear();
            for (Runnable cleanup : snapshot) {
                try {
                    cleanup.run();
                } catch (Exception ignored) {
                }
            }
        };

        final Runnable finishWithTimeout = () -> {
            if (!finished.compareAndSet(false, true)) {
                return;
            }
            cleanupAll.run();
            cancelActiveLocation = null;
            Location fallback = pickBestLastKnownLocation(manager, hasFine);
            if (fallback != null) {
                resolveAndDispatchLocation(requestId, fallback, !hasFine);
            } else if (!hasFine) {
                dispatchLocationError(
                        requestId,
                        "precise_location_required",
                        "Approximate location timed out; precise location permission is required"
                );
            } else {
                dispatchLocationError(requestId, "timeout", "Location request timed out");
            }
        };

        cancelActiveLocation = () -> {
            if (finished.compareAndSet(false, true)) {
                mainHandler.removeCallbacks(finishWithTimeout);
                cleanupAll.run();
            }
        };

        mainHandler.postDelayed(finishWithTimeout, hasFine ? 6500 : 2500);

        for (String provider : providers) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                CancellationSignal signal = new CancellationSignal();
                cleanups.add(signal::cancel);
                try {
                    manager.getCurrentLocation(provider, signal, mainHandler::post, location -> {
                        if (location != null && finished.compareAndSet(false, true)) {
                            mainHandler.removeCallbacks(finishWithTimeout);
                            cleanupAll.run();
                            cancelActiveLocation = null;
                            resolveAndDispatchLocation(requestId, location, !hasFine);
                        }
                    });
                } catch (Exception ignored) {
                }
            } else {
                LocationListener listener = new LocationListener() {
                    @Override
                    public void onLocationChanged(Location location) {
                        if (location != null && finished.compareAndSet(false, true)) {
                            mainHandler.removeCallbacks(finishWithTimeout);
                            cleanupAll.run();
                            cancelActiveLocation = null;
                            resolveAndDispatchLocation(requestId, location, !hasFine);
                        }
                    }

                    @Override
                    public void onStatusChanged(String p, int status, Bundle extras) {}

                    @Override
                    public void onProviderEnabled(String p) {}

                    @Override
                    public void onProviderDisabled(String p) {}
                };
                cleanups.add(() -> manager.removeUpdates(listener));
                try {
                    requestSingleUpdateLegacy(manager, provider, listener);
                } catch (Exception ignored) {
                }
            }
        }
    }

    @SuppressWarnings({"deprecation", "MissingPermission"})
    private void requestSingleUpdateLegacy(LocationManager manager, String provider, LocationListener listener) {
        manager.requestSingleUpdate(provider, listener, Looper.getMainLooper());
    }

    @SuppressWarnings("MissingPermission")
    private Location pickBestLastKnownLocation(LocationManager manager, boolean hasFine) {
        Location best = null;
        for (String provider : manager.getAllProviders()) {
            if (!hasFine && LocationManager.GPS_PROVIDER.equals(provider)) {
                continue;
            }
            try {
                Location candidate = manager.getLastKnownLocation(provider);
                if (candidate == null) {
                    continue;
                }
                if (best == null || candidate.getTime() > best.getTime()) {
                    best = candidate;
                }
            } catch (Exception ignored) {
            }
        }
        return best;
    }

    private void resolveAndDispatchLocation(final int requestId, final Location location, final boolean approximate) {
        if (mediaExecutor.isShutdown()) {
            dispatchLocationError(requestId, "unavailable", "Activity is closing");
            return;
        }
        try {
            mediaExecutor.execute(() -> {
                JSONObject payload = new JSONObject();
                try {
                    payload.put("requestId", requestId);
                    payload.put("ok", true);
                    payload.put("latitude", location.getLatitude());
                    payload.put("longitude", location.getLongitude());
                    if (approximate) {
                        payload.put("approximate", true);
                    }
                    if (location.hasAccuracy() && location.getAccuracy() > 0) {
                        payload.put("accuracy", location.getAccuracy());
                    }
                    long rawTs = location.getTime();
                    payload.put("timestamp", rawTs >= 1500000000000L ? rawTs : System.currentTimeMillis());

                    Address addr = reverseGeocode(location.getLatitude(), location.getLongitude());
                    if (addr != null) {
                        if (addr.getCountryName() != null) payload.put("country", addr.getCountryName());
                        if (addr.getAdminArea() != null) payload.put("province", addr.getAdminArea());
                        String city = addr.getLocality() != null ? addr.getLocality() : addr.getSubAdminArea();
                        if (city != null) payload.put("city", city);
                        if (addr.getSubLocality() != null) payload.put("district", addr.getSubLocality());
                        if (addr.getMaxAddressLineIndex() >= 0) {
                            payload.put("address", addr.getAddressLine(0));
                        }
                    }
                } catch (Exception ignored) {
                }
                dispatchLocationJson(payload);
            });
        } catch (Throwable ignored) {
            dispatchLocationError(requestId, "unavailable", "Location worker unavailable");
        }
    }

    @SuppressWarnings("deprecation")
    private Address reverseGeocode(double lat, double lon) {
        if (!Geocoder.isPresent()) {
            return null;
        }
        // 在无谷歌服务的环境下原生 Geocoder.getFromLocation 可能长时间阻塞，限时 1.5s 防拖慢工具响应
        final AtomicReference<Address> resolved = new AtomicReference<>();
        final CountDownLatch latch = new CountDownLatch(1);
        Thread worker = new Thread(() -> {
            try {
                Geocoder geocoder = new Geocoder(this, Locale.getDefault());
                List<Address> results = geocoder.getFromLocation(lat, lon, 1);
                if (results != null && !results.isEmpty()) {
                    resolved.set(results.get(0));
                }
            } catch (Exception ignored) {
            } finally {
                latch.countDown();
            }
        }, "reverse-geocode");
        worker.setDaemon(true);
        worker.start();
        try {
            latch.await(1500, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
        return resolved.get();
    }

    private void dispatchLocationError(int requestId, String errorCode, String message) {
        JSONObject payload = new JSONObject();
        try {
            payload.put("requestId", requestId);
            payload.put("ok", false);
            payload.put("errorCode", errorCode);
            payload.put("message", message);
        } catch (Exception ignored) {
        }
        dispatchLocationJson(payload);
    }

    private void dispatchLocationJson(final JSONObject payload) {
        final String json = payload.toString();
        runOnUiThread(() -> safeEvaluateJs(
                "window.dispatchEvent(new CustomEvent('android-location-result',{detail:" + json + "}));",
                null
        ));
    }

    private void dispatchCustomEventJson(final String eventName, final JSONObject payload) {
        final String json = payload.toString()
                .replace("\u2028", "\\u2028")
                .replace("\u2029", "\\u2029");
        runOnUiThread(() -> safeEvaluateJs(
                "window.dispatchEvent(new CustomEvent('" + eventName + "',{detail:" + json + "}));",
                null
        ));
    }

    private class AndroidBridge {
        @JavascriptInterface
        public void setGenerating(boolean active) {
            mainHandler.post(() -> {
                if (webView != null && !isDestroyed() && !isFinishing()) {
                    GenerationService.setActive(MainActivity.this, generationOwner, active);
                }
            });
        }

        /** 会话镜像：IndexedDB 被系统清理后，启动时用它回灌。 */
        @JavascriptInterface
        public String mirrorBeginFile(String id, String type, long size) {
            return AttachmentMirror.get(MainActivity.this).begin(id, type, size);
        }

        @JavascriptInterface
        public boolean mirrorAppendFile(String token, String data) {
            return AttachmentMirror.get(MainActivity.this).append(token, data);
        }

        @JavascriptInterface
        public boolean mirrorFinishFile(String token, boolean commit) {
            return AttachmentMirror.get(MainActivity.this).finish(token, commit);
        }

        @JavascriptInterface
        public String mirrorMissingFiles(String ids) {
            return AttachmentMirror.get(MainActivity.this).missing(ids);
        }

        @JavascriptInterface
        public boolean mirrorDeleteFiles(String ids) {
            return AttachmentMirror.get(MainActivity.this).delete(ids);
        }

        @JavascriptInterface
        public boolean mirrorPutSession(String id, long updatedAt, String payload) {
            try {
                SessionMirror.get(MainActivity.this).upsert(id, updatedAt, payload);
                return true;
            } catch (RuntimeException error) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean mirrorDelete(String payload) {
            try {
                SessionMirror.get(MainActivity.this).delete(payload);
                return true;
            } catch (Exception error) {
                return false;
            }
        }

        @JavascriptInterface
        public String mirrorListIds() {
            try {
                return SessionMirror.get(MainActivity.this).listIds();
            } catch (Exception error) {
                return null;
            }
        }

        @JavascriptInterface
        public String mirrorGetSession(String id) {
            try {
                return SessionMirror.get(MainActivity.this).getSession(id);
            } catch (RuntimeException error) {
                return null;
            }
        }

        @JavascriptInterface
        public String mirrorGetMeta(String key) {
            try {
                return SessionMirror.get(MainActivity.this).getMeta(key);
            } catch (RuntimeException error) {
                return "";
            }
        }

        @JavascriptInterface
        public boolean mirrorPutMeta(String key, String value) {
            try {
                SessionMirror.get(MainActivity.this).putMeta(key, value);
                return true;
            } catch (RuntimeException error) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean mirrorClearSessions() {
            try {
                SessionMirror.get(MainActivity.this).clearSessions();
                return true;
            } catch (RuntimeException error) {
                return false;
            }
        }

        /** 本地会话库为空时，前端据此提示"可以从本机备份恢复"。返回 JSON 数组字符串。 */
        @JavascriptInterface
        public String listAutoBackups() {
            try {
                return AutoBackupFiles.listBackupsJson(MainActivity.this);
            } catch (RuntimeException ignored) {
                return "[]";
            }
        }

        @JavascriptInterface
        public void connectApiKeyStorage(String requestId) {
            if (requestId == null || requestId.length() != 36) {
                return;
            }
            runOnUiThread(() -> {
                if (!isDestroyed() && webView != null && APP_PAGE.equals(webView.getUrl())) {
                    apiKeyStorage.connect(webView, Uri.parse(APP_ORIGIN), requestId);
                }
            });
        }

        @JavascriptInterface
        public void connectImageGeneration(String requestId) {
            if (requestId == null || requestId.length() != 36) {
                return;
            }
            runOnUiThread(() -> {
                if (!isDestroyed() && webView != null && APP_PAGE.equals(webView.getUrl())) {
                    agnesImageGeneration.connect(webView, Uri.parse(APP_ORIGIN), requestId);
                }
            });
        }

        @JavascriptInterface
        public boolean hasUrlDownloadProxy() {
            return true;
        }

        @JavascriptInterface
        public boolean isGlassRecoveryMode() {
            long lastExit = getSharedPreferences(PREF_RENDER, MODE_PRIVATE).getLong(KEY_RENDER_EXIT, 0L);
            long now = System.currentTimeMillis();
            if (lastExit > 0 && lastExit <= now && now - lastExit < GLASS_RECOVERY_MS) {
                return true;
            }
            // GPU 服务在应用进程内。原生崩溃可能跳过 onRenderProcessGone，仅按时间短暂保护，
            // 不将崩溃归因于玻璃，也不将普通后台回收、更新、强停视为图形故障。
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                try {
                    ActivityManager am = getSystemService(ActivityManager.class);
                    if (am == null) return false;
                    String pkg = getPackageName();
                    for (ApplicationExitInfo exit : am.getHistoricalProcessExitReasons(pkg, 0, 8)) {
                        long age = now - exit.getTimestamp();
                        if (age >= 0 && age < GLASS_RECOVERY_MS && pkg.equals(exit.getProcessName())
                                && exit.getReason() == ApplicationExitInfo.REASON_CRASH_NATIVE) {
                            return true;
                        }
                    }
                } catch (RuntimeException ignored) {
                    // 部分系统不提供退出历史，仍保留上面的 WebView 退出保护。
                }
            }
            return false;
        }

        @JavascriptInterface
        public int getAndroidSdkInt() {
            return Build.VERSION.SDK_INT;
        }

        @JavascriptInterface
        public int getWebViewMajorVersion() {
            return resolveWebViewMajorVersion();
        }

        @JavascriptInterface
        public String getWebViewPackageName() {
            return resolveWebViewPackageName();
        }

        @JavascriptInterface
        public boolean isLowRamDevice() {
            return isLowRamDeviceInternal();
        }

        @JavascriptInterface
        public String getSocModel() {
            return resolveSocModelInternal();
        }

        @JavascriptInterface
        public boolean supportsTiltSensor() {
            return resolveTiltSensor() != null;
        }

        @JavascriptInterface
        public void setTiltSensorEnabled(final boolean enabled) {
            runOnUiThread(() -> {
                tiltSensorRequested = enabled;
                if (enabled) {
                    startTiltSensorIfNeeded();
                } else {
                    stopTiltSensor();
                }
            });
        }

        @JavascriptInterface
        public boolean isKeyboardVisible() {
            return isImeVisible;
        }

        @JavascriptInterface
        public int getKeyboardHeightCss() {
            return lastKnownImeRaiseCss;
        }

        @JavascriptInterface
        public float getCurrentImeRaiseCss() {
            return currentImeRaiseCss;
        }

        @JavascriptInterface
        public void hideKeyboard() {
            runOnUiThread(() -> {
                if (webView == null) {
                    return;
                }
                webView.clearFocus();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    WindowInsetsController controller = webView.getWindowInsetsController();
                    if (controller != null) {
                        controller.hide(WindowInsets.Type.ime());
                    }
                }
                InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
                if (imm != null) {
                    imm.hideSoftInputFromWindow(webView.getWindowToken(), 0);
                }
            });
        }

        @JavascriptInterface
        public boolean isSystemDark() {
            return (getResources().getConfiguration().uiMode
                    & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        }

        @JavascriptInterface
        public float getSystemFontScale() {
            return readSystemFontScale();
        }

        @JavascriptInterface
        public void onThemeChanged(final boolean isDark) {
            applyThemeBgOnUiThread(isDark, isDark ? getSavedDarkBgColor() : Color.WHITE);
        }

        @JavascriptInterface
        public void onThemeChangedWithBg(final boolean isDark, final String bgHex) {
            int bgColor = Color.WHITE;
            if (isDark) {
                int parsed = parseHexBgColor(bgHex, getSavedDarkBgColor());
                bgColor = parsed;
                getSharedPreferences(PREF_THEME_LAYOUT, MODE_PRIVATE)
                        .edit()
                        .putInt(KEY_DARK_BG_COLOR, parsed)
                        .apply();
            }
            applyThemeBgOnUiThread(isDark, bgColor);
        }

        @JavascriptInterface
        public void setNextPickerMode(String mode) {
            videoAudio.releaseSelection(nextVideoAudioSelection);
            nextVideoAudioSelection = null;
            if ("camera".equals(mode) || "gallery".equals(mode) || "file".equals(mode) || "video".equals(mode)) {
                nextPickerMode = mode;
            } else {
                nextPickerMode = "file";
            }
        }

        @JavascriptInterface
        public boolean supportsVideoAudio() {
            return true;
        }

        @JavascriptInterface
        public boolean prepareVideoAudioPicker(String selectionId) {
            if (!videoAudio.reserveSelection(selectionId)) {
                return false;
            }
            videoAudio.releaseSelection(nextVideoAudioSelection);
            nextVideoAudioSelection = selectionId;
            nextPickerMode = "video";
            return true;
        }

        @JavascriptInterface
        public void releaseVideoAudioSelection(String selectionId) {
            videoAudio.releaseSelection(selectionId);
        }

        @JavascriptInterface
        public boolean prepareVideoAudioRequest(String selectionId, String requestId) {
            return videoAudio.reserveRequest(selectionId, requestId);
        }

        @JavascriptInterface
        public void cancelVideoAudioRequest(String requestId) {
            videoAudio.cancelRequest(requestId);
        }

        @JavascriptInterface
        public boolean hasGalleryPermission() {
            return checkGalleryPermission();
        }

        @JavascriptInterface
        public void requestGalleryPermission() {
            runOnUiThread(() -> {
                if (checkGalleryPermission()) {
                    loadRecentPhotosAsync(10);
                    return;
                }
                if (Build.VERSION.SDK_INT >= 34) {
                    requestPermissions(
                            new String[]{
                                    "android.permission.READ_MEDIA_IMAGES",
                                    "android.permission.READ_MEDIA_VISUAL_USER_SELECTED"
                            },
                            REQ_GALLERY_PERMISSION
                    );
                } else if (Build.VERSION.SDK_INT >= 33) {
                    requestPermissions(
                            new String[]{"android.permission.READ_MEDIA_IMAGES"},
                            REQ_GALLERY_PERMISSION
                    );
                } else {
                    requestPermissions(
                            new String[]{Manifest.permission.READ_EXTERNAL_STORAGE},
                            REQ_GALLERY_PERMISSION
                    );
                }
            });
        }

        @JavascriptInterface
        public void requestRecentPhotos(int limit) {
            loadRecentPhotosAsync(Math.max(1, Math.min(limit, 20)));
        }

        @JavascriptInterface
        public boolean hasLocationPermission() {
            return checkLocationPermission();
        }

        @JavascriptInterface
        public String getLocationPermissionLevel() {
            return getLocationPermissionLevelInternal();
        }

        @JavascriptInterface
        public void openAppLocationSettings() {
            runOnUiThread(() -> {
                Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.fromParts("package", getPackageName(), null));
                tryStartActivity(intent);
            });
        }

        @JavascriptInterface
        public void requestLocationPermission() {
            runOnUiThread(() -> {
                // 仅在已经获得精确位置时直接确认；如果此前只给了大致位置，继续向系统申请升级
                if (checkFineLocationPermission()) {
                    dispatchLocationPermissionState(false);
                    return;
                }
                lastLocationPermissionHadCoarse = checkLocationPermission();
                lastLocationPermissionRequestAt = System.currentTimeMillis();
                requestPermissions(
                        new String[]{
                                Manifest.permission.ACCESS_FINE_LOCATION,
                                Manifest.permission.ACCESS_COARSE_LOCATION
                        },
                        REQ_LOCATION_PERMISSION
                );
            });
        }

        @JavascriptInterface
        public void requestCurrentLocation(final int requestId) {
            runOnUiThread(() -> {
                if (!checkLocationPermission()) {
                    pendingLocationRequestId = requestId;
                    lastLocationPermissionHadCoarse = false;
                    lastLocationPermissionRequestAt = System.currentTimeMillis();
                    requestPermissions(
                            new String[]{
                                    Manifest.permission.ACCESS_FINE_LOCATION,
                                    Manifest.permission.ACCESS_COARSE_LOCATION
                            },
                            REQ_LOCATION_PERMISSION
                    );
                    return;
                }
                fetchCurrentLocationAsync(requestId);
            });
        }

    private String sanitizeDownloadName(String fileName) {
        if (fileName == null) {
            return "deepseek_data.zip";
        }
        String clean = fileName.replaceAll("[/\\\\:*?\"<>|\\r\\n]", "_").trim();
        return clean.isEmpty() || ".".equals(clean) || "..".equals(clean) ? "deepseek_data.zip" : clean;
    }

    private File resolveUniqueDownloadFile(File dir, String fileName) {
        File candidate = new File(dir, fileName);
        if (!candidate.exists()) {
            return candidate;
        }
        int dot = fileName.lastIndexOf('.');
        String stem = dot > 0 ? fileName.substring(0, dot) : fileName;
        String ext = dot > 0 ? fileName.substring(dot) : "";
        for (int i = 1; i < 1000; i++) {
            File next = new File(dir, stem + " (" + i + ")" + ext);
            if (!next.exists()) {
                return next;
            }
        }
        return new File(dir, stem + "_" + System.currentTimeMillis() + ext);
    }

    @SuppressWarnings("deprecation")
    private ActiveExportSession openExportSession(int requestId, String rawFileName, String rawMimeType) throws IOException {
        return openExportSession(requestId, rawFileName, rawMimeType, false);
    }

    @SuppressWarnings("deprecation")
    private ActiveExportSession openExportSession(int requestId, String rawFileName, String rawMimeType,
            boolean autoBackup) throws IOException {
        String safeName = sanitizeDownloadName(rawFileName);
        String safeMime = (rawMimeType == null || rawMimeType.trim().isEmpty())
                ? "application/zip"
                : rawMimeType.trim();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
            values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
            values.put(MediaStore.Downloads.RELATIVE_PATH,
                    autoBackup ? AutoBackupFiles.RELATIVE_PATH : Environment.DIRECTORY_DOWNLOADS);
            values.put(MediaStore.Downloads.IS_PENDING, 1);

            Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                throw new IOException("无法创建下载目录文件");
            }
            try {
                OutputStream rawOut = getContentResolver().openOutputStream(uri, "w");
                if (rawOut == null) {
                    throw new IOException("无法打开下载输出流");
                }
                return new ActiveExportSession(
                        requestId,
                        safeName,
                        uri,
                        null,
                        new BufferedOutputStream(rawOut, 65536),
                        autoBackup
                );
            } catch (Throwable t) {
                try {
                    getContentResolver().delete(uri, null, null);
                } catch (Throwable ignored) {
                }
                if (t instanceof IOException) {
                    throw (IOException) t;
                }
                throw new IOException(t.getMessage() != null ? t.getMessage() : "无法打开下载输出流", t);
            }
        }

        if (autoBackup) {
            File downloads = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (downloads == null) {
                throw new IOException("自动备份目录不可用");
            }
            File directory = new File(downloads, AutoBackupFiles.SUBDIRECTORY);
            if (!directory.isDirectory() && !directory.mkdirs()) {
                throw new IOException("无法创建自动备份目录");
            }
            File temporary = File.createTempFile("abyss-auto-", ".part", directory);
            try {
                return new ActiveExportSession(requestId, safeName, null, temporary,
                        new BufferedOutputStream(new FileOutputStream(temporary), 65536), true);
            } catch (IOException | RuntimeException error) {
                temporary.delete();
                throw error;
            }
        }

        File targetDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        if (!targetDir.exists() && !targetDir.mkdirs()) {
            targetDir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        }
        if (targetDir == null) {
            throw new IOException("下载目录不可用");
        }
        File targetFile;
        OutputStream rawOut;
        try {
            targetFile = resolveUniqueDownloadFile(targetDir, safeName);
            rawOut = new FileOutputStream(targetFile);
        } catch (SecurityException | IOException unavailable) {
            File appDir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (appDir == null || (!appDir.exists() && !appDir.mkdirs())) {
                throw new IOException("没有下载目录写入权限", unavailable);
            }
            targetFile = resolveUniqueDownloadFile(appDir, safeName);
            rawOut = new FileOutputStream(targetFile);
        }
        return new ActiveExportSession(
                requestId,
                targetFile.getName(),
                null,
                targetFile,
                new BufferedOutputStream(rawOut, 65536)
        );
    }

    @SuppressWarnings("deprecation")
    private String[] finalizeExportSession(ActiveExportSession session) throws IOException {
        try {
            session.outputStream.flush();
            session.outputStream.close();
        } catch (Throwable t) {
            cleanupExportSession(session, true);
            if (t instanceof IOException) {
                throw (IOException) t;
            }
            throw new IOException(t.getMessage() != null ? t.getMessage() : "写入文件失败", t);
        }

        boolean autoBackup = session.autoBackupCrc != null;
        if (autoBackup) {
            try (InputStream input = session.mediaUri != null
                    ? getContentResolver().openInputStream(session.mediaUri)
                    : new FileInputStream(session.targetFile)) {
                AutoBackupFiles.verify(input, session.bytesWritten, session.autoBackupCrc.getValue());
            }
        }
        if (session.mediaUri != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                ContentValues ready = new ContentValues();
                ready.put(MediaStore.Downloads.IS_PENDING, 0);
                int updated = getContentResolver().update(session.mediaUri, ready, null, null);
                if (autoBackup && updated != 1) {
                    throw new IOException("无法发布自动备份");
                }
            } catch (Throwable t) {
                cleanupExportSession(session, true);
                throw new IOException(t.getMessage() != null ? t.getMessage() : "提交下载文件失败", t);
            }

            String actualName = session.safeName;
            if (autoBackup) {
                AutoBackupFiles.pruneDownloads(MainActivity.this, session.mediaUri);
            }
            String actualPath = (autoBackup ? AutoBackupFiles.RELATIVE_PATH
                    : Environment.DIRECTORY_DOWNLOADS + "/") + session.safeName;
            String[] projection = {
                    MediaStore.Downloads.DISPLAY_NAME,
                    MediaStore.Downloads.RELATIVE_PATH,
                    MediaStore.MediaColumns.DATA
            };
            try (Cursor cursor = getContentResolver().query(session.mediaUri, projection, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    int nameIdx = cursor.getColumnIndex(MediaStore.Downloads.DISPLAY_NAME);
                    int relIdx = cursor.getColumnIndex(MediaStore.Downloads.RELATIVE_PATH);
                    int dataIdx = cursor.getColumnIndex(MediaStore.MediaColumns.DATA);
                    if (nameIdx >= 0 && cursor.getString(nameIdx) != null) {
                        actualName = cursor.getString(nameIdx);
                    }
                    String dataPath = dataIdx >= 0 ? cursor.getString(dataIdx) : null;
                    if (dataPath != null && !dataPath.trim().isEmpty()) {
                        actualPath = dataPath.trim();
                    } else {
                        String relPath = relIdx >= 0 ? cursor.getString(relIdx) : Environment.DIRECTORY_DOWNLOADS;
                        if (relPath == null || relPath.isEmpty()) {
                            relPath = Environment.DIRECTORY_DOWNLOADS;
                        }
                        if (!relPath.endsWith("/")) {
                            relPath = relPath + "/";
                        }
                        actualPath = relPath + actualName;
                    }
                }
            } catch (Throwable ignored) {
            }
            return new String[]{actualName, actualPath};
        }

        if (session.targetFile != null) {
            if (autoBackup) {
                File finalFile = resolveUniqueDownloadFile(session.targetFile.getParentFile(), session.safeName);
                if (!session.targetFile.renameTo(finalFile)) {
                    throw new IOException("无法发布自动备份");
                }
                AutoBackupFiles.pruneDirectory(finalFile);
                return new String[]{finalFile.getName(), finalFile.getAbsolutePath()};
            }
            return new String[]{session.targetFile.getName(), session.targetFile.getAbsolutePath()};
        }
        return new String[]{session.safeName, Environment.DIRECTORY_DOWNLOADS + "/" + session.safeName};
    }

    private String[] writeBytesToDownloads(byte[] bytes, String rawFileName, String rawMimeType) throws IOException {
        ActiveExportSession session = openExportSession(-1, rawFileName, rawMimeType);
        try {
            session.outputStream.write(bytes);
        } catch (Throwable t) {
            cleanupExportSession(session, true);
            if (t instanceof IOException) {
                throw (IOException) t;
            }
            throw new IOException(t.getMessage() != null ? t.getMessage() : "写入文件失败", t);
        }
        return finalizeExportSession(session);
    }

    private String formatThrowableMessage(Throwable t, String fallback) {
        if (t instanceof OutOfMemoryError) {
            return "内存不足，无法完成导出";
        }
        String msg = t != null ? t.getMessage() : null;
        return (msg != null && !msg.trim().isEmpty()) ? msg : fallback;
    }

    private void dispatchExportJson(final JSONObject payload) {
        dispatchCustomEventJson("android-export-result", payload);
    }

    private void exportDiagnosticFile(int requestId, String fileName) {
        ActiveExportSession output = null;
        JSONObject result = new JSONObject();
        try {
            result.put("requestId", requestId);
            output = openExportSession(requestId, fileName, "application/x-ndjson");
            diagnosticLog.writeTo(output.outputStream);
            String[] saved = finalizeExportSession(output);
            result.put("fileName", saved[0]);
            result.put("path", saved[1]);
            result.put("ok", true);
        } catch (IOException | JSONException | RuntimeException error) {
            cleanupExportSession(output, true);
            sendDiagnosticExportFailure(requestId);
            return;
        }
        dispatchExportJson(result);
    }

    private void sendDiagnosticExportFailure(int requestId) {
        JSONObject result = new JSONObject();
        try {
            result.put("requestId", requestId);
            result.put("ok", false);
        } catch (JSONException ignored) {
        }
        dispatchExportJson(result);
    }

    private void dispatchExportStep(int requestId, int seq, boolean ok, String message) {
        JSONObject payload = new JSONObject();
        try {
            payload.put("requestId", requestId);
            payload.put("seq", seq);
            payload.put("ok", ok);
            if (message != null) {
                payload.put("message", message);
            }
        } catch (Throwable ignored) {
        }
        dispatchCustomEventJson("android-export-step", payload);
    }

    private void performSaveExportFile(int requestId, String base64, String fileName, String mimeType) {
        JSONObject payload = new JSONObject();
        try {
            payload.put("requestId", requestId);
            if (base64 == null) {
                throw new IOException("导出内容为空");
            }
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            String[] saved = writeBytesToDownloads(bytes, fileName, mimeType);
            payload.put("ok", true);
            payload.put("fileName", saved[0]);
            payload.put("path", saved[1]);
        } catch (Throwable t) {
            try {
                payload.put("ok", false);
                payload.put("message", formatThrowableMessage(t, "写入文件失败"));
            } catch (Throwable ignored) {
            }
        }
        dispatchExportJson(payload);
    }

        @JavascriptInterface
        public boolean supportsChunkedExport() {
            return true;
        }

        @JavascriptInterface
        public void beginExportFile(final int requestId, final String fileName, final String mimeType) {
            beginExport(requestId, fileName, mimeType, false);
        }

        @JavascriptInterface
        public void beginAutoSnapshotExport(int requestId, String fileName) {
            if (!AutoBackupFiles.isBackupName(fileName)) {
                dispatchExportStep(requestId, 0, false, "自动备份文件名无效");
                return;
            }
            beginExport(requestId, fileName, "application/zip", true);
        }

        private void beginExport(int requestId, String fileName, String mimeType, boolean autoBackup) {
            if (mediaExecutor.isShutdown()) {
                dispatchExportStep(requestId, 0, false, "应用正在退出");
                return;
            }
            try {
                mediaExecutor.execute(() -> {
                    ActiveExportSession previous = activeExports.remove(requestId);
                    cleanupExportSession(previous, true);
                    try {
                        ActiveExportSession session = openExportSession(requestId, fileName, mimeType, autoBackup);
                        activeExports.put(requestId, session);
                        dispatchExportStep(requestId, 0, true, null);
                    } catch (Throwable t) {
                        dispatchExportStep(requestId, 0, false, formatThrowableMessage(t, "无法创建导出文件"));
                    }
                });
            } catch (Throwable t) {
                dispatchExportStep(requestId, 0, false, formatThrowableMessage(t, "无法启动导出任务"));
            }
        }

        @JavascriptInterface
        public void writeExportChunk(final int requestId, final int seq, final String base64Chunk) {
            if (mediaExecutor.isShutdown()) {
                dispatchExportStep(requestId, seq, false, "应用正在退出");
                return;
            }
            try {
                mediaExecutor.execute(() -> {
                    ActiveExportSession session = activeExports.get(requestId);
                    if (session == null) {
                        dispatchExportStep(requestId, seq, false, "导出会话已失效");
                        return;
                    }
                    try {
                        if (base64Chunk != null && !base64Chunk.isEmpty()) {
                            byte[] bytes = Base64.decode(base64Chunk, Base64.DEFAULT);
                            if (bytes.length > 0) {
                                session.outputStream.write(bytes);
                                session.bytesWritten += bytes.length;
                            }
                        }
                        dispatchExportStep(requestId, seq, true, null);
                    } catch (Throwable t) {
                        activeExports.remove(requestId);
                        cleanupExportSession(session, true);
                        dispatchExportStep(requestId, seq, false, formatThrowableMessage(t, "写入导出分片失败"));
                    }
                });
            } catch (Throwable t) {
                dispatchExportStep(requestId, seq, false, formatThrowableMessage(t, "提交导出分片失败"));
            }
        }

        @JavascriptInterface
        public void finishExportFile(final int requestId) {
            if (mediaExecutor.isShutdown()) {
                JSONObject payload = new JSONObject();
                try {
                    payload.put("requestId", requestId);
                    payload.put("ok", false);
                    payload.put("message", "应用正在退出");
                } catch (Throwable ignored) {
                }
                dispatchExportJson(payload);
                return;
            }
            try {
                mediaExecutor.execute(() -> {
                    JSONObject payload = new JSONObject();
                    ActiveExportSession session = activeExports.remove(requestId);
                    try {
                        payload.put("requestId", requestId);
                        if (session == null) {
                            throw new IOException("导出会话已失效");
                        }
                        String[] saved = finalizeExportSession(session);
                        payload.put("ok", true);
                        payload.put("fileName", saved[0]);
                        payload.put("path", saved[1]);
                    } catch (Throwable t) {
                        cleanupExportSession(session, true);
                        try {
                            payload.put("ok", false);
                            payload.put("message", formatThrowableMessage(t, "保存导出文件失败"));
                        } catch (Throwable ignored) {
                        }
                    }
                    dispatchExportJson(payload);
                });
            } catch (Throwable t) {
                JSONObject payload = new JSONObject();
                try {
                    payload.put("requestId", requestId);
                    payload.put("ok", false);
                    payload.put("message", formatThrowableMessage(t, "提交导出任务失败"));
                } catch (Throwable ignored) {
                }
                dispatchExportJson(payload);
            }
        }

        @JavascriptInterface
        public void abortExportFile(final int requestId) {
            if (mediaExecutor.isShutdown()) {
                ActiveExportSession session = activeExports.remove(requestId);
                cleanupExportSession(session, true);
                return;
            }
            try {
                mediaExecutor.execute(() -> {
                    ActiveExportSession session = activeExports.remove(requestId);
                    cleanupExportSession(session, true);
                });
            } catch (Throwable ignored) {
                ActiveExportSession session = activeExports.remove(requestId);
                cleanupExportSession(session, true);
            }
        }

        @JavascriptInterface
        public void saveExportFile(final int requestId, final String base64, final String fileName, final String mimeType) {
            if (mediaExecutor.isShutdown()) {
                JSONObject payload = new JSONObject();
                try {
                    payload.put("requestId", requestId);
                    payload.put("ok", false);
                    payload.put("message", "应用正在退出");
                } catch (Throwable ignored) {
                }
                dispatchExportJson(payload);
                return;
            }
            try {
                mediaExecutor.execute(() -> performSaveExportFile(requestId, base64, fileName, mimeType));
            } catch (Throwable t) {
                JSONObject payload = new JSONObject();
                try {
                    payload.put("requestId", requestId);
                    payload.put("ok", false);
                    payload.put("message", formatThrowableMessage(t, "无法启动导出任务"));
                } catch (Throwable ignored) {
                }
                dispatchExportJson(payload);
            }
        }

        @JavascriptInterface
        public void appendDiagnosticDetails(String event, int status, int durationMs, String fields) {
            diagnosticLog.recordWebEvent(event, status, durationMs, fields);
        }

        @JavascriptInterface
        public void appendDiagnosticEvent(String event, int status, int durationMs) {
            diagnosticLog.recordWebEvent(event, status, durationMs);
        }

        @JavascriptInterface
        public void exportDiagnosticLog(int requestId, String fileName) {
            if (fileName == null || !fileName.matches("abyss-log-[0-9T-]{19}\\.jsonl")
                    || !DiagnosticLog.enqueue(() -> exportDiagnosticFile(requestId, fileName))) {
                sendDiagnosticExportFailure(requestId);
            }
        }

        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public boolean openSavedExportFolder(String kind, String exportedPath) {
            boolean backup = "backup".equals(kind);
            if (!backup && !"log".equals(kind) && !"billing".equals(kind)) {
                return false;
            }
            String relativeDirectory = backup
                    ? Environment.DIRECTORY_DOWNLOADS + "/" + AutoBackupFiles.SUBDIRECTORY
                    : Environment.DIRECTORY_DOWNLOADS;
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                File downloads = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (downloads != null && (backup || (exportedPath != null
                        && exportedPath.startsWith(downloads.getAbsolutePath() + File.separator)))) {
                    File directory = backup ? new File(downloads, AutoBackupFiles.SUBDIRECTORY) : downloads;
                    String root = Environment.getExternalStorageDirectory().getAbsolutePath() + File.separator;
                    String absoluteDirectory = directory.getAbsolutePath();
                    if (absoluteDirectory.startsWith(root)) {
                        relativeDirectory = absoluteDirectory.substring(root.length());
                    }
                }
            }
            Uri folder = DocumentsContract.buildDocumentUri(
                    "com.android.externalstorage.documents", "primary:" + relativeDirectory);
            Intent browse = new Intent(Intent.ACTION_VIEW);
            browse.setDataAndType(folder, DocumentsContract.Document.MIME_TYPE_DIR);
            if (tryStartActivity(browse)) {
                return true;
            }
            Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*")
                    .putExtra(DocumentsContract.EXTRA_INITIAL_URI, folder);
            return tryStartActivity(picker) || openDownloadsFolder();
        }

        @JavascriptInterface
        public boolean openDownloadsFolder() {
            if (tryStartActivity(new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS))) {
                return true;
            }
            Intent docsIntent = new Intent(Intent.ACTION_VIEW);
            docsIntent.setDataAndType(
                    Uri.parse("content://com.android.externalstorage.documents/document/primary%3ADownload"),
                    "vnd.android.document/directory"
            );
            if (tryStartActivity(docsIntent)) {
                return true;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                Intent filesIntent = Intent.makeMainSelectorActivity(
                        Intent.ACTION_MAIN,
                        Intent.CATEGORY_APP_FILES
                );
                if (tryStartActivity(filesIntent)) {
                    return true;
                }
            }
            return false;
        }

        @JavascriptInterface
        public void saveBlobBase64(final String base64, final String fileName, final String mimeType) {
            if (mediaExecutor.isShutdown()) {
                return;
            }
            try {
                mediaExecutor.execute(() -> {
                    try {
                        byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                        String[] saved = writeBytesToDownloads(bytes, fileName, mimeType);
                        runOnUiThread(() -> Toast.makeText(
                                MainActivity.this,
                                "已导出至: " + saved[1],
                                Toast.LENGTH_SHORT
                        ).show());
                    } catch (Throwable t) {
                        final String message = formatThrowableMessage(t, "写入文件失败");
                        runOnUiThread(() -> Toast.makeText(
                                MainActivity.this,
                                "导出失败: " + message,
                                Toast.LENGTH_SHORT
                        ).show());
                    }
                });
            } catch (Throwable ignored) {
            }
        }
    }
}
