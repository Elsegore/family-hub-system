package com.mcvay.familyhub.parent;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * JS bridge for opt-in background location sharing (shared/permissions.js).
 * Starts/stops LocationSharingService and reports permission + sync status.
 * The refresh token stays in app-private SharedPreferences only.
 */
@CapacitorPlugin(
    name = "FamilyHubLocation",
    permissions = {
        @Permission(strings = { Manifest.permission.ACCESS_BACKGROUND_LOCATION }, alias = "backgroundLocation")
    }
)
public class FamilyHubLocationPlugin extends Plugin {

    private static String safe(String s) {
        return s == null ? "" : s.trim();
    }

    private static boolean hasNotificationPermission(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
        return ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    private JSObject buildStatus() {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        if (ctx == null) {
            ret.put("supported", false);
            return ret;
        }
        SharedPreferences prefs = ctx.getSharedPreferences(LocationSharingService.PREFS, Context.MODE_PRIVATE);
        ret.put("supported", true);
        ret.put("running", LocationSharingService.isRunning(ctx));
        ret.put("foregroundPermission", LocationSharingService.hasForegroundLocation(ctx));
        ret.put("backgroundPermission", LocationSharingService.hasBackgroundLocation(ctx));
        ret.put("notificationPermission", hasNotificationPermission(ctx));
        ret.put("configured", LocationSharingService.loadConfig(ctx) != null);
        ret.put("lastUpdate", prefs.getLong(LocationSharingService.K_LAST_UPDATE, 0L));
        ret.put("lastError", prefs.getString(LocationSharingService.K_LAST_ERROR, ""));
        ret.put("userStopped", prefs.getBoolean(LocationSharingService.K_USER_STOPPED, false));
        ret.put("pendingClear", prefs.getBoolean(LocationSharingService.K_PENDING_CLEAR, false));
        return ret;
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(buildStatus());
    }

    @PluginMethod
    public void start(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("App is not ready yet");
            return;
        }
        String familyId = safe(call.getString("familyId"));
        String projectId = safe(call.getString("projectId"));
        String apiKey = safe(call.getString("apiKey"));
        String uid = safe(call.getString("uid"));
        String refreshToken = safe(call.getString("refreshToken"));
        String name = safe(call.getString("name"));
        String role = safe(call.getString("role"));

        JSObject res = buildStatus();
        if (familyId.isEmpty() || projectId.isEmpty() || apiKey.isEmpty() || uid.isEmpty() || refreshToken.isEmpty()) {
            res.put("started", false);
            res.put("reason", "config");
            call.resolve(res);
            return;
        }
        if (!"parent".equals(role) && !"kid".equals(role)) {
            res.put("started", false);
            res.put("reason", "role");
            call.resolve(res);
            return;
        }
        if (!LocationSharingService.hasForegroundLocation(ctx)) {
            res.put("started", false);
            res.put("reason", "foreground-permission");
            call.resolve(res);
            return;
        }
        if (!LocationSharingService.hasBackgroundLocation(ctx)) {
            res.put("started", false);
            res.put("reason", "background-permission");
            call.resolve(res);
            return;
        }

        LocationSharingService.saveConfig(ctx, familyId, projectId, apiKey, uid, refreshToken,
            name.isEmpty() ? "Family member" : name, role);
        SharedPreferences prefs = ctx.getSharedPreferences(LocationSharingService.PREFS, Context.MODE_PRIVATE);
        prefs.edit()
            .putBoolean(LocationSharingService.K_RUNNING, true)
            .putBoolean(LocationSharingService.K_USER_STOPPED, false)
            .putBoolean(LocationSharingService.K_PENDING_CLEAR, false)
            .putLong(LocationSharingService.K_HEARTBEAT, System.currentTimeMillis())
            .putString(LocationSharingService.K_LAST_ERROR, "")
            .apply();
        try {
            Intent intent = new Intent(ctx, LocationSharingService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(intent);
            else ctx.startService(intent);
            res = buildStatus();
            res.put("started", true);
            call.resolve(res);
        } catch (Exception e) {
            prefs.edit()
                .putBoolean(LocationSharingService.K_RUNNING, false)
                .putString(LocationSharingService.K_LAST_ERROR, "Could not start background location: " + e.getMessage())
                .apply();
            res = buildStatus();
            res.put("started", false);
            res.put("reason", "start-failed");
            res.put("error", e.getMessage() == null ? "Could not start background location" : e.getMessage());
            call.resolve(res);
        }
    }

    @PluginMethod
    public void stop(final PluginCall call) {
        final Context ctx = getContext();
        if (ctx == null) {
            call.reject("App is not ready yet");
            return;
        }
        final LocationSharingService.Config cfg = LocationSharingService.loadConfig(ctx);
        SharedPreferences prefs = ctx.getSharedPreferences(LocationSharingService.PREFS, Context.MODE_PRIVATE);
        prefs.edit()
            .putBoolean(LocationSharingService.K_RUNNING, false)
            .putBoolean(LocationSharingService.K_USER_STOPPED, true)
            .apply();
        try { ctx.stopService(new Intent(ctx, LocationSharingService.class)); } catch (Exception ignored) {}

        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                boolean failed = false;
                String errMsg = "";
                if (cfg != null) {
                    try {
                        LocationSharingService.clearRemote(ctx, cfg);
                    } catch (Exception e) {
                        failed = true;
                        errMsg = e.getMessage() == null ? "Could not clear TV map location" : e.getMessage();
                    }
                }
                SharedPreferences p = ctx.getSharedPreferences(LocationSharingService.PREFS, Context.MODE_PRIVATE);
                SharedPreferences.Editor ed = p.edit()
                    .putBoolean(LocationSharingService.K_RUNNING, false)
                    .putBoolean(LocationSharingService.K_USER_STOPPED, true);
                if (!failed) {
                    ed.remove(LocationSharingService.K_REFRESH_TOKEN);
                    ed.putBoolean(LocationSharingService.K_PENDING_CLEAR, false);
                    ed.putString(LocationSharingService.K_LAST_ERROR, "");
                } else {
                    ed.putBoolean(LocationSharingService.K_PENDING_CLEAR, true);
                    ed.putString(LocationSharingService.K_LAST_ERROR, errMsg);
                }
                ed.apply();
                final boolean clearFailed = failed;
                final String clearErr = errMsg;
                new Handler(Looper.getMainLooper()).post(new Runnable() {
                    @Override
                    public void run() {
                        JSObject res = buildStatus();
                        res.put("stopped", true);
                        if (clearFailed) {
                            res.put("clearFailed", true);
                            res.put("error", clearErr);
                        }
                        call.resolve(res);
                    }
                });
            }
        });
        t.start();
    }

    @PluginMethod
    public void requestBackgroundLocation(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("App is not ready yet");
            return;
        }
        if (LocationSharingService.hasBackgroundLocation(ctx)) {
            JSObject res = buildStatus();
            res.put("granted", true);
            res.put("opened", false);
            res.put("needsSettings", false);
            call.resolve(res);
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // Android 11+: the OS only grants "Allow all the time" from app settings.
            try {
                Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + ctx.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
                JSObject res = buildStatus();
                res.put("granted", false);
                res.put("opened", true);
                res.put("needsSettings", true);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Could not open settings: " + e.getMessage());
            }
            return;
        }
        if (Build.VERSION.SDK_INT == Build.VERSION_CODES.Q) {
            requestPermissionForAlias("backgroundLocation", call, "backgroundPermissionCallback");
            return;
        }
        JSObject res = buildStatus();
        res.put("granted", true);
        res.put("opened", false);
        res.put("needsSettings", false);
        call.resolve(res);
    }

    @PermissionCallback
    private void backgroundPermissionCallback(PluginCall call) {
        Context ctx = getContext();
        JSObject res = buildStatus();
        res.put("granted", ctx != null && LocationSharingService.hasBackgroundLocation(ctx));
        res.put("opened", false);
        res.put("needsSettings", false);
        call.resolve(res);
    }
}
