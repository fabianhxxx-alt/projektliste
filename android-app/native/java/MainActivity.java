package de.projektliste.app;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ListeWidgetPlugin.class);   // Brücke App <-> Startbildschirm-Widget
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);                         // Aktion aus dem Widget („+“, „Fragen“) weiterreichen
    }
}
