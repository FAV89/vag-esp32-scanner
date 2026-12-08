package ro.vagscanner.crystal;

import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Baza comuna pentru legaturile seriale (Bluetooth Classic, BLE, Wi-Fi TCP):
 * permisiuni Bluetooth dependente de versiunea Android si evenimentele "data" / "disconnected"
 * pe care le consuma driverele JS (ELM327 si ESP32).
 *
 * Aliasurile de permisiuni sunt declarate in @CapacitorPlugin pe fiecare subclasa:
 *  - "bluetooth": BLUETOOTH_SCAN + BLUETOOTH_CONNECT (Android 12+)
 *  - "location":  ACCESS_FINE_LOCATION (scanare Bluetooth pe Android 11 si mai vechi)
 */
public abstract class LinkPlugin extends Plugin {

    static final String ALIAS_BT = "bluetooth";
    static final String ALIAS_LOCATION = "location";

    protected String requiredAlias() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? ALIAS_BT : ALIAS_LOCATION;
    }

    /** Ruleaza actiunea doar dupa ce permisiunile Bluetooth sunt acordate. */
    protected void withBluetoothPermission(PluginCall call, Runnable action) {
        if (getPermissionState(requiredAlias()) == PermissionState.GRANTED) {
            action.run();
            return;
        }
        requestPermissionForAlias(requiredAlias(), call, "onBluetoothPermission");
    }

    @PermissionCallback
    private void onBluetoothPermission(PluginCall call) {
        if (getPermissionState(requiredAlias()) != PermissionState.GRANTED) {
            call.reject("Permisiunea Bluetooth a fost refuzata. Activeaz-o din Setari > Aplicatii > VAG Scanner.");
            return;
        }
        onPermissionGranted(call);
    }

    /** Reia metoda care a cerut permisiunea. */
    protected abstract void onPermissionGranted(PluginCall call);

    protected void emitData(String text) {
        JSObject ev = new JSObject();
        ev.put("value", text);
        notifyListeners("data", ev);
    }

    protected void emitDisconnected(String reason) {
        JSObject ev = new JSObject();
        ev.put("reason", reason == null ? "" : reason);
        notifyListeners("disconnected", ev);
    }
}
