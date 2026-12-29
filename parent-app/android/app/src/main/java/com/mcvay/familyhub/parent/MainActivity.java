package com.mcvay.familyhub.parent;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FamilyHubUpdatePlugin.class);
        registerPlugin(FamilyHubPermissionsPlugin.class);
        registerPlugin(FamilyHubLocationPlugin.class);
        super.onCreate(savedInstanceState);
        ensureNotifyChannel();
    }

    private void ensureNotifyChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel("family_hub", "Family Hub", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Chores, stars & rewards");
        ch.enableVibration(true);
        nm.createNotificationChannel(ch);
    }
}
