package com.mangezi.ftaiptv;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.annotation.OptIn;
import androidx.annotation.RequiresApi;
import androidx.media3.common.util.UnstableApi;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;

@RequiresApi(29)
@OptIn(markerClass = UnstableApi.class)
public final class RecordingService extends Service {
    private static final String CHANNEL = "recordings";
    private static final int NOTIFICATION = 4104;
    private JSONObject job;
    private LiveRecording recorder;
    private PowerManager.WakeLock wakeLock;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) { stopSelf(); return START_NOT_STICKY; }
        String id = intent.getStringExtra(RecordingAlarm.EXTRA_ID);
        if (RecordingAlarm.ACTION_STOP.equals(intent.getAction())) {
            if (job != null && job.optString("id").equals(id)) recorder.stop();
            else if (job == null) stopSelf();
            return START_NOT_STICKY;
        }
        if (job != null) return START_NOT_STICKY;
        job = RecordingAlarm.job(this, id);
        if (job == null || !"starting".equals(job.optString("state"))) {
            stopSelf();
            return START_NOT_STICKY;
        }
        NotificationManager notifications = getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel(CHANNEL, "Recordings",
                NotificationManager.IMPORTANCE_LOW));
        try {
            startForeground(NOTIFICATION, notification("Opening live stream…"));
            long remaining = RecordingAlarm.end(job) - System.currentTimeMillis();
            if (remaining <= 0) {
                RecordingAlarm.update(this, job, "missed", "The recording window has passed.", null);
                stopSelf();
                return START_NOT_STICKY;
            }
            wakeLock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,
                    "RugareTV:Recording");
            wakeLock.acquire(remaining + 30_000L);
            recorder = new LiveRecording(this, (state, message, file) -> {
                if ("idle".equals(state)) {
                    RecordingAlarm.update(this, job, file == null ? "failed" : "saved", message, file);
                    stopForeground(STOP_FOREGROUND_REMOVE);
                    stopSelf();
                } else {
                    RecordingAlarm.update(this, job, state, message, null);
                    notifications.notify(NOTIFICATION, notification(message));
                }
            });
            List<String> sources = new ArrayList<>();
            JSONArray urls = job.optJSONArray("sources");
            for (int i = 0; urls != null && i < urls.length(); i++) sources.add(urls.optString(i));
            recorder.start(sources, job.optString("title"), remaining, job.optBoolean("instant"));
        } catch (RuntimeException failure) {
            RecordingAlarm.update(this, job, "failed", "Android could not run the background recording.", null);
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    private Notification notification(String message) {
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        Intent stop = new Intent(this, RecordingService.class).setAction(RecordingAlarm.ACTION_STOP)
                .putExtra(RecordingAlarm.EXTRA_ID, job.optString("id"));
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return new Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.presence_video_online)
                .setContentTitle(job.optString("title"))
                .setContentText(message)
                .setContentIntent(PendingIntent.getActivity(this, 0, open, flags))
                .addAction(new Notification.Action.Builder(null, "Stop recording",
                        PendingIntent.getService(this, 0, stop, flags)).build())
                .setOnlyAlertOnce(true).setOngoing(true).build();
    }

    @Override public void onTimeout(int startId, int fgsType) {
        if (recorder != null) recorder.stop();
        stopSelf();
    }

    @Override public void onDestroy() {
        if (recorder != null) recorder.stop();
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        super.onDestroy();
    }
}
