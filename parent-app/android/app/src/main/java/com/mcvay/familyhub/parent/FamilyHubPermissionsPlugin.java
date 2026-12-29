package com.mcvay.familyhub.parent;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Opens the Android settings screens needed to recover from denied
 * notification or location permissions (shared/permissions.js drives it).
 */
@CapacitorPlugin(name = "FamilyHubPermissions")
public class FamilyHubPermissionsPlugin extends Plugin {

    private void launchSettings(Intent intent, PluginCall call) {
        try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open settings: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Intent intent;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            intent.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
        } else {
            intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getContext().getPackageName()));
        }
        launchSettings(intent, call);
    }

    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        launchSettings(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS), call);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        launchSettings(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:" + getContext().getPackageName())), call);
    }
}
