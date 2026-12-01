package com.mangezi.ftaiptv;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.StateListDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.text.TextUtils;
import android.util.StateSet;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup.LayoutParams;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.annotation.OptIn;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.ui.PlayerView;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

@OptIn(markerClass = UnstableApi.class)
public final class RecordingPlayerActivity extends Activity {
    static final String EXTRA_TELEVISION = "television";
    private static final int[] TRANSPORT_BUTTONS = {
            androidx.media3.ui.R.id.exo_prev, androidx.media3.ui.R.id.exo_rew_with_amount,
            androidx.media3.ui.R.id.exo_play_pause, androidx.media3.ui.R.id.exo_ffwd_with_amount,
            androidx.media3.ui.R.id.exo_next
    };
    private final List<MediaItem> recordings = new ArrayList<>();
    private PlayerView view;
    private ExoPlayer player;
    private TextView title;
    private boolean television;
    private int itemIndex;
    private int handledKey;
    private long position;
    private boolean autoplay = true;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        television = getIntent().getBooleanExtra(EXTRA_TELEVISION, false);
        String selected = state == null ? getIntent().getStringExtra(RecordingAlarm.EXTRA_ID)
                : state.getString(RecordingAlarm.EXTRA_ID);
        if (!loadRecordings(selected)) {
            android.widget.Toast.makeText(this, "This recording could not be found.", android.widget.Toast.LENGTH_SHORT).show();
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
        if (!television) {
            ViewCompat.setOnApplyWindowInsetsListener(root, (target, insets) -> {
                androidx.core.graphics.Insets safe = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                        | WindowInsetsCompat.Type.displayCutout());
                target.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return insets;
            });
        }
        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        int padding = (int) (8 * getResources().getDisplayMetrics().density);
        header.setPadding(padding, 0, padding, 0);
        header.setMinimumHeight((int) (48 * getResources().getDisplayMetrics().density));
        Button back = new Button(this);
        back.setText("Back");
        back.setOnClickListener(button -> finish());
        if (!television) header.addView(back);
        title = new TextView(this);
        title.setText(recordings.get(itemIndex).mediaMetadata.title);
        title.setTextColor(Color.WHITE);
        title.setSingleLine();
        title.setEllipsize(TextUtils.TruncateAt.END);
        title.setTextSize(18);
        header.addView(title, new LinearLayout.LayoutParams(0, LayoutParams.WRAP_CONTENT, 1));
        view = (PlayerView) getLayoutInflater().inflate(R.layout.recording_player, root, false);
        view.setKeepScreenOn(true);
        view.setFocusable(true);
        view.setErrorMessageProvider(error -> android.util.Pair.create(0, "This recording could not be played."));
        if (television) {
            FrameLayout fullscreen = new FrameLayout(this);
            fullscreen.setBackgroundColor(Color.BLACK);
            fullscreen.addView(view, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
            header.setBackgroundColor(0x88000000);
            header.setVisibility(View.GONE);
            fullscreen.addView(header, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, Gravity.TOP));
            view.setControllerVisibilityListener((PlayerView.ControllerVisibilityListener) header::setVisibility);
            outlineFocusedControls();
            setContentView(fullscreen);
            WindowInsetsControllerCompat insets = WindowCompat.getInsetsController(getWindow(), fullscreen);
            insets.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            insets.hide(WindowInsetsCompat.Type.systemBars());
        } else {
            root.addView(header);
            root.addView(view, new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0, 1));
            setContentView(root);
        }
        view.requestFocus();
    }

    private void outlineFocusedControls() {
        float density = getResources().getDisplayMetrics().density;
        for (int id : TRANSPORT_BUTTONS) {
            View control = view.findViewById(id);
            if (control == null) continue;
            GradientDrawable outline = new GradientDrawable();
            outline.setCornerRadius(8 * density);
            outline.setStroke(Math.round(2 * density), 0xff63b2ff);
            StateListDrawable highlight = new StateListDrawable();
            highlight.addState(new int[]{android.R.attr.state_focused}, outline);
            highlight.addState(StateSet.WILD_CARD, new ColorDrawable(Color.TRANSPARENT));
            Drawable icon = control.getForeground();
            control.setForeground(icon == null ? highlight : new LayerDrawable(new Drawable[]{icon, highlight}));
        }
    }

    private boolean loadRecordings(String selected) {
        try {
            JSONArray listing = new JSONArray(RecordingAlarm.list(this, true));
            List<JSONObject> saved = new ArrayList<>();
            for (int i = 0; i < listing.length(); i++) {
                JSONObject entry = listing.getJSONObject(i);
                if ("saved".equals(entry.optString("state"))) saved.add(entry);
            }
            saved.sort((first, second) -> Long.compare(second.optLong("start"), first.optLong("start")));
            for (JSONObject entry : saved) {
                String id = entry.optString("id");
                Uri file = RecordingAlarm.savedRecording(this, id);
                if (file == null || !"content".equals(file.getScheme())) continue;
                if (id.equals(selected)) itemIndex = recordings.size();
                recordings.add(new MediaItem.Builder().setMediaId(id).setUri(file)
                        .setMediaMetadata(new MediaMetadata.Builder().setTitle(entry.optString("title")).build())
                        .build());
            }
            return !recordings.isEmpty() && recordings.get(itemIndex).mediaId.equals(selected);
        } catch (JSONException invalid) {
            return false;
        }
    }

    @Override protected void onStart() {
        super.onStart();
        if (view == null) return;
        player = new ExoPlayer.Builder(this).build();
        player.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true);
        player.setHandleAudioBecomingNoisy(true);
        player.setPauseAtEndOfMediaItems(true);
        player.addListener(new Player.Listener() {
            @Override public void onMediaItemTransition(MediaItem item, int reason) {
                if (item != null) title.setText(item.mediaMetadata.title);
            }
        });
        view.setPlayer(player);
        player.setMediaItems(recordings, itemIndex, position);
        player.prepare();
        player.setPlayWhenReady(autoplay);
        if (television) {
            view.showController();
            view.findViewById(androidx.media3.ui.R.id.exo_play_pause).requestFocus();
        }
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        if (!television || view == null) return super.dispatchKeyEvent(event);
        int key = event.getKeyCode();
        if (event.getAction() == KeyEvent.ACTION_UP && handledKey == key) {
            handledKey = 0;
            return true;
        }
        if (event.getAction() != KeyEvent.ACTION_DOWN) return super.dispatchKeyEvent(event);
        int direction = key == KeyEvent.KEYCODE_DPAD_LEFT ? -1 : key == KeyEvent.KEYCODE_DPAD_RIGHT ? 1 : 0;
        boolean select = key == KeyEvent.KEYCODE_DPAD_CENTER || key == KeyEvent.KEYCODE_ENTER;
        if (direction == 0 && !select && key != KeyEvent.KEYCODE_DPAD_UP && key != KeyEvent.KEYCODE_DPAD_DOWN) {
            return super.dispatchKeyEvent(event);
        }
        View focused = getCurrentFocus();
        boolean reveal = !view.isControllerFullyVisible() || focused == null || focused == view;
        int current = transportIndex(focused);
        view.showController();
        if (reveal || (direction != 0 && current >= 0)) {
            int target = reveal ? 2 : current;
            int index = target + direction;
            while (index >= 0 && index < TRANSPORT_BUTTONS.length) {
                View control = view.findViewById(TRANSPORT_BUTTONS[index]);
                if (control != null && control.isEnabled() && control.requestFocus()) break;
                if (direction == 0) break;
                index += direction;
            }
            handledKey = key;
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    private int transportIndex(View focused) {
        if (focused == null) return -1;
        for (int i = 0; i < TRANSPORT_BUTTONS.length; i++) {
            if (focused.getId() == TRANSPORT_BUTTONS[i]) return i;
        }
        return -1;
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        rememberPlayback();
        if (!recordings.isEmpty()) state.putString(RecordingAlarm.EXTRA_ID, recordings.get(itemIndex).mediaId);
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
        itemIndex = player.getCurrentMediaItemIndex();
        position = player.getCurrentPosition();
        autoplay = player.getPlayWhenReady();
    }
}
