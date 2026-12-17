package de.projektliste.app;

import androidx.core.content.FileProvider;

/** Eigener FileProvider (eigener Klassenname, damit er nicht mit dem von Capacitor kollidiert): reicht die geladene APK an den Installer weiter. */
public class UpdateProvider extends FileProvider {
}
