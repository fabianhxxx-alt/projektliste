package de.projektliste.app;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Wird von der Web-App aufgerufen: speichert die Zusammenfassung fürs Widget und meldet Widget-Aktionen. */
@CapacitorPlugin(name = "ListeWidget")
public class ListeWidgetPlugin extends Plugin {

    @PluginMethod
    public void speichern(PluginCall call) {
        SharedPreferences.Editor e = getContext().getSharedPreferences(ListeWidget.PREFS, Context.MODE_PRIVATE).edit();
        String daten = call.getString("daten");
        if (daten != null) e.putString("daten", daten);
        String server = call.getString("server");
        String schluessel = call.getString("schluessel");
        if (server != null && schluessel != null) {
            e.putString("server", server);
            e.putString("schluessel", schluessel);
        }
        e.apply();
        ListeWidget.alleZeichnen(getContext());
        call.resolve();
    }

    /** Neueste Handy-App laden und den Android-Installer öffnen. */
    @PluginMethod
    public void apkInstallieren(PluginCall call) {
        String version = call.getString("version");
        if (version == null || version.isEmpty()) { call.reject("keine Version"); return; }
        new Thread(() -> {
            try {
                Updater.installieren(getContext(), version);
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Fehler" : e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void aktion(PluginCall call) {
        String a = "";
        if (getActivity() != null && getActivity().getIntent() != null) {
            Intent i = getActivity().getIntent();
            String x = i.getStringExtra("aktion");
            if (x != null) a = x;
            i.removeExtra("aktion");
        }
        JSObject r = new JSObject();
        r.put("aktion", a);
        call.resolve(r);
    }
}
