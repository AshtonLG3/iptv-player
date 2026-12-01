package com.mangezi.ftaiptv;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.ViewGroup.LayoutParams;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.annotation.OptIn;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.ui.PlayerView;

@OptIn(markerClass = UnstableApi.class)
public final class RecordingPlayerActivity extends Activity {
    private Uri recording;
    private PlayerView view;
    private ExoPlayer player;
    private long position;
    private boolean autoplay = true;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        recording = getIntent().getData();
        if (recording == null || !"content".equals(recording.getScheme())) {
            finish();
            return;
        }
        if (state != null) {
            position = state.getLong("position");
            autoplay = state.getBoolean("autoplay", true);
        }
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.BLACK);
        ViewCompat.setOnApplyWindowInsetsListener(root, (target, insets) -> {
            androidx.core.graphics.Insets safe = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.displayCutout());
            target.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            return insets;
        });
        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        Button back = new Button(this);
        back.setText("Back");
        back.setOnClickListener(button -> finish());
        header.addView(back);
        TextView title = new TextView(this);
        title.setText(getIntent().getStringExtra(Intent.EXTRA_TITLE));
        title.setTextColor(Color.WHITE);
        title.setSingleLine();
        title.setEllipsize(TextUtils.TruncateAt.END);
        title.setTextSize(18);
        header.addView(title, new LinearLayout.LayoutParams(0, LayoutParams.WRAP_CONTENT, 1));
        root.addView(header);
        view = (PlayerView) getLayoutInflater().inflate(R.layout.recording_player, root, false);
        view.setKeepScreenOn(true);
        view.setFocusable(true);
        view.setErrorMessageProvider(error -> android.util.Pair.create(0, "This recording could not be played."));
        root.addView(view, new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(root);
        view.requestFocus();
    }

    @Override protected void onStart() {
        super.onStart();
        if (view == null) return;
        player = new ExoPlayer.Builder(this).build();
        player.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true);
        player.setHandleAudioBecomingNoisy(true);
        view.setPlayer(player);
        player.setMediaItem(MediaItem.fromUri(recording), position);
        player.prepare();
        player.setPlayWhenReady(autoplay);
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        rememberPlayback();
        state.putLong("position", position);
        state.putBoolean("autoplay", autoplay);
        super.onSaveInstanceState(state);
    }

    @Override protected void onStop() {
        if (player != null) {
            rememberPlayback();
            view.setPlayer(null);
            player.release();
            player = null;
        }
        super.onStop();
    }

    private void rememberPlayback() {
        if (player == null) return;
        position = player.getCurrentPosition();
        autoplay = player.getPlayWhenReady();
    }
}
