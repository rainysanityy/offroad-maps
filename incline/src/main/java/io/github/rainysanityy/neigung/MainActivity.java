package io.github.rainysanityy.neigung;

import android.app.Activity;
import android.content.SharedPreferences;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.Surface;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;

/**
 * Neigungsanzeige für die Fahrt. Liest nur den Lagesensor des Geräts; die App hat keine einzige Berechtigung
 * und kann weder ins Netz noch auf Standort oder Dateien zugreifen.
 */
public class MainActivity extends Activity implements SensorEventListener {
    private SensorManager sensors;
    private SharedPreferences prefs;
    private GaugeView gauge;
    private Button keepButton, beepButton;
    private ToneGenerator tone;
    private float rawRoll, rawPitch, roll = Float.NaN, pitch = Float.NaN, maxRoll, maxPitch;
    private long beepAt;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getPreferences(MODE_PRIVATE);
        sensors = (SensorManager) getSystemService(SENSOR_SERVICE);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(getColor(R.color.bg));
        gauge = new GaugeView(this);
        root.addView(gauge, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER);
        bar.addView(button("Nullen", v -> zero()), cell());
        bar.addView(button("Max ↺", v -> { maxRoll = 0; maxPitch = 0; show(); }), cell());
        keepButton = button("", v -> { prefs.edit().putBoolean("keepOn", !keepOn()).apply(); applyOptions(); });
        bar.addView(keepButton, cell());
        beepButton = button("", v -> { prefs.edit().putBoolean("beep", !beep()).apply(); applyOptions(); });
        bar.addView(beepButton, cell());
        root.addView(bar, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        // Bis unter Kameraaussparung und Systemleisten zeichnen (Hintergrund), den Inhalt aber daneben halten:
        // so wird im Querformat nichts von der Aussparung verdeckt und kein Rand bleibt schwarz.
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= 30
                    ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        else getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int l, t, r, b;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                l = i.left; t = i.top; r = i.right; b = i.bottom;
            } else {
                l = insets.getSystemWindowInsetLeft(); t = insets.getSystemWindowInsetTop(); r = insets.getSystemWindowInsetRight(); b = insets.getSystemWindowInsetBottom();
                if (Build.VERSION.SDK_INT >= 28) {
                    android.view.DisplayCutout c = insets.getDisplayCutout();
                    if (c != null) {
                        l = Math.max(l, c.getSafeInsetLeft());
                        t = Math.max(t, c.getSafeInsetTop());
                        r = Math.max(r, c.getSafeInsetRight());
                        b = Math.max(b, c.getSafeInsetBottom());
                    }
                }
            }
            v.setPadding(l, t, r, b);
            return insets;
        });
        setContentView(root);
        applyOptions();
    }

    private Button button(String text, View.OnClickListener onClick) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setOnClickListener(onClick);
        return b;
    }

    private static LinearLayout.LayoutParams cell() {
        return new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1);
    }

    private boolean keepOn() {
        return prefs.getBoolean("keepOn", true);
    }

    private boolean beep() {
        return prefs.getBoolean("beep", true);
    }

    /** Display dauerhaft an (solange die App sichtbar ist) und Warnton, jeweils umschaltbar und gemerkt. */
    private void applyOptions() {
        if (keepOn()) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        keepButton.setText(keepOn() ? "Display: bleibt an" : "Display: normal");
        beepButton.setText(beep() ? "Warnton: an" : "Warnton: aus");
    }

    /** Aktuelle Lage als waagerecht festlegen: Fahrzeug steht eben, Gerät sitzt in der Halterung. */
    private void zero() {
        prefs.edit().putFloat("zeroRoll", rawRoll).putFloat("zeroPitch", rawPitch).apply();
        roll = Float.NaN;
        pitch = Float.NaN;
        maxRoll = 0;
        maxPitch = 0;
    }

    private void show() {
        gauge.set(roll, pitch, maxRoll, maxPitch);
    }

    @Override
    public void onConfigurationChanged(android.content.res.Configuration config) {
        super.onConfigurationChanged(config);
        getWindow().getDecorView().requestApplyInsets();   // nach dem Drehen liegt die Aussparung an einer anderen Kante
    }

    @Override
    protected void onResume() {
        super.onResume();
        Sensor s = sensors.getDefaultSensor(Sensor.TYPE_GRAVITY);
        if (s == null) s = sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        if (s != null) sensors.registerListener(this, s, SensorManager.SENSOR_DELAY_UI);
    }

    @Override
    protected void onPause() {
        super.onPause();
        sensors.unregisterListener(this);
    }

    @Override
    protected void onDestroy() {
        if (tone != null) tone.release();
        super.onDestroy();
    }

    @SuppressWarnings("deprecation")
    private int rotation() {
        return getWindowManager().getDefaultDisplay().getRotation();
    }

    @Override
    public void onSensorChanged(SensorEvent e) {
        float x = e.values[0], y = e.values[1], gz = e.values[2];
        int r = rotation();   // auf die Achsen des Bildschirms gedreht
        float gx = r == Surface.ROTATION_90 ? -y : r == Surface.ROTATION_180 ? -x : r == Surface.ROTATION_270 ? y : x;
        float gy = r == Surface.ROTATION_90 ? x : r == Surface.ROTATION_180 ? -y : r == Surface.ROTATION_270 ? -x : y;
        boolean upright = Math.abs(gy) > Math.abs(gz);   // in der Halterung stehend oder flach liegend
        rawRoll = (float) Math.toDegrees(Math.atan2(gx, Math.hypot(gy, gz)));
        rawPitch = (float) Math.toDegrees(upright ? Math.atan2(gz, gy) : Math.atan2(gy, gz));
        float nr = rawRoll - prefs.getFloat("zeroRoll", 0), np = rawPitch - prefs.getFloat("zeroPitch", 0);
        // geglättet, damit Stöße und Vibration die Anzeige nicht springen lassen
        roll = Float.isNaN(roll) ? nr : roll + (nr - roll) * 0.25f;
        pitch = Float.isNaN(pitch) ? np : pitch + (np - pitch) * 0.25f;
        maxRoll = Math.max(maxRoll, Math.abs(roll));
        maxPitch = Math.max(maxPitch, Math.abs(pitch));
        show();
        warn(Math.max(Math.abs(roll), Math.abs(pitch)));
    }

    /** Ab 30° ein kurzer Ton, höchstens alle drei Sekunden. */
    private void warn(float worst) {
        long now = SystemClock.elapsedRealtime();
        if (worst < GaugeView.DANGER || !beep() || now - beepAt < 3000) return;
        beepAt = now;
        try {
            if (tone == null) tone = new ToneGenerator(AudioManager.STREAM_NOTIFICATION, 90);
            tone.startTone(ToneGenerator.TONE_PROP_BEEP2, 350);
        } catch (RuntimeException ignored) {
            // kein Tongenerator verfügbar: Anzeige bleibt die Warnung
        }
    }

    @Override public void onAccuracyChanged(Sensor sensor, int accuracy) { }
}
