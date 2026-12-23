package io.github.rainysanityy.neigung;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.view.View;

/** Zeichnet zwei Instrumente: Schräglage (Fahrzeug von hinten) und Steigung (Fahrzeug von der Seite). */
public class GaugeView extends View {
    static final float WARN = 20, DANGER = 30;
    private static final int LINE = 0xFF3C4330, DIM = 0xFFA3A38C, TEXT = 0xFFECE8D6, OK = 0xFF7FC24D, ORANGE = 0xFFFF7A1A, RED = 0xFFFF5A4D, BG = 0xFF14170F;

    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF rect = new RectF();
    private final Path path = new Path();
    private final Typeface bold = Typeface.create(Typeface.DEFAULT, Typeface.BOLD);
    private float roll = Float.NaN, pitch = Float.NaN, maxRoll, maxPitch;

    public GaugeView(Context context) {
        super(context);
        setContentDescription("Neigungsanzeige: Schräglage und Steigung");
    }

    void set(float roll, float pitch, float maxRoll, float maxPitch) {
        this.roll = roll;
        this.pitch = pitch;
        this.maxRoll = maxRoll;
        this.maxPitch = maxPitch;
        invalidate();
    }

    private static int color(float angle) {
        float a = Math.abs(angle);
        return a >= DANGER ? RED : a >= WARN ? ORANGE : OK;
    }

    @Override
    protected void onDraw(Canvas c) {
        c.drawColor(BG);
        float w = getWidth(), h = getHeight();
        if (w > h) {   // Querformat: nebeneinander
            gauge(c, 0, 0, w / 2, h, roll, maxRoll, "SCHRÄGLAGE", false);
            gauge(c, w / 2, 0, w / 2, h, pitch, maxPitch, "STEIGUNG", true);
        } else {       // Hochformat: übereinander
            gauge(c, 0, 0, w, h / 2, roll, maxRoll, "SCHRÄGLAGE", false);
            gauge(c, 0, h / 2, w, h / 2, pitch, maxPitch, "STEIGUNG", true);
        }
    }

    private void arc(Canvas c, float cx, float cy, float r, float from, float to, int color) {
        rect.set(cx - r, cy - r, cx + r, cy + r);
        paint.setColor(color);
        c.drawArc(rect, from - 90, to - from, false, paint);   // 0° liegt oben
    }

    private void gauge(Canvas c, float left, float top, float gw, float gh, float angle, float max, String label, boolean side) {
        boolean known = !Float.isNaN(angle);
        float a = known ? Math.max(-60, Math.min(60, angle)) : 0;
        int col = known ? color(a) : DIM;
        float r = Math.min(gw * 0.40f, gh / 2.9f), cx = left + gw / 2, cy = top + (gh - 2.6f * r) / 2 + r, u = r / 44;

        // Skala mit Warnbereichen
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStrokeWidth(r * 0.08f);
        arc(c, cx, cy, r, -60, 60, LINE);
        arc(c, cx, cy, r, WARN, DANGER, ORANGE);
        arc(c, cx, cy, r, -DANGER, -WARN, ORANGE);
        arc(c, cx, cy, r, DANGER, 60, RED);
        arc(c, cx, cy, r, -60, -DANGER, RED);
        paint.setStrokeWidth(r * 0.03f);
        paint.setColor(DIM);
        for (int t = -60; t <= 60; t += 10) {
            float s = (float) Math.sin(Math.toRadians(t)), k = (float) -Math.cos(Math.toRadians(t)), len = r * (t % 30 == 0 ? 0.20f : 0.11f), in = r * 0.92f;
            c.drawLine(cx + s * in, cy + k * in, cx + s * (in - len), cy + k * (in - len), paint);
        }

        // Zeiger am Rand
        float px = cx + (float) Math.sin(Math.toRadians(a)) * r, py = cy - (float) Math.cos(Math.toRadians(a)) * r;
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(BG);
        c.drawCircle(px, py, r * 0.16f, paint);
        paint.setColor(col);
        c.drawCircle(px, py, r * 0.12f, paint);

        // Fahrzeug, um den Winkel gedreht, auf seiner Fahrbahn
        c.save();
        c.translate(cx, cy);
        c.rotate(a);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(r * 0.045f);
        paint.setColor(DIM);
        c.drawLine(-r * 0.72f, 13 * u, r * 0.72f, 13 * u, paint);
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(col);
        if (side) {
            path.rewind();
            path.moveTo(-27 * u, 5 * u);
            path.lineTo(-27 * u, -6 * u);
            path.lineTo(-11 * u, -8 * u);
            path.lineTo(-5 * u, -19 * u);
            path.lineTo(13 * u, -19 * u);
            path.lineTo(18 * u, -8 * u);
            path.lineTo(27 * u, -6 * u);
            path.lineTo(27 * u, 5 * u);
            path.close();
            c.drawPath(path, paint);
            paint.setColor(TEXT);
            c.drawCircle(-15 * u, 7 * u, 6.5f * u, paint);
            c.drawCircle(15 * u, 7 * u, 6.5f * u, paint);
        } else {
            rect.set(-19 * u, -12 * u, 19 * u, 5 * u);
            c.drawRoundRect(rect, 3 * u, 3 * u, paint);
            rect.set(-14 * u, -23 * u, 14 * u, -10 * u);
            c.drawRoundRect(rect, 4 * u, 4 * u, paint);
            paint.setColor(TEXT);
            rect.set(-23 * u, 0, -15 * u, 13 * u);
            c.drawRoundRect(rect, 2 * u, 2 * u, paint);
            rect.set(15 * u, 0, 23 * u, 13 * u);
            c.drawRoundRect(rect, 2 * u, 2 * u, paint);
        }
        c.restore();

        // Zahl, Bezeichnung und Höchstwert
        paint.setTextAlign(Paint.Align.CENTER);
        paint.setTypeface(bold);
        paint.setColor(col);
        paint.setTextSize(r * 0.56f);
        c.drawText(known ? Math.round(Math.abs(angle)) + "°" : "–", cx, cy + r * 1.28f, paint);
        paint.setColor(DIM);
        paint.setTextSize(r * 0.15f);
        c.drawText(label + "  ·  MAX " + Math.round(max) + "°", cx, cy + r * 1.55f, paint);
    }
}
