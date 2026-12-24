package com.mcvay.familyhub.parent;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;

/**
 * Native side of the self-hosted APK updater (shared/updater.js drives it).
 * Downloads a signed shell APK from Firebase Hosting, checks its SHA-256,
 * then opens Android's one-tap installer. Parent-only app updates use the
 * same key as the installed shell so data and sign-in stay intact.
 */
@CapacitorPlugin(name = "FamilyHubUpdate")
public class FamilyHubUpdatePlugin extends Plugin {

    private boolean canInstallPackages() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return getContext().getPackageManager().canRequestPackageInstalls();
        }
        return true;
    }

    @PluginMethod
    public void getInfo(PluginCall call) {
        try {
            PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            long vc = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? pi.getLongVersionCode() : pi.versionCode;
            JSObject ret = new JSObject();
            ret.put("versionCode", vc);
            ret.put("versionName", pi.versionName == null ? "" : pi.versionName);
            ret.put("canInstall", canInstallPackages());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read app version: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open settings: " + e.getMessage());
        }
    }

    @PluginMethod
    public void downloadAndInstall(final PluginCall call) {
        final String urlStr = call.getString("url");
        final String expectedSha = call.getString("sha256", "");
        if (urlStr == null || urlStr.isEmpty()) {
            call.reject("Missing APK URL");
            return;
        }
        if (!canInstallPackages()) {
            call.reject("ALLOW_UNKNOWN_SOURCES");
            return;
        }
        final Activity activity = getActivity();
        if (activity == null) {
            call.reject("App is not ready yet");
            return;
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                try {
                    URL url = new URL(urlStr);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(true);
                    conn.setConnectTimeout(20000);
                    conn.setReadTimeout(30000);
                    conn.connect();
                    int code = conn.getResponseCode();
                    if (code != HttpURLConnection.HTTP_OK) {
                        final String msg = "Download failed (HTTP " + code + ")";
                        activity.runOnUiThread(new Runnable() {
                            public void run() { call.reject(msg); }
                        });
                        return;
                    }
                    File apk = new File(getContext().getCacheDir(), "family-hub-update.apk");
                    MessageDigest md = MessageDigest.getInstance("SHA-256");
                    InputStream in = conn.getInputStream();
                    FileOutputStream out = new FileOutputStream(apk);
                    try {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) > 0) {
                            out.write(buf, 0, n);
                            md.update(buf, 0, n);
                        }
                    } finally {
                        try { in.close(); } catch (Exception ignored) {}
                        try { out.close(); } catch (Exception ignored) {}
                    }
                    if (expectedSha != null && !expectedSha.isEmpty()) {
                        byte[] digest = md.digest();
                        StringBuilder sb = new StringBuilder();
                        for (byte b : digest) sb.append(String.format(Locale.US, "%02x", b));
                        if (!sb.toString().equalsIgnoreCase(expectedSha.trim())) {
                            //noinspection ResultOfMethodCallIgnored
                            apk.delete();
                            final String msg = "Downloaded file failed verification. Try again.";
                            activity.runOnUiThread(new Runnable() {
                                public void run() { call.reject(msg); }
                            });
                            return;
                        }
                    }
                    final File apkFile = apk;
                    activity.runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            try {
                                Uri uri = FileProvider.getUriForFile(getContext(),
                                    getContext().getPackageName() + ".fileprovider", apkFile);
                                Intent intent = new Intent(Intent.ACTION_VIEW);
                                intent.setDataAndType(uri, "application/vnd.android.package-archive");
                                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                                getContext().startActivity(intent);
                                JSObject ret = new JSObject();
                                ret.put("started", true);
                                call.resolve(ret);
                            } catch (Exception e) {
                                call.reject("Could not open installer: " + e.getMessage());
                            }
                        }
                    });
                } catch (Exception e) {
                    final String msg = "Update failed: " + e.getMessage();
                    activity.runOnUiThread(new Runnable() {
                        public void run() { call.reject(msg); }
                    });
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        }).start();
    }
}
