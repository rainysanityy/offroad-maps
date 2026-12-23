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

    private void box(Canvas c, float u, float x, float y, float w, float h, float radius, int color) {
        paint.setColor(color);
        rect.set(x * u, y * u, (x + w) * u, (y + h) * u);
        c.drawRoundRect(rect, radius * u, radius * u, paint);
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
        // Kompakter Geländewagen (eigene, schlichte Form): hohe Bodenfreiheit, kantiger Aufbau, Dachreling
        paint.setStyle(Paint.Style.FILL);
        if (side) {
            paint.setColor(col);
            path.rewind();
            path.moveTo(-28 * u, 3 * u);
            path.lineTo(-28 * u, -9 * u);
            path.lineTo(-25 * u, -20 * u);
            path.lineTo(8 * u, -21 * u);
            path.lineTo(17 * u, -10 * u);
            path.lineTo(27 * u, -8 * u);
            path.lineTo(29 * u, -2 * u);
            path.lineTo(29 * u, 3 * u);
            path.close();
            c.drawPath(path, paint);
            paint.setColor(BG);
            path.rewind();
            path.moveTo(-22 * u, -17 * u);
            path.lineTo(6 * u, -18 * u);
            path.lineTo(13 * u, -10 * u);
            path.lineTo(-22 * u, -10 * u);
            path.close();
            c.drawPath(path, paint);
            box(c, u, -8.5f, -18, 2, 9, 0, col);
            box(c, u, -22, -24, 28, 1.8f, 0.9f, col);
            for (int x = -17; x <= 18; x += 35) {
                paint.setColor(BG);
                c.drawCircle(x * u, 5.5f * u, 9.5f * u, paint);
                paint.setColor(TEXT);
                c.drawCircle(x * u, 5.5f * u, 7.5f * u, paint);
                paint.setColor(BG);
                c.drawCircle(x * u, 5.5f * u, 3 * u, paint);
            }
        } else {
            box(c, u, -24, -1, 9, 14, 2, TEXT);
            box(c, u, 15, -1, 9, 14, 2, TEXT);
            box(c, u, -20, -11, 40, 17, 3, col);
            box(c, u, -17, -24, 34, 15, 4, col);
            box(c, u, -13, -21, 26, 9, 2, BG);
            box(c, u, -16.5f, -26.5f, 5, 2.5f, 1, col);
            box(c, u, 11.5f, -26.5f, 5, 2.5f, 1, col);
            box(c, u, -19, -7, 6, 3, 1, TEXT);
            box(c, u, 13, -7, 6, 3, 1, TEXT);
            box(c, u, -6, 1, 12, 3, 1, BG);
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
