package de.projektliste.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Startbildschirm-Widget: Zähler + wichtigste offene Punkte.
 * Aktualisierung: jede Minute, solange der Bildschirm an ist (Alarm ohne Aufwecken → kein Akku-Verbrauch im Standby),
 * sofort beim Antippen der Uhrzeit, und sofort bei jeder Änderung, solange die App offen ist.
 */
public class ListeWidget extends AppWidgetProvider {
    static final String PREFS = "projektliste_widget";
    static final String TICK = "de.projektliste.app.WIDGET_TICK";
    static final String JETZT = "de.projektliste.app.WIDGET_JETZT";
    static final long TAKT = 60_000L;
    static final int[] ZEILEN = {R.id.w_z1, R.id.w_z2, R.id.w_z3, R.id.w_z4, R.id.w_z5};

    static PendingIntent signal(Context ctx, String aktion, int code) {
        Intent i = new Intent(ctx, ListeWidget.class).setAction(aktion);
        return PendingIntent.getBroadcast(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Minuten-Takt einplanen. ELAPSED_REALTIME (ohne _WAKEUP): weckt das Handy nie, läuft nur, wenn es ohnehin wach ist. */
    static void taktPlanen(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.setRepeating(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + TAKT, TAKT, signal(ctx, TICK, 10));
    }

    @Override
    public void onEnabled(Context ctx) { taktPlanen(ctx); }

    @Override
    public void onDisabled(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.cancel(signal(ctx, TICK, 10));
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        String a = intent.getAction();
        // Nach Neustart oder App-Update: Takt neu einplanen, ohne dass die App geöffnet werden muss
        boolean neustart = Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a);
        if (neustart) {
            AppWidgetManager m = AppWidgetManager.getInstance(ctx);
            if (m.getAppWidgetIds(new ComponentName(ctx, ListeWidget.class)).length == 0) return;
            taktPlanen(ctx);
        }
        if (!TICK.equals(a) && !JETZT.equals(a) && !neustart) { super.onReceive(ctx, intent); return; }
        if (TICK.equals(a)) {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            if (pm != null && !pm.isInteractive()) return;   // Bildschirm aus: nichts tun
        } else {
            neuLadenAnzeigen(ctx);
        }
        final PendingResult pr = goAsync();
        new Thread(() -> {
            try { holen(ctx); } catch (Exception ignored) { /* offline: alter Stand bleibt */ }
            try { Updater.pruefen(ctx, !TICK.equals(a)); } catch (Exception ignored) { }
            finally { alleZeichnen(ctx); pr.finish(); }
        }).start();
    }

    static void neuLadenAnzeigen(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        int[] ids = m.getAppWidgetIds(new ComponentName(ctx, ListeWidget.class));
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.liste_widget);
        v.setTextViewText(R.id.w_zeit, "lädt …");
        for (int id : ids) m.partiallyUpdateAppWidget(id, v);
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
        taktPlanen(ctx);   // auch nach Neustart wieder einplanen
        zeichnen(ctx, m, ids);
        final PendingResult pr = goAsync();
        new Thread(() -> {
            try {
                holen(ctx);
                zeichnen(ctx, m, ids);
            } catch (Exception ignored) {
                // offline: alter Stand bleibt stehen
            } finally {
                pr.finish();
            }
        }).start();
    }

    static void alleZeichnen(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        int[] ids = m.getAppWidgetIds(new ComponentName(ctx, ListeWidget.class));
        if (ids != null && ids.length > 0) zeichnen(ctx, m, ids);
    }

    static void holen(Context ctx) throws Exception {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String server = p.getString("server", ""), schluessel = p.getString("schluessel", "");
        if (server.isEmpty() || schluessel.isEmpty()) return;
        HttpURLConnection c = (HttpURLConnection) new URL(server.replaceAll("/+$", "") + "/api/liste").openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestProperty("Authorization", "Bearer " + schluessel);
        c.setUseCaches(false);
        if (c.getResponseCode() != 200) return;
        StringBuilder sb = new StringBuilder();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"))) {
            String l;
            while ((l = r.readLine()) != null) sb.append(l);
        }
        JSONObject doc = new JSONObject(sb.toString()).getJSONObject("doc");
        p.edit().putString("daten", zusammenfassen(doc).toString()).apply();
    }

    static boolean lebt(JSONObject o) { return o != null && !o.optBoolean("deleted", false); }

    static int rang(String s) { return "frage".equals(s) ? 0 : "plan".equals(s) ? 1 : "in_arbeit".equals(s) ? 2 : 3; }

    static int prio(String p) { return "hoch".equals(p) ? 0 : "niedrig".equals(p) ? 2 : 1; }

    /** Gleiche Rechnung wie widgetDaten() in app.js. */
    static JSONObject zusammenfassen(JSONObject doc) throws Exception {
        int offen = 0, fragen = 0, plaene = 0, inbox = 0;
        List<JSONObject> punkte = new ArrayList<>();
        JSONArray projekte = doc.optJSONArray("projects");
        for (int i = 0; projekte != null && i < projekte.length(); i++) {
            JSONObject p = projekte.optJSONObject(i);
            if (!lebt(p) || p.optBoolean("archived", false)) continue;
            JSONArray secs = p.optJSONArray("sections");
            for (int j = 0; secs != null && j < secs.length(); j++) {
                JSONObject s = secs.optJSONObject(j);
                if (!lebt(s)) continue;
                JSONArray items = s.optJSONArray("items");
                for (int k = 0; items != null && k < items.length(); k++) {
                    JSONObject it = items.optJSONObject(k);
                    if (!lebt(it) || "erledigt".equals(it.optString("status"))) continue;
                    offen++;
                    if ("frage".equals(it.optString("status"))) fragen++;
                    if ("plan".equals(it.optString("status"))) plaene++;
                    punkte.add(punkt(it, p.optString("name")));
                }
            }
        }
        JSONArray in = doc.optJSONArray("inbox");
        for (int i = 0; in != null && i < in.length(); i++) {
            JSONObject it = in.optJSONObject(i);
            if (!lebt(it) || "erledigt".equals(it.optString("status"))) continue;
            inbox++;
            punkte.add(punkt(it, "Ideen"));
        }
        punkte.sort((a, b) -> {
            int r = rang(a.optString("s")) - rang(b.optString("s"));
            return r != 0 ? r : prio(a.optString("p")) - prio(b.optString("p"));
        });
        JSONArray top = new JSONArray();
        for (int i = 0; i < Math.min(6, punkte.size()); i++) top.put(punkte.get(i));
        JSONObject z = new JSONObject();
        z.put("offen", offen).put("fragen", fragen).put("plaene", plaene).put("inbox", inbox)
                .put("punkte", top).put("zeit", System.currentTimeMillis());
        return z;
    }

    static JSONObject punkt(JSONObject it, String proj) throws Exception {
        return new JSONObject().put("t", it.optString("title")).put("s", it.optString("status"))
                .put("p", it.optString("priority")).put("proj", proj);
    }

    static PendingIntent oeffnen(Context ctx, String aktion, int code) {
        Intent i = new Intent(ctx, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (aktion != null) i.putExtra("aktion", aktion);
        return PendingIntent.getActivity(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void zeichnen(Context ctx, AppWidgetManager m, int[] ids) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.liste_widget);
        v.setOnClickPendingIntent(R.id.w_root, oeffnen(ctx, null, 1));
        v.setOnClickPendingIntent(R.id.w_neu, oeffnen(ctx, "neu", 2));
        v.setOnClickPendingIntent(R.id.w_k_fragen, oeffnen(ctx, "fragen", 3));
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String apkNeu = prefs.getString("apk_neu", "");
        if (!apkNeu.isEmpty() && Updater.vergleiche(apkNeu, Updater.installiert(ctx)) <= 0) apkNeu = "";
        // Neue Handy-App da? Dann führt die Uhrzeit-Ecke direkt zur Installation
        v.setOnClickPendingIntent(R.id.w_zeit, apkNeu.isEmpty() ? signal(ctx, JETZT, 11) : oeffnen(ctx, "update", 4));
        String roh = prefs.getString("daten", "");
        try {
            JSONObject d = new JSONObject(roh.isEmpty() ? "{}" : roh);
            v.setTextViewText(R.id.w_offen, String.valueOf(d.optInt("offen")));
            v.setTextViewText(R.id.w_fragen, String.valueOf(d.optInt("fragen")));
            v.setTextColor(R.id.w_fragen, d.optInt("fragen") > 0 ? Color.parseColor("#F59E0B") : Color.WHITE);
            v.setTextViewText(R.id.w_plaene, String.valueOf(d.optInt("plaene")));
            v.setTextColor(R.id.w_plaene, d.optInt("plaene") > 0 ? Color.parseColor("#A78BFA") : Color.WHITE);
            v.setTextViewText(R.id.w_inbox, String.valueOf(d.optInt("inbox")));
            long zeit = d.optLong("zeit", 0);
            v.setTextViewText(R.id.w_zeit, !apkNeu.isEmpty() ? "Update ⬇"
                    : (zeit > 0 ? new SimpleDateFormat("HH:mm", Locale.GERMANY).format(new Date(zeit)) : "") + "  ↻");
            v.setTextColor(R.id.w_zeit, apkNeu.isEmpty() ? Color.parseColor("#8A93A3") : Color.parseColor("#F59E0B"));
            JSONArray pk = d.optJSONArray("punkte");
            int n = pk == null ? 0 : pk.length();
            for (int i = 0; i < ZEILEN.length; i++) {
                if (i < n) {
                    JSONObject p = pk.getJSONObject(i);
                    String s = p.optString("s");
                    String vor = "frage".equals(s) ? "Frage: " : "plan".equals(s) ? "Plan: " : "in_arbeit".equals(s) ? "läuft: " : "hoch".equals(p.optString("p")) ? "! " : "• ";
                    v.setTextViewText(ZEILEN[i], vor + p.optString("t") + "  ·  " + p.optString("proj"));
                    v.setTextColor(ZEILEN[i], "frage".equals(s) ? Color.parseColor("#F59E0B")
                            : "plan".equals(s) ? Color.parseColor("#A78BFA") : Color.parseColor("#E8EBF1"));
                    v.setViewVisibility(ZEILEN[i], View.VISIBLE);
                } else {
                    v.setViewVisibility(ZEILEN[i], View.GONE);
                }
            }
            v.setTextViewText(R.id.w_leer, roh.isEmpty() ? "App einmal öffnen, um das Widget zu verbinden" : "Alles erledigt ✓");
            v.setViewVisibility(R.id.w_leer, n == 0 ? View.VISIBLE : View.GONE);
        } catch (Exception e) {
            v.setTextViewText(R.id.w_leer, "Widget-Daten fehlerhaft – App öffnen");
            v.setViewVisibility(R.id.w_leer, View.VISIBLE);
        }
        for (int id : ids) m.updateAppWidget(id, v);
    }
}
