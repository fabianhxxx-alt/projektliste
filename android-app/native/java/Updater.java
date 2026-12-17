package de.projektliste.app;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONObject;

/**
 * Updates der Android-App selbst (die Inhalte kommen ohnehin immer frisch von GitHub Pages).
 * version.json nennt in "apk" die neueste Handy-App; ist sie neuer als die installierte,
 * wird die APK geladen und der Android-Installer geöffnet – dort nur noch „Installieren“ tippen.
 */
public class Updater {
    static final String VERSION_URL = "https://fabianhxxx-alt.github.io/projektliste/version.json";
    static final String APK_URL = "https://github.com/fabianhxxx-alt/projektliste/releases/download/v%1$s/Projektliste-%1$s.apk";

    static String installiert(Context ctx) {
        try { return ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).versionName; }
        catch (Exception e) { return "0"; }
    }

    /** a > b ? positiv : … (Versionsnummern wie 1.7.0) */
    static int vergleiche(String a, String b) {
        String[] x = (a == null ? "0" : a).split("\\."), y = (b == null ? "0" : b).split("\\.");
        for (int i = 0; i < Math.max(x.length, y.length); i++) {
            int p = i < x.length ? zahl(x[i]) : 0, q = i < y.length ? zahl(y[i]) : 0;
            if (p != q) return p - q;
        }
        return 0;
    }

    static int zahl(String s) {
        try { return Integer.parseInt(s.replaceAll("[^0-9]", "")); } catch (Exception e) { return 0; }
    }

    /** Fragt höchstens alle 3 Stunden nach; merkt sich eine neuere Handy-App in den Widget-Einstellungen. */
    static void pruefen(Context ctx, boolean sofort) {
        SharedPreferences p = ctx.getSharedPreferences(ListeWidget.PREFS, Context.MODE_PRIVATE);
        long zuletzt = p.getLong("update_geprueft", 0);
        if (!sofort && System.currentTimeMillis() - zuletzt < 3 * 3600_000L) return;
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(VERSION_URL + "?t=" + System.currentTimeMillis()).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setUseCaches(false);
            if (c.getResponseCode() != 200) return;
            StringBuilder sb = new StringBuilder();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"))) {
                String l;
                while ((l = r.readLine()) != null) sb.append(l);
            }
            String apk = new JSONObject(sb.toString()).optString("apk", "");
            boolean neuer = !apk.isEmpty() && vergleiche(apk, installiert(ctx)) > 0;
            p.edit().putLong("update_geprueft", System.currentTimeMillis()).putString("apk_neu", neuer ? apk : "").apply();
        } catch (Exception ignored) {
            // offline – beim nächsten Mal
        }
    }

    /** Lädt die APK (blockierend – nicht im UI-Thread aufrufen) und öffnet den Installer. */
    static void installieren(Context ctx, String version) throws Exception {
        File ordner = new File(ctx.getCacheDir(), "updates");
        if (!ordner.exists() && !ordner.mkdirs()) throw new Exception("kein Speicherplatz");
        File[] alte = ordner.listFiles();
        if (alte != null) for (File f : alte) f.delete();
        File ziel = new File(ordner, "Projektliste-" + version + ".apk");
        HttpURLConnection c = (HttpURLConnection) new URL(String.format(APK_URL, version)).openConnection();
        c.setInstanceFollowRedirects(true);   // GitHub leitet auf seinen Datei-Server um (https → https)
        c.setConnectTimeout(20000);
        c.setReadTimeout(60000);
        if (c.getResponseCode() != 200) throw new Exception("Download fehlgeschlagen (" + c.getResponseCode() + ")");
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(ziel)) {
            byte[] puffer = new byte[64 * 1024];
            int n;
            while ((n = in.read(puffer)) > 0) out.write(puffer, 0, n);
        }
        Uri uri = UpdateProvider.getUriForFile(ctx, ctx.getPackageName() + ".updates", ziel);
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(uri, "application/vnd.android.package-archive");
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(i);
    }
}
