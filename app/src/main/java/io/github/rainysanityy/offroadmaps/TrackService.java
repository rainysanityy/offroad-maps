package io.github.rainysanityy.offroadmaps;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * Hält die App während Aufzeichnung oder Zielführung am Leben, damit der Standort auch bei
 * ausgeschaltetem Display oder in einer anderen App weiterlaufen. Läuft nur zwischen
 * Start und Ende und zeigt solange eine Benachrichtigung.
 */
public class TrackService extends Service {
    static final String CHANNEL = "nav";
    static final String ACTION_STOP = "io.github.rainysanityy.offroadmaps.STOP";
    static final int ID = 1;
    /** Zufallswert je App-Start: nur die eigene Benachrichtigung kann „Beenden“ auslösen, keine fremde App. */
    static final String TOKEN = java.util.UUID.randomUUID().toString();

    private PowerManager.WakeLock wake;

    static Notification build(Context c, String title, String text) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Aufzeichnung und Zielführung", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            nm.createNotificationChannel(ch);
        }
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent open = PendingIntent.getActivity(c, 0,
                new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), flags);
        PendingIntent stop = PendingIntent.getActivity(c, 1,
                new Intent(c, MainActivity.class).setAction(ACTION_STOP).putExtra("token", TOKEN).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), flags);
        return new Notification.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_track)
                .setContentTitle(title)
                .setContentText(text)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(Notification.CATEGORY_NAVIGATION)
                .setVisibility(Notification.VISIBILITY_PRIVATE)   // auf dem Sperrbildschirm ohne Inhalt
                .setContentIntent(open)
                .addAction(new Notification.Action.Builder((Icon) null, "Beenden", stop).build())
                .build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String title = intent != null ? intent.getStringExtra("title") : null;
        String text = intent != null ? intent.getStringExtra("text") : null;
        Notification n = build(this, title == null ? "Offroad Maps läuft" : title, text == null ? "" : text);
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            else startForeground(ID, n);
        } catch (RuntimeException e) {
            stopSelf();   // z. B. ohne Standortfreigabe: dann ohne Hintergrundbetrieb
            return START_NOT_STICKY;
        }
        if (wake == null) {
            wake = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "offroadmaps:track");
            wake.setReferenceCounted(false);
            wake.acquire(24 * 60 * 60 * 1000L);   // spätestens nach 24 Stunden frei
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (wake != null && wake.isHeld()) wake.release();
        wake = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
