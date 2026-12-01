package com.mangezi.ftaiptv;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.MediaStore;
import androidx.annotation.RequiresApi;
import androidx.media3.common.C;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.common.util.UriUtil;
import androidx.media3.datasource.DataSourceInputStream;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.hls.playlist.HlsMediaPlaylist;
import androidx.media3.exoplayer.hls.playlist.HlsMultivariantPlaylist;
import androidx.media3.exoplayer.hls.playlist.HlsPlaylist;
import androidx.media3.exoplayer.hls.playlist.HlsPlaylistParser;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.List;

@RequiresApi(29)
@UnstableApi
final class LiveRecording {
    interface Listener { void state(String state, String message, Uri file); }

    private static final int MAX_SEGMENT_BYTES = 16 * 1024 * 1024;
    private static final long MAX_RECORDING_BYTES = 8L * 1024 * 1024 * 1024;
    private final ContentResolver resolver;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Listener listener;
    private final DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
            .setUserAgent("Rugare TV/" + BuildConfig.VERSION_NAME + " Android")
            .setConnectTimeoutMs(8000).setReadTimeoutMs(8000);
    private volatile boolean stopping;
    private Thread worker;

    static boolean supports(HlsMediaPlaylist playlist) {
        return !playlist.hasEndTag && !playlist.segments.isEmpty() && playlist.protectionSchemes == null
                && playlist.segments.stream().allMatch(LiveRecording::supportsSegment);
    }

    private static boolean supportsSegment(HlsMediaPlaylist.Segment segment) {
        return segment.initializationSegment == null && segment.drmInitData == null
                && segment.fullSegmentEncryptionKeyUri == null && !segment.hasGapTag;
    }

    LiveRecording(Context context, Listener listener) {
        resolver = context.getContentResolver();
        this.listener = listener;
    }

    void start(List<String> sources, String title, long durationMs, boolean instant) {
        if (worker != null) return;
        stopping = false;
        listener.state("starting", "Opening recording stream…", null);
        long deadline = SystemClock.elapsedRealtime() + durationMs;
        worker = new Thread(() -> capture(sources, title, deadline, instant), "rugare-recording");
        worker.start();
    }

    void stop() {
        if (worker == null || stopping) return;
        stopping = true;
        listener.state("saving", "Saving recording…", null);
    }

    private void capture(List<String> sources, String title, long deadline, boolean instant) {
        String label = title == null ? "" : title.replaceAll("[^\\p{L}\\p{N} _.-]", "").trim();
        if (label.length() > 60) label = label.substring(0, 60);
        String name = "Rugare TV - " + (label.isEmpty() ? "Live TV" : label) + " - "
                + new SimpleDateFormat("yyyy-MM-dd HH-mm-ss-SSS", Locale.ROOT)
                .format(new Date()) + ".ts";
        Uri output = null;
        long written = 0;
        boolean storageHealthy = false;
        boolean saved = false;
        String reason = "";
        try {
            HlsPlaylistParser parser = new HlsPlaylistParser();
            HlsMediaPlaylist initial = findPlaylist(parser, sources, deadline);
            if (stopping) return;
            main.post(() -> {
                if (!stopping) listener.state("recording", "Recording live channel…", null);
            });
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, name);
            values.put(MediaStore.Downloads.MIME_TYPE, "video/mp2t");
            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Rugare TV");
            values.put(MediaStore.Downloads.IS_PENDING, 1);
            output = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (output == null) throw new RecordingException("Could not create the recording file.");
            long next = initial.mediaSequence + initial.segments.size() - (instant ? 1 : 0);
            long started = SystemClock.elapsedRealtime();
            long lastData = started;
            Integer discontinuity = null;
            try (OutputStream file = resolver.openOutputStream(output)) {
                if (file == null) throw new RecordingException("Could not open the recording file.");
                try {
                    boolean first = true;
                    capture: while (!stopping && SystemClock.elapsedRealtime() < deadline) {
                        HlsPlaylist refreshed = first ? initial : loadPlaylist(parser, initial.baseUri);
                        first = false;
                        if (!(refreshed instanceof HlsMediaPlaylist))
                            throw new RecordingException("The live playlist changed.");
                        HlsMediaPlaylist playlist = (HlsMediaPlaylist) refreshed;
                        if (playlist.protectionSchemes != null)
                            throw new RecordingException("This stream is protected.");
                        if (playlist.mediaSequence > next)
                            throw new RecordingException("The live stream skipped part of the recording.");
                        for (long i = next - playlist.mediaSequence; i < playlist.segments.size(); i++) {
                            if (stopping || SystemClock.elapsedRealtime() >= deadline) break capture;
                            HlsMediaPlaylist.Segment segment = playlist.segments.get((int) i);
                            int sequence = playlist.discontinuitySequence + segment.relativeDiscontinuitySequence;
                            if (discontinuity != null && discontinuity != sequence)
                                throw new RecordingException("The live feed changed format.");
                            byte[] bytes = loadSegment(playlist, segment);
                            if (written + bytes.length > MAX_RECORDING_BYTES)
                                throw new RecordingException("Recording reached the 8 GB file limit.");
                            try {
                                file.write(bytes);
                            } catch (IOException error) {
                                throw new StorageException();
                            }
                            written += bytes.length;
                            discontinuity = sequence;
                            next++;
                            lastData = SystemClock.elapsedRealtime();
                        }
                        if (playlist.hasEndTag) break;
                        if (SystemClock.elapsedRealtime() - lastData > 45000)
                            throw new RecordingException("The stream did not provide new video.");
                        long delay = Math.max(1000, Math.min(5000, playlist.targetDurationUs / 2000));
                        for (long elapsed = 0; elapsed < delay && !stopping
                                && SystemClock.elapsedRealtime() < deadline; elapsed += 250)
                            Thread.sleep(250);
                    }
                } catch (StorageException error) {
                    throw error;
                } catch (IOException | InterruptedException error) {
                    reason = error instanceof RecordingException ? error.getMessage() : "The live stream became unavailable.";
                }
            }
            storageHealthy = true;
        } catch (IOException | RuntimeException error) {
            reason = error instanceof RecordingException ? error.getMessage() : "Could not save the recording.";
        } finally {
            if (output != null) {
                try {
                    if (storageHealthy && written > 0) {
                        ContentValues visible = new ContentValues();
                        visible.put(MediaStore.Downloads.IS_PENDING, 0);
                        saved = resolver.update(output, visible, null, null) > 0;
                    }
                } catch (RuntimeException error) {
                    reason = "Could not publish the recording.";
                }
                if (!saved) {
                    try { resolver.delete(output, null, null); }
                    catch (RuntimeException error) { reason = "Could not remove the incomplete recording."; }
                }
            }
            String message = saved ? "Saved to Downloads/Rugare TV: " + name
                    : reason.isEmpty() ? "No complete video segment was recorded." : reason;
            if (saved && !reason.isEmpty()) message += " " + reason;
            String result = message;
            Uri file = saved ? output : null;
            main.post(() -> { worker = null; listener.state("idle", result, file); });
        }
    }

    private HlsMediaPlaylist findPlaylist(HlsPlaylistParser parser, List<String> sources, long deadline)
            throws IOException {
        for (String address : sources) {
            if (stopping || SystemClock.elapsedRealtime() >= deadline) break;
            try {
                HlsPlaylist entry = loadPlaylist(parser, address);
                if (entry instanceof HlsMediaPlaylist && supports((HlsMediaPlaylist) entry))
                    return (HlsMediaPlaylist) entry;
                if (!(entry instanceof HlsMultivariantPlaylist)) continue;
                HlsMultivariantPlaylist master = (HlsMultivariantPlaylist) entry;
                for (HlsMultivariantPlaylist.Variant variant : master.variants) {
                    if (stopping || SystemClock.elapsedRealtime() >= deadline) break;
                    if (variant.audioGroupId != null && master.audios.stream().anyMatch(audio ->
                            audio.url != null && variant.audioGroupId.equals(audio.groupId))) continue;
                    try {
                        HlsPlaylist child = loadPlaylist(new HlsPlaylistParser(master, null), variant.url.toString());
                        if (child instanceof HlsMediaPlaylist && supports((HlsMediaPlaylist) child))
                            return (HlsMediaPlaylist) child;
                    } catch (IOException error) { /* Try another rendition. */ }
                }
            } catch (IOException error) { /* Try an alternate source. */ }
        }
        throw new RecordingException(stopping ? "Recording stopped before video arrived."
                : "No compatible live stream was available. Recording requires unencrypted MPEG-TS with combined audio and video.");
    }

    private HlsPlaylist loadPlaylist(HlsPlaylistParser parser, String address) throws IOException {
        DefaultHttpDataSource source = http.createDataSource();
        try (DataSourceInputStream input = new DataSourceInputStream(source, request(address, 0, C.LENGTH_UNSET))) {
            input.open();
            return parser.parse(source.getUri(), input);
        }
    }

    private byte[] loadSegment(HlsMediaPlaylist playlist, HlsMediaPlaylist.Segment segment) throws IOException {
        if (!supportsSegment(segment))
            throw new RecordingException("Recording requires an unencrypted MPEG-TS stream.");
        String url = UriUtil.resolve(playlist.baseUri, segment.url);
        try (DataSourceInputStream input = new DataSourceInputStream(http.createDataSource(),
                request(url, segment.byteRangeOffset, segment.byteRangeLength))) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] buffer = new byte[16384];
            for (int count; (count = input.read(buffer)) != -1;) {
                if (bytes.size() + count > MAX_SEGMENT_BYTES)
                    throw new RecordingException("A stream segment exceeded the recording limit.");
                bytes.write(buffer, 0, count);
            }
            byte[] result = bytes.toByteArray();
            if (!isTransportStream(result)) throw new RecordingException("This stream does not provide MPEG-TS video.");
            return result;
        }
    }

    static boolean isTransportStream(byte[] bytes) {
        return bytes.length >= 564 && bytes.length % 188 == 0
                && bytes[0] == 0x47 && bytes[188] == 0x47 && bytes[376] == 0x47;
    }

    private DataSpec request(String address, long offset, long length) throws IOException {
        if (!ChannelPlaybackPolicy.isNetworkUrl(address)) throw new RecordingException("Unsupported stream address.");
        return new DataSpec.Builder().setUri(address).setPosition(offset).setLength(length).build();
    }

    private static final class StorageException extends IOException {}

    private static final class RecordingException extends IOException {
        RecordingException(String message) { super(message); }
    }
}
