package com.mangezi.ftaiptv;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/** Recording jobs are owned by the app process, not by the player activity. */
public final class RecordingAlarm extends BroadcastReceiver {
    static final String ACTION_START = "com.mangezi.ftaiptv.RECORD";
    static final String ACTION_STOP = "com.mangezi.ftaiptv.STOP_RECORDING";
    static final String EXTRA_ID = "job";
    static final String PROCESS = UUID.randomUUID().toString();
    private static final int MAX_JOBS = 30;
    private static final int MAX_MINUTES = 180;

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences("recordings", Context.MODE_PRIVATE);
    }

    static JSONObject job(Context context, String id) {
        if (id == null) return null;
        try { return new JSONObject(store(context).getString(id, "")); }
        catch (Exception invalid) { return null; }
    }

    private static List<JSONObject> jobs(Context context) {
        List<JSONObject> result = new ArrayList<>();
        for (String id : store(context).getAll().keySet()) {
            JSONObject job = job(context, id);
            if (job == null) continue;
            result.add(job);
        }
        result.sort((a, b) -> Long.compare(b.optLong("start"), a.optLong("start")));
        return result;
    }

    static boolean active(JSONObject job) {
        String state = job.optString("state");
        return "starting".equals(state) || "recording".equals(state) || "saving".equals(state);
    }

    static long end(JSONObject job) {
        return job.optLong("start") + job.optInt("minutes") * 60_000L;
    }

    static boolean canSchedule(Context context) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        return alarms != null && (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms());
    }

    static String list(Context context, boolean includeSavedFiles) {
        JSONArray result = new JSONArray();
        Set<String> linkedFiles = new HashSet<>();
        for (JSONObject job : jobs(context)) {
            job.remove("sources");
            job.remove("owner");
            linkedFiles.add(job.optString("file"));
            result.put(job);
        }
        if (includeSavedFiles && Build.VERSION.SDK_INT >= 29) {
            String[] columns = { MediaStore.Downloads._ID, MediaStore.Downloads.DISPLAY_NAME,
                    MediaStore.Downloads.DATE_ADDED };
            try (Cursor files = context.getContentResolver().query(MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                    columns, savedFileSelection(), savedFileArgs(), MediaStore.Downloads.DATE_ADDED + " DESC")) {
                for (int count = 0; files != null && count < MAX_JOBS && files.moveToNext(); count++) {
                    long id = files.getLong(0);
                    Uri file = ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, id);
                    if (linkedFiles.contains(file.toString())) continue;
                    JSONObject entry = new JSONObject();
                    entry.put("id", "file-" + id);
                    entry.put("state", "saved");
                    String name = files.getString(1);
                    entry.put("title", name.replaceFirst("^Rugare TV - ", "")
                            .replaceFirst(" - \\d{4}-\\d{2}-\\d{2} \\d{2}-\\d{2}-\\d{2}-\\d{3}\\.ts$", ""));
                    entry.put("start", files.getLong(2) * 1000L);
                    result.put(entry);
                }
            } catch (Exception unavailable) { /* Job-backed recordings are still available. */ }
        }
        return result.toString();
    }

    static Uri savedRecording(Context context, String id) {
        if (Build.VERSION.SDK_INT < 29 || id == null) return null;
        JSONObject job = job(context, id);
        if (job != null && "saved".equals(job.optString("state"))) {
            String file = job.optString("file");
            return file.isEmpty() ? null : Uri.parse(file);
        }
        if (!id.startsWith("file-")) return null;
        try {
            Uri file = ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                    Long.parseLong(id.substring("file-".length())));
            try (Cursor match = context.getContentResolver().query(file, new String[]{MediaStore.Downloads._ID},
                    savedFileSelection(), savedFileArgs(), null)) {
                if (match != null && match.moveToFirst()) return file;
            }
        } catch (RuntimeException unavailable) { /* The file may have been removed. */ }
        return null;
    }

    static boolean deleteSavedRecording(Context context, String id) {
        Uri file = savedRecording(context, id);
        if (file == null) return false;
        try {
            int deleted = context.getContentResolver().delete(file, savedFileSelection(), savedFileArgs());
            if (deleted == 0) {
                try (Cursor match = context.getContentResolver().query(file,
                        new String[]{MediaStore.Downloads._ID}, null, null, null)) {
                    if (match == null || match.moveToFirst()) return false;
                }
            }
            store(context).edit().remove(id).apply();
            return true;
        } catch (RuntimeException unavailable) {
            return false;
        }
    }

    static void dismiss(Context context, String id) {
        JSONObject job = job(context, id);
        if (job == null) return;
        String state = job.optString("state");
        if ("failed".equals(state) || "missed".equals(state) || "cancelled".equals(state)) {
            store(context).edit().remove(id).apply();
            if (jobs(context).stream().noneMatch(RecordingAlarm::active)) cleanupAbandonedFiles(context);
        }
    }

    @SuppressWarnings("deprecation")
    private static void cleanupAbandonedFiles(Context context) {
        if (Build.VERSION.SDK_INT < 29) return;
        Uri downloads = MediaStore.setIncludePending(MediaStore.Downloads.EXTERNAL_CONTENT_URI);
        String selection = MediaStore.Downloads.RELATIVE_PATH + " = ? AND "
                + MediaStore.Downloads.IS_PENDING + " = 1 AND "
                + MediaStore.Downloads.DISPLAY_NAME + " LIKE ? AND "
                + MediaStore.Downloads.OWNER_PACKAGE_NAME + " = ?";
        try {
            context.getContentResolver().delete(downloads, selection,
                    new String[]{Environment.DIRECTORY_DOWNLOADS + "/Rugare TV/", "Rugare TV - %.ts", context.getPackageName()});
        } catch (RuntimeException unavailable) { /* Leave files the provider won't let this app manage. */ }
    }

    private static String savedFileSelection() {
        return MediaStore.Downloads.RELATIVE_PATH + " = ? AND " + MediaStore.Downloads.IS_PENDING + " = 0 AND "
                + MediaStore.Downloads.DISPLAY_NAME + " LIKE ?";
    }

    private static String[] savedFileArgs() {
        return new String[]{ Environment.DIRECTORY_DOWNLOADS + "/Rugare TV/", "Rugare TV - %.ts" };
    }

    static String create(Context context, String title, String sourcesJson, long start, int minutes) {
        try {
            if (Build.VERSION.SDK_INT < 29) return "Recording requires Android 10 or later.";
            boolean now = start == 0;
            long current = System.currentTimeMillis();
            if (now) start = current;
            if ((!now && start <= current) || start - current > 366L * 24 * 60 * 60_000L)
                return "Choose a future date within the next year.";
            if (minutes < 1 || minutes > MAX_MINUTES)
                return "Choose a duration from 1 to 180 minutes.";
            if (!now && !canSchedule(context)) return "Allow exact alarms in Android to schedule recordings.";

            JSONArray sources = new JSONArray();
            JSONArray requested = new JSONArray(sourcesJson);
            for (int i = 0; i < Math.min(requested.length(), 16); i++) {
                String source = requested.optString(i);
                if (source.length() <= 4096 && ChannelPlaybackPolicy.isNetworkUrl(source)) sources.put(source);
            }
            if (sources.length() == 0) return "Choose a channel with a valid stream.";
            long finish = start + minutes * 60_000L;
            List<JSONObject> existing = reconcile(context);
            for (JSONObject other : existing) {
                if ((active(other) || "scheduled".equals(other.optString("state")))
                        && start < end(other) && other.optLong("start") < finish)
                    return "This overlaps another recording. Choose a different time or duration.";
            }
            if (existing.size() >= MAX_JOBS) {
                JSONObject removable = null;
                for (JSONObject other : existing) {
                    if (!active(other) && !"scheduled".equals(other.optString("state"))) removable = other;
                }
                if (removable == null) return "Cancel a scheduled recording before adding another.";
                store(context).edit().remove(removable.optString("id")).apply();
            }
            JSONObject job = new JSONObject();
            job.put("id", UUID.randomUUID().toString());
            String name = title == null || title.trim().isEmpty() ? "Live TV" : title.trim();
            job.put("title", name.substring(0, Math.min(name.length(), 120)));
            job.put("sources", sources);
            job.put("start", start);
            job.put("minutes", minutes);
            job.put("state", "scheduled");
            job.put("instant", now);
            if (!save(context, job)) return "Could not save the recording request.";
            if (now) {
                if (!launch(context, job)) return "Android could not start the recording.";
            } else {
                try { arm(context, job); }
                catch (RuntimeException blocked) {
                    update(context, job, "failed", "Android could not schedule the recording.", null);
                    return "Android could not schedule the recording.";
                }
            }
            return "";
        } catch (Exception invalid) {
            return "Could not create the recording request.";
        }
    }

    static void update(Context context, JSONObject job, String state, String message, Uri file) {
        try {
            job.put("state", state);
            job.put("message", message);
            if (file != null) job.put("file", file.toString());
            save(context, job);
        } catch (Exception invalid) { /* Fields are supplied by the recorder. */ }
    }

    private static boolean save(Context context, JSONObject job) {
        return store(context).edit().putString(job.optString("id"), job.toString()).commit();
    }

    private static PendingIntent alarm(Context context, String id) {
        Intent intent = new Intent(context, RecordingAlarm.class).setAction(ACTION_START)
                .setData(Uri.parse("rugare-recording://job/" + id)).putExtra(EXTRA_ID, id);
        return PendingIntent.getBroadcast(context, 0, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void arm(Context context, JSONObject job) {
        context.getSystemService(AlarmManager.class).setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,
                Math.max(System.currentTimeMillis(), job.optLong("start")), alarm(context, job.optString("id")));
    }

    static void restore(Context context) {
        if (Build.VERSION.SDK_INT < 29) return;
        List<JSONObject> jobs = reconcile(context);
        if (jobs.stream().noneMatch(RecordingAlarm::active)) cleanupAbandonedFiles(context);
        if (!canSchedule(context)) return;
        for (JSONObject job : jobs) {
            if (!"scheduled".equals(job.optString("state"))) continue;
            try { arm(context, job); }
            catch (RuntimeException blocked) { break; }
        }
    }

    private static List<JSONObject> reconcile(Context context) {
        List<JSONObject> existing = jobs(context);
        for (JSONObject job : existing) {
            if (active(job) && !PROCESS.equals(job.optString("owner"))) {
                update(context, job, "failed", "Android interrupted the recording.", null);
            } else if ("scheduled".equals(job.optString("state"))
                    && end(job) <= System.currentTimeMillis()) {
                update(context, job, "missed", "The recording window has passed.", null);
            }
        }
        return existing;
    }

    private static boolean launch(Context context, JSONObject job) {
        if (!"scheduled".equals(job.optString("state"))) return false;
        try {
            for (JSONObject existing : reconcile(context)) {
                if (!active(existing)) continue;
                update(context, job, "missed", "Another recording was still running.", null);
                return false;
            }
            job.put("owner", PROCESS);
            job.put("state", "starting");
            if (!save(context, job)) return false;
            Intent intent = new Intent(context, RecordingService.class).setAction(ACTION_START)
                    .putExtra(EXTRA_ID, job.optString("id"));
            context.startForegroundService(intent);
            return true;
        } catch (Exception blocked) {
            update(context, job, "failed", "Android could not start the recording.", null);
            return false;
        }
    }

    static void stop(Context context, String id) {
        JSONObject job = job(context, id);
        if (job == null) return;
        if ("scheduled".equals(job.optString("state"))) {
            context.getSystemService(AlarmManager.class).cancel(alarm(context, id));
            update(context, job, "cancelled", "Schedule cancelled.", null);
        } else if (active(job) && PROCESS.equals(job.optString("owner"))) {
            context.startService(new Intent(context, RecordingService.class).setAction(ACTION_STOP)
                    .putExtra(EXTRA_ID, id));
        }
    }

    @Override public void onReceive(Context context, Intent intent) {
        if (Build.VERSION.SDK_INT < 29) return;
        if (!ACTION_START.equals(intent.getAction())) {
            restore(context);
            return;
        }
        JSONObject job = job(context, intent.getStringExtra(EXTRA_ID));
        if (job == null || !"scheduled".equals(job.optString("state"))) return;
        if (end(job) > System.currentTimeMillis()) launch(context, job);
        else update(context, job, "missed", "The recording window has passed.", null);
    }
}
