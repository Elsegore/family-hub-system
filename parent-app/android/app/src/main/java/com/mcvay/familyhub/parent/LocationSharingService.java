package com.mcvay.familyhub.parent;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

import androidx.core.app.NotificationCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * Opt-in Android foreground service that keeps sharing this phone's location
 * with the family while the app is minimized or swiped away. It stores the
 * refresh token only in app-private SharedPreferences, exchanges it for a
 * short-lived Firebase ID token, and writes the same payload as the web app
 * to families/{familyId}/locations/{uid} every 5 minutes.
 *
 * The ongoing notification has a Stop sharing action. Force-stop or reboot
 * stops the service; nothing restarts it at boot.
 */
public class LocationSharingService extends Service {

    public static final String PREFS = "family_hub_location";
    public static final String CHANNEL_ID = "family_hub_location";
    public static final int NOTIFICATION_ID = 4217;
    public static final long INTERVAL_MS = 5L * 60L * 1000L;
    public static final long STALE_AFTER_MS = 30L * 60L * 1000L;

    public static final String K_FAMILY = "familyId";
    public static final String K_PROJECT = "projectId";
    public static final String K_API_KEY = "apiKey";
    public static final String K_UID = "uid";
    public static final String K_REFRESH_TOKEN = "refreshToken";
    public static final String K_NAME = "name";
    public static final String K_ROLE = "role";
    public static final String K_RUNNING = "running";
    public static final String K_USER_STOPPED = "userStopped";
    public static final String K_PENDING_CLEAR = "pendingClear";
    public static final String K_LAST_UPDATE = "lastUpdate";
    public static final String K_LAST_ERROR = "lastError";
    public static final String K_HEARTBEAT = "heartbeat";

    public static class Config {
        public String familyId;
        public String projectId;
        public String apiKey;
        public String uid;
        public String refreshToken;
        public String name;
        public String role;
    }

    private Handler handler;
    private LocationManager locationManager;
    private LocationListener activeListener;
    private Runnable locationTimeout;
    private boolean loopStarted = false;
    private boolean updating = false;

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            if (!loopStarted) return;
            updateNow();
            handler.postDelayed(this, INTERVAL_MS);
        }
    };

    private interface SimpleLocationCallback {
        void onLocation(Location loc);
    }

    public static String stopAction(Context ctx) {
        return ctx.getPackageName() + ".action.STOP_LOCATION_SHARING";
    }

    public static boolean hasForegroundLocation(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        return ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || ctx.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean hasBackgroundLocation(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return true;
        return ctx.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean isRunning(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!prefs.getBoolean(K_RUNNING, false)) return false;
        long hb = prefs.getLong(K_HEARTBEAT, 0L);
        return hb > 0L && (System.currentTimeMillis() - hb) < STALE_AFTER_MS;
    }

    public static Config loadConfig(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        Config c = new Config();
        c.familyId = prefs.getString(K_FAMILY, "");
        c.projectId = prefs.getString(K_PROJECT, "");
        c.apiKey = prefs.getString(K_API_KEY, "");
        c.uid = prefs.getString(K_UID, "");
        c.refreshToken = prefs.getString(K_REFRESH_TOKEN, "");
        c.name = prefs.getString(K_NAME, "Family member");
        c.role = prefs.getString(K_ROLE, "");
        if (c.familyId.isEmpty() || c.projectId.isEmpty() || c.apiKey.isEmpty() || c.uid.isEmpty() || c.refreshToken.isEmpty()) {
            return null;
        }
        if (c.name == null || c.name.trim().isEmpty()) c.name = "Family member";
        return c;
    }

    public static void saveConfig(Context ctx, String familyId, String projectId, String apiKey, String uid,
                                  String refreshToken, String name, String role) {
        SharedPreferences.Editor ed = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        ed.putString(K_FAMILY, familyId)
            .putString(K_PROJECT, projectId)
            .putString(K_API_KEY, apiKey)
            .putString(K_UID, uid)
            .putString(K_REFRESH_TOKEN, refreshToken)
            .putString(K_NAME, name)
            .putString(K_ROLE, role);
        ed.apply();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        handler = new Handler(Looper.getMainLooper());
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        ensureChannel();
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Location sharing", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("Shows while this phone is sharing its location with family");
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    private Notification buildNotification() {
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) piFlags |= PendingIntent.FLAG_IMMUTABLE;

        PendingIntent contentIntent = null;
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (open != null) {
            open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            contentIntent = PendingIntent.getActivity(this, 1, open, piFlags);
        }

        Intent stop = new Intent(this, LocationSharingService.class);
        stop.setAction(stopAction(this));
        PendingIntent stopIntent = PendingIntent.getService(this, 2, stop, piFlags);

        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_family_hub)
            .setContentTitle("Family Hub location sharing")
            .setContentText("Sharing this phone's location with your family")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .addAction(R.drawable.ic_stat_family_hub, "Stop sharing", stopIntent);
        if (contentIntent != null) b.setContentIntent(contentIntent);
        return b.build();
    }

    private boolean enterForeground() {
        try {
            Notification n = buildNotification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } else {
                startForeground(NOTIFICATION_ID, n);
            }
            return true;
        } catch (Exception e) {
            SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
            prefs.edit()
                .putBoolean(K_RUNNING, false)
                .putString(K_LAST_ERROR, "Background location could not start: " + safeMessage(e))
                .apply();
            return false;
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && stopAction(this).equals(intent.getAction())) {
            stopFromNotification();
            return START_NOT_STICKY;
        }
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        boolean wanted = prefs.getBoolean(K_RUNNING, false);
        if (!wanted || loadConfig(this) == null || !hasForegroundLocation(this)) {
            prefs.edit().putBoolean(K_RUNNING, false).apply();
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!enterForeground()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        startLoop();
        return START_STICKY;
    }

    private void startLoop() {
        if (loopStarted) return;
        loopStarted = true;
        handler.removeCallbacks(tick);
        handler.post(tick);
    }

    private void stopLoop() {
        loopStarted = false;
        if (handler != null) handler.removeCallbacks(tick);
        cancelLocationRequest();
    }

    @Override
    public void onDestroy() {
        loopStarted = false;
        if (handler != null) handler.removeCallbacksAndMessages(null);
        cancelLocationRequest();
        try { stopForeground(true); } catch (Exception ignored) {}
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        prefs.edit().putBoolean(K_RUNNING, false).apply();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void stopFromNotification() {
        loopStarted = false;
        if (handler != null) handler.removeCallbacksAndMessages(null);
        cancelLocationRequest();
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        prefs.edit()
            .putBoolean(K_RUNNING, false)
            .putBoolean(K_USER_STOPPED, true)
            .apply();
        try { stopForeground(true); } catch (Exception ignored) {}
        final Config cfg = loadConfig(this);
        new Thread(new Runnable() {
            @Override
            public void run() {
                String err = "";
                if (cfg != null) {
                    for (int attempt = 0; attempt < 3; attempt++) {
                        try {
                            clearRemote(LocationSharingService.this, cfg);
                            err = "";
                            break;
                        } catch (Exception e) {
                            err = friendlyError(e);
                        }
                        try { Thread.sleep(2000); } catch (InterruptedException ie) { break; }
                    }
                }
                SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
                SharedPreferences.Editor ed = p.edit();
                if (err.isEmpty()) {
                    ed.remove(K_REFRESH_TOKEN).putBoolean(K_PENDING_CLEAR, false).putString(K_LAST_ERROR, "");
                } else {
                    ed.putBoolean(K_PENDING_CLEAR, true).putString(K_LAST_ERROR, err);
                }
                ed.apply();
                stopSelf();
            }
        }).start();
    }

    private void updateNow() {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (!prefs.getBoolean(K_RUNNING, false)) return;
        prefs.edit().putLong(K_HEARTBEAT, System.currentTimeMillis()).apply();
        if (updating) return;
        if (!hasForegroundLocation(this)) {
            prefs.edit().putString(K_LAST_ERROR, "Location permission is off").apply();
            return;
        }
        final Config cfg = loadConfig(this);
        if (cfg == null) {
            prefs.edit().putString(K_LAST_ERROR, "Sign in again on this phone to keep sharing location").apply();
            return;
        }
        updating = true;
        requestBestLocation(new SimpleLocationCallback() {
            @Override
            public void onLocation(final Location loc) {
                updating = false;
                SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
                if (!p.getBoolean(K_RUNNING, false)) return;
                if (loc == null) {
                    p.edit().putString(K_LAST_ERROR, "Could not get a location fix. Check that phone Location is on.").apply();
                    return;
                }
                final double lat = loc.getLatitude();
                final double lon = loc.getLongitude();
                final double acc = loc.hasAccuracy() ? loc.getAccuracy() : 0d;
                final long at = System.currentTimeMillis();
                new Thread(new Runnable() {
                    @Override
                    public void run() {
                        SharedPreferences sp = getSharedPreferences(PREFS, MODE_PRIVATE);
                        try {
                            pushRemote(LocationSharingService.this, cfg, lat, lon, acc, at);
                            sp.edit()
                                .putLong(K_LAST_UPDATE, at)
                                .putLong(K_HEARTBEAT, System.currentTimeMillis())
                                .putString(K_LAST_ERROR, "")
                                .apply();
                        } catch (Exception e) {
                            sp.edit()
                                .putLong(K_HEARTBEAT, System.currentTimeMillis())
                                .putString(K_LAST_ERROR, friendlyError(e))
                                .apply();
                        }
                    }
                }).start();
            }
        });
    }

    private void cancelLocationRequest() {
        if (handler != null && locationTimeout != null) {
            handler.removeCallbacks(locationTimeout);
            locationTimeout = null;
        }
        if (locationManager != null && activeListener != null) {
            try { locationManager.removeUpdates(activeListener); } catch (Exception ignored) {}
        }
        activeListener = null;
    }

    @SuppressWarnings("deprecation")
    private void requestBestLocation(final SimpleLocationCallback cb) {
        if (locationManager == null) {
            cb.onLocation(null);
            return;
        }
        Location best = null;
        try {
            List<String> providers = locationManager.getProviders(true);
            for (String provider : providers) {
                Location l = locationManager.getLastKnownLocation(provider);
                if (l == null) continue;
                if (best == null || l.getTime() > best.getTime()) best = l;
            }
            if (best != null && System.currentTimeMillis() - best.getTime() <= 2L * 60L * 1000L) {
                cb.onLocation(best);
                return;
            }
        } catch (SecurityException e) {
            cb.onLocation(null);
            return;
        } catch (Exception ignored) {}

        String provider = null;
        try {
            if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) provider = LocationManager.GPS_PROVIDER;
            else if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) provider = LocationManager.NETWORK_PROVIDER;
            else if (locationManager.isProviderEnabled(LocationManager.PASSIVE_PROVIDER)) provider = LocationManager.PASSIVE_PROVIDER;
        } catch (Exception ignored) {}
        final Location fallback = best;
        if (provider == null) {
            cb.onLocation(fallback);
            return;
        }

        cancelLocationRequest();
        final boolean[] done = {false};
        final LocationListener listener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                if (done[0]) return;
                done[0] = true;
                cancelLocationRequest();
                cb.onLocation(location != null ? location : fallback);
            }

            @Override
            public void onStatusChanged(String p, int status, Bundle extras) {}

            @Override
            public void onProviderEnabled(String p) {}

            @Override
            public void onProviderDisabled(String p) {}
        };
        activeListener = listener;
        try {
            locationManager.requestSingleUpdate(provider, listener, Looper.getMainLooper());
        } catch (Exception e) {
            activeListener = null;
            cb.onLocation(fallback);
            return;
        }
        locationTimeout = new Runnable() {
            @Override
            public void run() {
                if (done[0]) return;
                done[0] = true;
                locationTimeout = null;
                cancelLocationRequest();
                cb.onLocation(fallback);
            }
        };
        handler.postDelayed(locationTimeout, 20000L);
    }

    /* ---------- Firebase REST (refresh token -> ID token -> Firestore write) ---------- */

    private static JSONObject fsValue(String type, Object value) throws Exception {
        JSONObject v = new JSONObject();
        v.put(type, value);
        return v;
    }

    private static String exchangeRefreshToken(Config cfg, SharedPreferences prefs) throws Exception {
        URL url = new URL("https://securetoken.googleapis.com/v1/token?key=" + URLEncoder.encode(cfg.apiKey, "UTF-8"));
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(20000);
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
        String body = "grant_type=refresh_token&refresh_token=" + URLEncoder.encode(cfg.refreshToken, "UTF-8");
        try (OutputStream os = conn.getOutputStream()) {
            os.write(body.getBytes(StandardCharsets.UTF_8));
        }
        int code = conn.getResponseCode();
        String text = readAll(code >= 200 && code < 300 ? conn.getInputStream() : conn.getErrorStream());
        conn.disconnect();
        if (code < 200 || code >= 300) {
            if (text != null && text.contains("INVALID_REFRESH_TOKEN")) {
                throw new IllegalStateException("Sign in again on this phone to keep sharing location");
            }
            throw new IllegalStateException("Sign-in token refresh failed (HTTP " + code + ")");
        }
        JSONObject j = new JSONObject(text);
        String idToken = j.optString("id_token", "");
        String newRefresh = j.optString("refresh_token", "");
        if (idToken.isEmpty()) throw new IllegalStateException("Sign-in token refresh failed");
        if (!newRefresh.isEmpty() && !newRefresh.equals(cfg.refreshToken)) {
            cfg.refreshToken = newRefresh;
            prefs.edit().putString(K_REFRESH_TOKEN, newRefresh).apply();
        }
        return idToken;
    }

    /* Kept as a separate entry point so plugin stop can reuse the exact same write. */
    private static void writeLocation(Context ctx, Config cfg, boolean sharing, double lat, double lon, double accuracy, long at) throws Exception {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String idToken = exchangeRefreshToken(cfg, prefs);
        JSONObject fields = new JSONObject();
        fields.put("uid", fsValue("stringValue", cfg.uid));
        if (sharing) {
            fields.put("name", fsValue("stringValue", cfg.name));
            fields.put("role", fsValue("stringValue", cfg.role));
            fields.put("lat", fsValue("doubleValue", lat));
            fields.put("lon", fsValue("doubleValue", lon));
            fields.put("accuracy", fsValue("doubleValue", accuracy));
            fields.put("updatedAt", fsValue("integerValue", String.valueOf(at)));
            fields.put("sharing", fsValue("booleanValue", true));
        } else {
            fields.put("sharing", fsValue("booleanValue", false));
            fields.put("updatedAt", fsValue("integerValue", String.valueOf(at)));
            fields.put("clearedAt", fsValue("integerValue", String.valueOf(at)));
        }
        String docName = "projects/" + cfg.projectId + "/databases/(default)/documents/families/" + cfg.familyId + "/locations/" + cfg.uid;
        JSONObject doc = new JSONObject();
        doc.put("name", docName);
        doc.put("fields", fields);
        JSONObject write = new JSONObject();
        write.put("update", doc);
        JSONObject request = new JSONObject();
        request.put("writes", new JSONArray().put(write));

        URL url = new URL("https://firestore.googleapis.com/v1/projects/" + Uri.encode(cfg.projectId) + "/databases/(default)/documents:commit");
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(20000);
        conn.setDoOutput(true);
        conn.setRequestProperty("Authorization", "Bearer " + idToken);
        conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        try (OutputStream os = conn.getOutputStream()) {
            os.write(request.toString().getBytes(StandardCharsets.UTF_8));
        }
        int code = conn.getResponseCode();
        String text = readAll(code >= 200 && code < 300 ? conn.getInputStream() : conn.getErrorStream());
        conn.disconnect();
        if (code < 200 || code >= 300) {
            throw new IllegalStateException("Could not save location (HTTP " + code + ")");
        }
    }

    private static void pushRemote(Context ctx, Config cfg, double lat, double lon, double accuracy, long at) throws Exception {
        writeLocation(ctx, cfg, true, lat, lon, accuracy, at);
    }

    static void clearRemote(Context ctx, Config cfg) throws Exception {
        writeLocation(ctx, cfg, false, 0d, 0d, 0d, System.currentTimeMillis());
    }

    private static String readAll(InputStream in) throws Exception {
        if (in == null) return "";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
        }
        return sb.toString();
    }

    private static String safeMessage(Exception e) {
        String m = e == null ? null : e.getMessage();
        return (m == null || m.isEmpty()) ? "location error" : m;
    }

    private static String friendlyError(Exception e) {
        String m = safeMessage(e);
        if (m.contains("INVALID_REFRESH_TOKEN") || m.contains("Sign in again")) {
            return "Sign in again on this phone to keep sharing location";
        }
        return m;
    }
}
