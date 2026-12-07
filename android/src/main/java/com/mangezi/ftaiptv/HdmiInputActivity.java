package com.mangezi.ftaiptv;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.media.tv.TvContentRating;
import android.media.tv.TvContract;
import android.media.tv.TvInputInfo;
import android.media.tv.TvInputManager;
import android.media.tv.TvView;
import android.os.Bundle;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public final class HdmiInputActivity extends Activity {
    private static final String EXTRA_INPUT = "input";
    private static final String TAG = "RugareHdmiInput";

    private String inputId;
    private TvView tvView;
    private TextView status;

    static List<TvInputInfo> ports(Context context) {
        List<TvInputInfo> ports = new ArrayList<>();
        TvInputManager manager = context.getSystemService(TvInputManager.class);
        if (manager == null) return ports;

        for (TvInputInfo input : manager.getTvInputList()) {
            // A CEC device can be listed separately from its physical HDMI port.
            if (isPhysicalHdmiPort(input)) {
                ports.add(input);
            }
        }
        Collections.sort(ports, (first, second) -> first.loadLabel(context).toString()
                .compareTo(second.loadLabel(context).toString()));
        return ports;
    }

    private static boolean isPhysicalHdmiPort(TvInputInfo input) {
        return input != null && input.getType() == TvInputInfo.TYPE_HDMI && input.getParentId() == null;
    }

    static Intent intentFor(Context context, TvInputInfo input) {
        return new Intent(context, HdmiInputActivity.class).putExtra(EXTRA_INPUT, input.getId());
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        inputId = getIntent().getStringExtra(EXTRA_INPUT);
        TvInputManager manager = getSystemService(TvInputManager.class);
        if (inputId == null || manager == null || !isPhysicalHdmiPort(manager.getTvInputInfo(inputId))) {
            finish();
            return;
        }

        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_FULLSCREEN);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        tvView = new TvView(this);
        root.addView(tvView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        status = new TextView(this);
        status.setTextColor(Color.WHITE);
        status.setBackgroundColor(0xE6202020);
        status.setTextSize(18);
        int padding = Math.round(16 * getResources().getDisplayMetrics().density);
        status.setPadding(padding, padding, padding, padding);
        root.addView(status, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        setContentView(root);

        tvView.setCallback(new TvView.TvInputCallback() {
            @Override
            public void onVideoAvailable(String id) {
                status.setVisibility(View.GONE);
                Log.i(TAG, "HDMI video available");
            }

            @Override
            public void onVideoUnavailable(String id, int reason) {
                showStatus(reason == TvInputManager.VIDEO_UNAVAILABLE_REASON_TUNING
                        ? R.string.hdmi_waiting : R.string.hdmi_no_signal);
            }

            @Override
            public void onConnectionFailed(String id) {
                showStatus(R.string.hdmi_unavailable);
            }

            @Override
            public void onDisconnected(String id) {
                showStatus(R.string.hdmi_unavailable);
            }

            @Override
            public void onContentBlocked(String id, TvContentRating rating) {
                showStatus(R.string.hdmi_blocked);
            }
        });
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (tvView != null) {
            showStatus(R.string.hdmi_waiting);
            tvView.tune(inputId, TvContract.buildChannelUriForPassthroughInput(inputId));
        }
    }

    @Override
    protected void onStop() {
        if (tvView != null) tvView.reset();
        super.onStop();
    }

    private void showStatus(int message) {
        status.setText(message);
        status.setVisibility(View.VISIBLE);
    }
}
