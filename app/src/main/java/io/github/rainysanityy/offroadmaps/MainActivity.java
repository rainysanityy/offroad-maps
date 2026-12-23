package io.github.rainysanityy.offroadmaps;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.AlertDialog;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.hardware.GeomagneticField;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.SystemClock;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.Gravity;
import android.view.Surface;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FileReader;
import java.io.FileWriter;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Zeigt die Karten-Oberfläche aus web/ im Vollbild. Sie wird unter https://offroad.local/ direkt aus der App
 * ausgeliefert. Kartenkacheln holt allein diese Klasse (/c/…) und legt sie für den Betrieb ohne Netz auf dem
 * Gerät ab. Standort, Kompass, Neigung und Luftdruck kommen von den Sensoren des Geräts, ohne Google-Dienste.
 */
public class MainActivity extends Activity implements LocationListener, SensorEventListener {
    private static final String HOST = "offroad.local";
    private static final String START = "https://" + HOST + "/";
    private static final String AGENT = "OffroadMaps (+https://github.com/rainysanityy/offroad-maps)";

    /** Einzige Server, die die Oberfläche selbst ansprechen darf: Suche, Routing, Orte in der Umgebung. */
    private static final Set<String> DIRECT_HOSTS = new HashSet<>(Arrays.asList(
            "photon.komoot.io", "valhalla1.openstreetmap.de", "overpass-api.de"));
    /** Einzige Adressen, die ein Link im Browser öffnen darf (Quellenangaben). */
    private static final Set<String> LINK_HOSTS = new HashSet<>(Arrays.asList(
            "www.openstreetmap.org", "openfreemap.org", "opentopomap.org"));

    /** Kartenquelle: feste Zieladresse, erlaubte Pfade, Haltbarkeit im Speicher. */
    private static final class Source {
        final String base; final Pattern path; final long ttl;
        Source(String base, String path, long ttlDays) { this.base = base; this.path = Pattern.compile(path); this.ttl = ttlDays * 86400000L; }
    }
    private static final Map<String, Source> SOURCES = new HashMap<>();
    static {
        SOURCES.put("ofm", new Source("https://tiles.openfreemap.org/",
                "^(planet|planet/[0-9a-z_]{1,40}/\\d{1,2}/\\d{1,7}/\\d{1,7}\\.pbf|fonts/[A-Za-z0-9 ,]{1,120}/\\d{1,5}-\\d{1,5}\\.pbf)$", 30));
        SOURCES.put("topo", new Source("https://a.tile.opentopomap.org/", "^\\d{1,2}/\\d{1,7}/\\d{1,7}\\.png$", 60));
        SOURCES.put("dem", new Source("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/", "^\\d{1,2}/\\d{1,7}/\\d{1,7}\\.png$", 365));
        // Luftbilder: die Adresse beim Anbieter trägt keine Dateiendung, sie wird vor dem Abruf entfernt
        SOURCES.put("img", new Source("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/", "^\\d{1,2}/\\d{1,7}/\\d{1,7}\\.jpg$", 90));
    }
    private static final Pattern PLANET_TILE = Pattern.compile("^planet/[0-9a-z_]+/(\\d+/\\d+/\\d+\\.pbf)$");
    private static final Pattern DATA_NAME = Pattern.compile("^[a-z0-9_-]{1,64}$");
    private static final int REQ_EXPORT = 11, REQ_IMPORT = 12;
    private static final int MAX_FILE = 16 * 1024 * 1024;

    private WebView web;
    private TextToSpeech tts;
    private volatile String ttsState = "starting";   // starting | ok | nolang | missing
    private AudioManager audio;
    private AudioFocusRequest focus;
    private LocationManager locations;
    private SensorManager sensors;
    private volatile Location fix;
    private volatile long fixAt;
    private long gpsAt;
    private volatile int fixCount;
    private volatile String fixProvider = "";
    private volatile String pendingUri;
    private volatile String pendingExport, pendingImport, pendingImportName;
    private boolean pageReady;
    private boolean resumed;
    private volatile String safeInsets = "{\"t\":0,\"l\":0,\"r\":0,\"b\":0}";
    private boolean barsDark = true;
    private View rootView;
    private Button lockView;
    private boolean locked;
    private long leftAt;
    private volatile boolean offline;                 // Offline-Modus: die App baut keine einzige Verbindung auf
    private final Set<String> background = new HashSet<>();   // Gründe für den Hintergrundbetrieb: "rec", "nav"

    // Sensorwerte, jeweils vom letzten Ereignis
    private volatile float compass = Float.NaN, declination = 0, pressure = Float.NaN;
    private final float[] gravity = {Float.NaN, Float.NaN, Float.NaN};

    // Laufende Aufzeichnung: Punkte {lat, lon, Höhe, Zeit in ms, Tempo}
    private final ArrayList<double[]> rec = new ArrayList<>();
    private volatile boolean recording;
    private File recFile;
    private File cacheRoot, dataRoot;
    private volatile int tilesOk, tilesFailed;
    private volatile String tileError = "";

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        cacheRoot = new File(getFilesDir(), "tiles");
        dataRoot = new File(getFilesDir(), "data");
        recFile = new File(getFilesDir(), "recording.csv");
        offline = getPreferences(MODE_PRIVATE).getBoolean("offline", false);

        WebView.setWebContentsDebuggingEnabled(false);
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.bg));
        if (Build.VERSION.SDK_INT >= 31) getWindow().setHideOverlayWindows(true);   // keine fremden Overlays über der App
        web.setFilterTouchesWhenObscured(true);
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        if (getPreferences(MODE_PRIVATE).getBoolean("secure", false)) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= 30
                    ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        }
        getWindow().setStatusBarColor(0);
        if (Build.VERSION.SDK_INT >= 29) {
            getWindow().setStatusBarContrastEnforced(false);
            getWindow().setNavigationBarContrastEnforced(false);
        }
        FrameLayout root = new FrameLayout(this);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets n = insets.getInsets(WindowInsets.Type.navigationBars() | WindowInsets.Type.ime());
                v.setPadding(n.left, 0, n.right, n.bottom);
            }
            float d = getResources().getDisplayMetrics().density;
            int bar = Build.VERSION.SDK_INT >= 30 ? insets.getInsets(WindowInsets.Type.statusBars()).top : insets.getSystemWindowInsetTop();
            int ct = 0, cl = 0, cr = 0, cb = 0;
            if (Build.VERSION.SDK_INT >= 28) {
                android.view.DisplayCutout c = insets.getDisplayCutout();
                if (c != null) { ct = c.getSafeInsetTop(); cl = c.getSafeInsetLeft(); cr = c.getSafeInsetRight(); cb = c.getSafeInsetBottom(); }
            }
            safeInsets = "{\"t\":" + Math.round(Math.max(bar, ct) / d) + ",\"l\":" + Math.round(cl / d)
                    + ",\"r\":" + Math.round(cr / d) + ",\"b\":" + Math.round(cb / d) + "}";
            js("window.offInsets&&offInsets(" + JSONObject.quote(safeInsets) + ")");
            return insets;
        });
        root.setBackgroundColor(getColor(R.color.bg));
        rootView = root;
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        lockView = new Button(this);
        lockView.setText("Offroad Maps entsperren");
        lockView.setAllCaps(false);
        lockView.setVisibility(View.GONE);
        lockView.setOnClickListener(v -> authenticate(this::unlock));
        root.addView(lockView, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        // Gerätemodell und Android-Version aus der Kennung nehmen, die an Such- und Routing-Server geht
        s.setUserAgentString(WebSettings.getDefaultUserAgent(this).replaceAll("\\(Linux;[^)]*\\)", "(Linux; Android 10; K)") + " " + AGENT);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);          // Standort kommt nur über die Brücke aus dieser App
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setDatabaseEnabled(false);
        s.setSafeBrowsingEnabled(false);         // keine URL-Prüfung über fremde Dienste
        CookieManager.getInstance().setAcceptCookie(false);
        // Die Seite bekommt von der Webansicht keinerlei Geräterechte
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) { request.deny(); }
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) { cb.invoke(origin, false, false); }
            @Override public boolean onCreateWindow(WebView view, boolean dialog, boolean gesture, android.os.Message msg) { return false; }
            @Override public boolean onShowFileChooser(WebView view, android.webkit.ValueCallback<Uri[]> cb, FileChooserParams params) {
                cb.onReceiveValue(null);
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "OffroadNative");
        web.setWebViewClient(new Client());

        audio = (AudioManager) getSystemService(AUDIO_SERVICE);
        AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(attrs).build();
        tts = new TextToSpeech(this, status -> {
            if (status != TextToSpeech.SUCCESS) { ttsState = "missing"; return; }
            int lang = tts.setLanguage(Locale.GERMANY);
            tts.setAudioAttributes(attrs);
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) { }
                @Override public void onDone(String id) { audio.abandonAudioFocusRequest(focus); }
                @Override public void onError(String id) { audio.abandonAudioFocusRequest(focus); }
            });
            ttsState = (lang == TextToSpeech.LANG_MISSING_DATA || lang == TextToSpeech.LANG_NOT_SUPPORTED) ? "nolang" : "ok";
        });

        locations = (LocationManager) getSystemService(LOCATION_SERVICE);
        sensors = (SensorManager) getSystemService(SENSOR_SERVICE);
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, 1);
        }
        new Thread(() -> delete(new File(cacheRoot, "sat"))).start();   // Kacheln der früheren, groben Satellitenkarte entfernen
        restoreRecording();
        pendingUri = sharedUri(getIntent());
        web.loadUrl(START);
        if (lockEnabled()) lock();
    }

    private void js(String code) {
        runOnUiThread(() -> { if (pageReady && web != null) web.evaluateJavascript(code, null); });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent != null && TrackService.ACTION_STOP.equals(intent.getAction())) {
            if (!TrackService.TOKEN.equals(intent.getStringExtra("token"))) return;   // nicht von der eigenen Benachrichtigung
            js("window.offStopAll&&offStopAll()");
            return;
        }
        String uri = sharedUri(intent);
        if (uri == null) return;
        if (pageReady) js("window.offOpenUri&&offOpenUri(" + JSONObject.quote(uri) + ")");
        else pendingUri = uri;
    }

    /** Ziel aus einer anderen App (geo:-Link), sonst null. */
    private static String sharedUri(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return null;
        Uri data = intent.getData();
        if (data == null || !"geo".equals(data.getScheme())) return null;
        String text = data.toString();
        return text.length() > 500 ? null : text;
    }

    /* ---------- App-Sperre (optional): Fingerabdruck, PIN oder Muster des Geräts ---------- */

    private boolean lockAvailable() {
        if (Build.VERSION.SDK_INT < 30) return false;
        KeyguardManager km = getSystemService(KeyguardManager.class);
        return km != null && km.isDeviceSecure();
    }

    private boolean lockEnabled() {
        return lockAvailable() && getPreferences(MODE_PRIVATE).getBoolean("lock", false);
    }

    private void lock() {
        locked = true;
        web.setVisibility(View.INVISIBLE);
        lockView.setVisibility(View.VISIBLE);
        authenticate(this::unlock);
    }

    private void unlock() {
        locked = false;
        lockView.setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
    }

    private void authenticate(Runnable onSuccess) {
        if (Build.VERSION.SDK_INT < 30) return;
        try {
            new BiometricPrompt.Builder(this)
                    .setTitle("Offroad Maps")
                    .setSubtitle("Entsperren, um fortzufahren")
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                    .build()
                    .authenticate(new CancellationSignal(), getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                        @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) { onSuccess.run(); }
                    });
        } catch (RuntimeException ignored) {
            // bleibt gesperrt; die Schaltfläche in der Mitte startet einen neuen Versuch
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        leftAt = SystemClock.elapsedRealtime();
    }

    @Override
    protected void onStart() {
        super.onStart();
        // Nach mehr als einer Minute im Hintergrund wieder sperren, aber nie während Zielführung oder Aufzeichnung
        if (!locked && !busy() && leftAt > 0 && lockEnabled() && SystemClock.elapsedRealtime() - leftAt > 60000) lock();
    }

    private boolean busy() {
        synchronized (background) { return !background.isEmpty(); }
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        startLocation();
        register(Sensor.TYPE_ROTATION_VECTOR);
        if (!register(Sensor.TYPE_GRAVITY)) register(Sensor.TYPE_ACCELEROMETER);
        register(Sensor.TYPE_PRESSURE);
    }

    private boolean register(int type) {
        Sensor s = sensors.getDefaultSensor(type);
        return s != null && sensors.registerListener(this, s, SensorManager.SENSOR_DELAY_UI);
    }

    @Override
    protected void onPause() {
        super.onPause();
        resumed = false;
        sensors.unregisterListener(this);
        if (!busy()) locations.removeUpdates(this);
    }

    @Override
    protected void onDestroy() {
        stopService(new Intent(this, TrackService.class));
        locations.removeUpdates(this);
        sensors.unregisterListener(this);
        tts.shutdown();
        web.destroy();
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        startLocation();
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.offBack?offBack():false", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }

    @Override
    public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        if (rootView != null) rootView.requestApplyInsets();   // nach dem Drehen liegt die Kameraaussparung an einer anderen Kante
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyBars();
    }

    /** Helle oder dunkle Symbole in den Systemleisten, passend zum Farbschema der Oberfläche. */
    private void applyBars() {
        int bg = barsDark ? 0xFF14170F : 0xFFECE7D8;
        getWindow().setNavigationBarColor(bg);
        if (rootView != null) rootView.setBackgroundColor(bg);
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if (c != null) c.setSystemBarsAppearance(barsDark ? 0 : light, light);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | (barsDark ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR));
        }
    }

    /* ---------- Standort und Aufzeichnung ---------- */

    private void startLocation() {
        boolean fine = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean coarse = checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        try {
            if (fine && locations.getAllProviders().contains(LocationManager.GPS_PROVIDER)) {
                locations.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, this);
            }
            if ((fine || coarse) && locations.getAllProviders().contains(LocationManager.NETWORK_PROVIDER)) {
                locations.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 2000, 0, this);
            }
        } catch (SecurityException | IllegalArgumentException ignored) {
        }
    }

    @Override
    public void onLocationChanged(Location l) {
        long now = SystemClock.elapsedRealtime();
        boolean gps = LocationManager.GPS_PROVIDER.equals(l.getProvider());
        if (gps) gpsAt = now;
        // Netzwerk-Standort nur verwenden, solange das GPS nichts liefert
        if (gps || now - gpsAt > 10000) {
            if (fix == null || fixCount % 300 == 0) {
                declination = new GeomagneticField((float) l.getLatitude(), (float) l.getLongitude(),
                        l.hasAltitude() ? (float) l.getAltitude() : 0, System.currentTimeMillis()).getDeclination();
            }
            fix = l;
            fixAt = now;
            fixCount++;
            fixProvider = gps ? "GPS" : "Netz";
        }
        if (recording && gps && l.hasAccuracy() && l.getAccuracy() <= 25) record(l);
    }

    private void record(Location l) {
        double[] p = {l.getLatitude(), l.getLongitude(), l.hasAltitude() ? l.getAltitude() : Double.NaN,
                System.currentTimeMillis(), l.hasSpeed() ? l.getSpeed() : Double.NaN};
        synchronized (rec) {
            if (!rec.isEmpty()) {
                double[] last = rec.get(rec.size() - 1);
                float[] d = new float[1];
                Location.distanceBetween(last[0], last[1], p[0], p[1], d);
                if (d[0] < 4 || rec.size() >= 200000) return;   // Stillstand nicht mitschreiben
            }
            rec.add(p);
            try (FileWriter w = new FileWriter(recFile, true)) {
                w.write(p[0] + "," + p[1] + "," + p[2] + "," + (long) p[3] + "," + p[4] + "\n");
            } catch (Exception ignored) {
            }
        }
    }

    /** Lief beim letzten Schließen eine Aufzeichnung, geht sie mit den schon geschriebenen Punkten weiter. */
    private void restoreRecording() {
        if (!getPreferences(MODE_PRIVATE).getBoolean("rec", false)) return;
        synchronized (rec) {
            rec.clear();
            try (BufferedReader r = new BufferedReader(new FileReader(recFile))) {
                String line;
                while ((line = r.readLine()) != null && rec.size() < 200000) {
                    String[] f = line.split(",");
                    if (f.length != 5) continue;
                    rec.add(new double[]{Double.parseDouble(f[0]), Double.parseDouble(f[1]), Double.parseDouble(f[2]),
                            Double.parseDouble(f[3]), Double.parseDouble(f[4])});
                }
            } catch (Exception ignored) {
            }
        }
        recording = true;
        setBackground("rec", true, "Aufzeichnung läuft", "");
    }

    private void setBackground(String reason, boolean on, String title, String text) {
        boolean any;
        synchronized (background) {
            if (on) background.add(reason); else background.remove(reason);
            any = !background.isEmpty();
        }
        if (any && on) {
            boolean located = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                    || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            if (!located) return;
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 2);
            }
            try {
                startForegroundService(new Intent(this, TrackService.class).putExtra("title", title).putExtra("text", text));
            } catch (RuntimeException ignored) {
            }
        } else if (!any) {
            stopService(new Intent(this, TrackService.class));
            if (!resumed) locations.removeUpdates(this);
        }
    }

    @Override public void onStatusChanged(String provider, int status, Bundle extras) { }
    @Override public void onProviderEnabled(String provider) { }
    @Override public void onProviderDisabled(String provider) { }

    /* ---------- Kompass, Neigung, Luftdruck ---------- */

    @SuppressWarnings("deprecation")
    private int rotation() {
        return getWindowManager().getDefaultDisplay().getRotation();
    }

    @Override
    public void onSensorChanged(SensorEvent e) {
        int type = e.sensor.getType();
        if (type == Sensor.TYPE_PRESSURE) {
            pressure = e.values[0];
        } else if (type == Sensor.TYPE_GRAVITY || type == Sensor.TYPE_ACCELEROMETER) {
            float x = e.values[0], y = e.values[1];
            int r = rotation();
            synchronized (gravity) {   // auf die Achsen des Bildschirms gedreht
                gravity[0] = r == Surface.ROTATION_90 ? -y : r == Surface.ROTATION_180 ? -x : r == Surface.ROTATION_270 ? y : x;
                gravity[1] = r == Surface.ROTATION_90 ? x : r == Surface.ROTATION_180 ? -y : r == Surface.ROTATION_270 ? -x : y;
                gravity[2] = e.values[2];
            }
        } else if (type == Sensor.TYPE_ROTATION_VECTOR) {
            float[] m = new float[9], out = new float[9], o = new float[3];
            SensorManager.getRotationMatrixFromVector(m, e.values);
            int ax = SensorManager.AXIS_X, ay = SensorManager.AXIS_Y;
            int r = rotation();
            if (r == Surface.ROTATION_90) { ax = SensorManager.AXIS_Y; ay = SensorManager.AXIS_MINUS_X; }
            else if (r == Surface.ROTATION_180) { ax = SensorManager.AXIS_MINUS_X; ay = SensorManager.AXIS_MINUS_Y; }
            else if (r == Surface.ROTATION_270) { ax = SensorManager.AXIS_MINUS_Y; ay = SensorManager.AXIS_X; }
            if (!SensorManager.remapCoordinateSystem(m, ax, ay, out)) return;
            if (Math.abs(out[8]) < 0.6f) {   // Gerät steht aufrecht (Halterung): Blickrichtung durch die Rückseite
                float[] up = new float[9];
                if (SensorManager.remapCoordinateSystem(out, SensorManager.AXIS_X, SensorManager.AXIS_Z, up)) out = up;
            }
            SensorManager.getOrientation(out, o);
            compass = (float) ((Math.toDegrees(o[0]) + 360) % 360);
        }
    }

    @Override public void onAccuracyChanged(Sensor sensor, int accuracy) { }

    /* ---------- Kartenkacheln: holen, ablegen, ohne Netz ausliefern ---------- */

    private static Map<String, String> headers() {
        Map<String, String> h = new HashMap<>();
        h.put("X-Content-Type-Options", "nosniff");
        h.put("Referrer-Policy", "no-referrer");
        h.put("Cache-Control", "no-store");
        return h;
    }

    private static WebResourceResponse status(int code, String reason) {
        return new WebResourceResponse("text/plain", "utf-8", code, reason, headers(), new ByteArrayInputStream(new byte[0]));
    }

    private static String mime(String name) {
        if (name.endsWith(".html")) return "text/html";
        if (name.endsWith(".js")) return "text/javascript";
        if (name.endsWith(".css")) return "text/css";
        if (name.endsWith(".woff2")) return "font/woff2";
        if (name.endsWith(".png")) return "image/png";
        if (name.endsWith(".jpg")) return "image/jpeg";
        if (name.endsWith(".pbf")) return "application/x-protobuf";
        if (name.endsWith(".json") || name.equals("planet")) return "application/json";
        return "text/plain";
    }

    private WebResourceResponse tile(String path) {
        int cut = path.indexOf('/', 3);
        if (cut < 0) return status(404, "Not Found");
        String id = path.substring(3, cut), rest = path.substring(cut + 1);
        Source src = SOURCES.get(id);
        if (src == null || !src.path.matcher(rest).matches()) return status(404, "Not Found");
        // Die Versionsnummer der Vektorkacheln wechselt wöchentlich; abgelegt wird ohne sie, damit Offline-Karten gültig bleiben
        Matcher pm = PLANET_TILE.matcher(rest);
        // Die Kachelliste liegt als planet.json neben dem Ordner planet/ (gleicher Name für Datei und Ordner geht nicht)
        String key = pm.matches() ? "planet/" + pm.group(1) : "planet".equals(rest) ? "planet.json" : rest.replaceAll("[^A-Za-z0-9._/-]", "_");
        File file = new File(new File(cacheRoot, id), key);
        boolean have = file.isFile() && file.length() > 0;
        long ttl = "planet".equals(rest) ? 86400000L : src.ttl;
        boolean fresh = have && System.currentTimeMillis() - file.lastModified() < ttl;
        if (!fresh && !offline) {
            String remote = "img".equals(id) ? rest.substring(0, rest.length() - 4) : rest;
            int code = fetch(src.base + Uri.encode(remote, "/"), file);
            if (code == 200) { have = true; tilesOk++; }
            else if (code != 404) { tilesFailed++; tileError = id + ": " + (code == 0 ? "keine Verbindung" : code == 500 ? "Speichern fehlgeschlagen" : "Status " + code); }
            if (code != 200 && !have) return status(code == 404 ? 404 : 504, code == 404 ? "Not Found" : "Gateway Timeout");
        }
        if (!have) return status(504, "Offline");
        try {
            return new WebResourceResponse(mime(rest), null, 200, "OK", headers(), new FileInputStream(file));
        } catch (Exception e) {
            return status(504, "Gateway Timeout");
        }
    }

    /** Lädt eine Datei in den Kachelspeicher. Ohne Cookies, mit neutraler Kennung statt Gerätemodell. */
    private int fetch(String address, File target) {
        HttpURLConnection c = null;
        File tmp = null;
        try {
            c = (HttpURLConnection) new URL(address).openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(12000);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent", AGENT);
            int code = c.getResponseCode();
            if (code != 200) return code;
            File dir = target.getParentFile();
            for (File d = dir; d != null && !d.equals(cacheRoot); d = d.getParentFile()) {
                if (d.isFile()) d.delete();   // Altlast: Datei, wo ein Ordner hingehört
            }
            if (dir == null || (!dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory())) return 500;
            tmp = File.createTempFile("tile", ".part", dir);
            long total = 0;
            try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(tmp)) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) {
                    total += n;
                    if (total > 8_000_000) return 500;
                    out.write(buf, 0, n);
                }
            }
            if (total == 0 || !tmp.renameTo(target)) return 500;
            tmp = null;
            return 200;
        } catch (Exception e) {
            return 0;
        } finally {
            if (tmp != null) tmp.delete();
            if (c != null) c.disconnect();
        }
    }

    private static long[] measure(File f) {
        long[] sum = {0, 0};
        File[] list = f.listFiles();
        if (list == null) return sum;
        for (File x : list) {
            if (x.isDirectory()) { long[] s = measure(x); sum[0] += s[0]; sum[1] += s[1]; }
            else { sum[0] += x.length(); sum[1]++; }
        }
        return sum;
    }

    private static void delete(File f) {
        File[] list = f.listFiles();
        if (list != null) for (File x : list) delete(x);
        f.delete();
    }

    /** Verbindungsregel der Seite: nennt die erlaubten Server einzeln; im Offline-Modus keinen einzigen. */
    private String connectionPolicy() {
        StringBuilder src = new StringBuilder();
        if (!offline) for (String h : DIRECT_HOSTS) src.append(" https://").append(h);
        return "connect-src 'self'" + src + "; img-src 'self' data: blob:; webrtc 'block'";
    }

    private class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (!HOST.equals(uri.getHost())) {
                String h = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
                if (!offline && "https".equals(uri.getScheme()) && DIRECT_HOSTS.contains(h)) return null;
                return status(403, "Forbidden");
            }
            String path = uri.getPath();
            if (path == null || "/".equals(path)) path = "/index.html";
            if (path.contains("..") || path.contains("//")) return status(404, "Not Found");
            if (path.startsWith("/c/")) return tile(path);
            String name = path.substring(1);
            try {
                Map<String, String> h = headers();
                if (name.endsWith(".html")) h.put("Content-Security-Policy", connectionPolicy());
                return new WebResourceResponse(mime(name), "utf-8", 200, "OK", h, getAssets().open(name));
            } catch (Exception ignored) {
                return status(404, "Not Found");
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (HOST.equals(request.getUrl().getHost())) return false;
            Uri link = request.getUrl();
            if ("https".equals(link.getScheme()) && LINK_HOSTS.contains(link.getHost()) && link.getQuery() == null && request.hasGesture()) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, link));
                } catch (Exception ignored) {
                }
            }
            return true;
        }

        @Override
        public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
            recreate();
            return true;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            pageReady = true;
        }
    }

    /* ---------- Dateien: Export und Import nur über den Dateidialog des Systems ---------- */

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        Uri uri = data == null ? null : data.getData();
        if (request == REQ_EXPORT) {
            String text = pendingExport;
            pendingExport = null;
            if (result != RESULT_OK || uri == null || text == null) return;
            try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                if (out == null) throw new java.io.IOException("stream");
                out.write(text.getBytes(StandardCharsets.UTF_8));
                js("window.offToast&&offToast('Datei gespeichert')");
            } catch (Exception e) {
                js("window.offToast&&offToast('Speichern fehlgeschlagen')");
            }
        } else if (request == REQ_IMPORT) {
            if (result != RESULT_OK || uri == null) return;
            try (InputStream in = getContentResolver().openInputStream(uri)) {
                if (in == null) throw new java.io.IOException("stream");
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) {
                    if (out.size() + n > MAX_FILE) throw new java.io.IOException("size");
                    out.write(buf, 0, n);
                }
                String name = uri.getLastPathSegment();
                pendingImportName = name == null ? "" : name.substring(name.lastIndexOf('/') + 1);
                pendingImport = new String(out.toByteArray(), StandardCharsets.UTF_8);
                js("window.offImportReady&&offImportReady()");
            } catch (Exception e) {
                js("window.offToast&&offToast('Datei konnte nicht gelesen werden')");
            }
        }
    }

    /* ---------- Brücke zur Oberfläche ---------- */

    private static String clip(String s, int max) {
        if (s == null) return "";
        return s.length() > max ? s.substring(0, max) : s;
    }

    private static Object num(double v) {
        return Double.isNaN(v) || Double.isInfinite(v) ? JSONObject.NULL : (Object) v;
    }

    private File dataFile(String name) {
        return name != null && DATA_NAME.matcher(name).matches() ? new File(dataRoot, name + ".json") : null;
    }

    private class Bridge {
        /** Position des Geräts; leer, solange es keinen frischen Fix gibt. */
        @JavascriptInterface
        public String gps() {
            Location l = fix;
            long age = SystemClock.elapsedRealtime() - fixAt;
            if (l == null || age > 30000) return "";
            try {
                JSONObject j = new JSONObject();
                j.put("lat", l.getLatitude());
                j.put("lon", l.getLongitude());
                j.put("ele", l.hasAltitude() ? (Object) l.getAltitude() : JSONObject.NULL);
                j.put("speed", l.hasSpeed() ? (Object) (double) l.getSpeed() : JSONObject.NULL);
                j.put("heading", l.hasBearing() ? (Object) (double) l.getBearing() : JSONObject.NULL);
                j.put("acc", l.hasAccuracy() ? l.getAccuracy() : 10);
                j.put("age", age);
                j.put("n", fixCount);
                j.put("src", fixProvider);
                return j.toString();
            } catch (Exception e) {
                return "";
            }
        }

        /** Kompass (rechtweisend), Schwerkraft in Bildschirmachsen, Luftdruck. */
        @JavascriptInterface
        public String sensors() {
            try {
                JSONObject j = new JSONObject();
                j.put("compass", Float.isNaN(compass) ? JSONObject.NULL : (Object) (double) ((compass + declination + 360) % 360));
                j.put("decl", (double) declination);
                synchronized (gravity) {
                    j.put("gx", num(gravity[0]));
                    j.put("gy", num(gravity[1]));
                    j.put("gz", num(gravity[2]));
                }
                j.put("hpa", num(pressure));
                return j.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        /* Aufzeichnung */

        @JavascriptInterface
        public void recStart() {
            runOnUiThread(() -> {
                if (recording) return;
                synchronized (rec) { rec.clear(); recFile.delete(); }
                recording = true;
                getPreferences(MODE_PRIVATE).edit().putBoolean("rec", true).apply();
                setBackground("rec", true, "Aufzeichnung läuft", "");
            });
        }

        @JavascriptInterface
        public void recStop() {
            runOnUiThread(() -> {
                recording = false;
                getPreferences(MODE_PRIVATE).edit().putBoolean("rec", false).apply();
                synchronized (rec) { rec.clear(); recFile.delete(); }
                setBackground("rec", false, "", "");
            });
        }

        @JavascriptInterface
        public boolean recActive() {
            return recording;
        }

        @JavascriptInterface
        public String recPoints(int from) {
            JSONArray a = new JSONArray();
            synchronized (rec) {
                try {
                    for (int i = Math.max(0, from); i < rec.size(); i++) {
                        double[] p = rec.get(i);
                        a.put(new JSONArray().put(p[0]).put(p[1]).put(num(p[2])).put((long) p[3]).put(num(p[4])));
                    }
                } catch (Exception ignored) {
                }
            }
            return a.toString();
        }

        /* Zielführung im Hintergrund */

        @JavascriptInterface
        public void navStart(String title, String text) {
            final String t = clip(title, 80), x = clip(text, 160);
            runOnUiThread(() -> setBackground("nav", true, t, x));
        }

        @JavascriptInterface
        public void navUpdate(String title, String text) {
            synchronized (background) { if (!background.contains("nav")) return; }
            try {
                getSystemService(NotificationManager.class).notify(TrackService.ID, TrackService.build(MainActivity.this, clip(title, 80), clip(text, 160)));
            } catch (RuntimeException ignored) {
            }
        }

        @JavascriptInterface
        public void navStop() {
            runOnUiThread(() -> setBackground("nav", false, "", ""));
        }

        @JavascriptInterface
        public void speak(String text) {
            if (!"ok".equals(ttsState) || text == null || text.length() > 500) return;
            audio.requestAudioFocus(focus);
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "nav");
        }

        @JavascriptInterface
        public void stopSpeaking() {
            if ("ok".equals(ttsState)) tts.stop();
            audio.abandonAudioFocusRequest(focus);
        }

        /* Gespeicherte Touren, Wegpunkte und Einstellungen: Dateien im privaten Speicher der App */

        @JavascriptInterface
        public String dataGet(String name) {
            File f = dataFile(name);
            if (f == null || !f.isFile() || f.length() > MAX_FILE) return "";
            try (InputStream in = new FileInputStream(f)) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public boolean dataPut(String name, String text) {
            File f = dataFile(name);
            if (f == null || text == null || text.length() > MAX_FILE) return false;
            if (!dataRoot.isDirectory() && !dataRoot.mkdirs()) return false;
            File tmp = new File(dataRoot, name + ".tmp");
            try (OutputStream out = new FileOutputStream(tmp)) {
                out.write(text.getBytes(StandardCharsets.UTF_8));
            } catch (Exception e) {
                tmp.delete();
                return false;
            }
            return tmp.renameTo(f);
        }

        @JavascriptInterface
        public void dataDel(String name) {
            File f = dataFile(name);
            if (f != null) f.delete();
        }

        /* Dateien und Teilen: immer vom Nutzer ausgelöst, Ziel wählt er im Dialog des Systems */

        @JavascriptInterface
        public void saveFile(String name, String text) {
            if (text == null || text.length() > MAX_FILE) return;
            final String n = clip(name, 80).replaceAll("[^A-Za-z0-9äöüÄÖÜß ._-]", "_");
            runOnUiThread(() -> {
                pendingExport = text;
                try {
                    startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                            .setType("application/gpx+xml").putExtra(Intent.EXTRA_TITLE, n), REQ_EXPORT);
                } catch (Exception e) {
                    pendingExport = null;
                }
            });
        }

        @JavascriptInterface
        public void pickFile() {
            runOnUiThread(() -> {
                try {
                    startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), REQ_IMPORT);
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public String takeImport() {
            String text = pendingImport, name = pendingImportName;
            pendingImport = null;
            pendingImportName = null;
            if (text == null) return "";
            try {
                return new JSONObject().put("name", name == null ? "" : name).put("text", text).toString();
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void share(String text) {
            final String t = clip(text, 400);
            runOnUiThread(() -> {
                try {
                    startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, t), null));
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public void copy(String text) {
            final String t = clip(text, 400);
            runOnUiThread(() -> {
                ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("Koordinaten", t));
            });
        }

        /* Kartenspeicher und Offline-Modus */

        @JavascriptInterface
        public void cacheInfo() {
            new Thread(() -> {
                long[] s = measure(cacheRoot);
                js("window.offCacheInfo&&offCacheInfo(" + s[0] + "," + s[1] + ")");
            }).start();
        }

        @JavascriptInterface
        public void cacheClear() {
            new Thread(() -> {
                delete(cacheRoot);
                js("window.offCacheInfo&&offCacheInfo(0,0)");
            }).start();
        }

        @JavascriptInterface
        public boolean isOffline() {
            return offline;
        }

        @JavascriptInterface
        public void setOffline(boolean on) {
            runOnUiThread(() -> {
                offline = on;
                getPreferences(MODE_PRIVATE).edit().putBoolean("offline", on).apply();
                web.reload();   // die Verbindungsregel der Seite wird beim Laden festgelegt
            });
        }

        /* Darstellung und Schutz */

        @JavascriptInterface
        public void barStyle(boolean dark) {
            runOnUiThread(() -> { barsDark = dark; applyBars(); });
        }

        @JavascriptInterface
        public String insets() {
            return safeInsets;
        }

        @JavascriptInterface
        public boolean isSecure() {
            return getPreferences(MODE_PRIVATE).getBoolean("secure", false);
        }

        /** Sperrt Screenshots und die Vorschau in der App-Übersicht. */
        @JavascriptInterface
        public void setSecure(boolean on) {
            runOnUiThread(() -> {
                getPreferences(MODE_PRIVATE).edit().putBoolean("secure", on).apply();
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            });
        }

        @JavascriptInterface
        public boolean lockAvailable() {
            return MainActivity.this.lockAvailable();
        }

        @JavascriptInterface
        public boolean lockEnabled() {
            return MainActivity.this.lockEnabled();
        }

        /** Ein- und Ausschalten der App-Sperre verlangt jeweils eine erfolgreiche Entsperrung. */
        @JavascriptInterface
        public void setLock(boolean on) {
            runOnUiThread(() -> {
                if (!MainActivity.this.lockAvailable() || locked) return;
                authenticate(() -> {
                    getPreferences(MODE_PRIVATE).edit().putBoolean("lock", on).apply();
                    js("window.offLockChanged&&offLockChanged()");
                });
            });
        }

        /** Löscht nach Rückfrage im Systemdialog sämtliche Daten der App und beendet sie. */
        @JavascriptInterface
        public void wipeAll() {
            runOnUiThread(() -> {
                if (isFinishing() || locked) return;
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("Alle Daten der App löschen?")
                        .setMessage("Touren, Wegpunkte, Offline-Karten, Einstellungen und die App-Sperre werden entfernt. Die App schließt sich danach.")
                        .setNegativeButton("Abbrechen", null)
                        .setPositiveButton("Alles löschen", (d, w) -> {
                            stopService(new Intent(MainActivity.this, TrackService.class));
                            ((ActivityManager) getSystemService(ACTIVITY_SERVICE)).clearApplicationUserData();
                        })
                        .show();
            });
        }

        /** Technischer Zustand für die Diagnose in den Einstellungen. Enthält keine Koordinaten. */
        @JavascriptInterface
        public String diag() {
            try {
                JSONObject d = new JSONObject();
                d.put("version", getPackageManager().getPackageInfo(getPackageName(), 0).versionName);
                d.put("sdk", Build.VERSION.SDK_INT);
                android.content.pm.PackageInfo wv = WebView.getCurrentWebViewPackage();
                d.put("webview", wv == null ? "?" : wv.versionName);
                d.put("fine", checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED);
                d.put("gpsOn", locations.isProviderEnabled(LocationManager.GPS_PROVIDER));
                d.put("fixes", fixCount);
                d.put("provider", fixProvider);
                d.put("tts", ttsState);
                d.put("tilesOk", tilesOk);
                d.put("tilesFailed", tilesFailed);
                d.put("tileError", tileError);
                d.put("baro", sensors.getDefaultSensor(Sensor.TYPE_PRESSURE) != null);
                d.put("compass", sensors.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR) != null);
                return d.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public String takeIntent() {
            String uri = pendingUri;
            pendingUri = null;
            return uri == null ? "" : uri;
        }
    }
}
