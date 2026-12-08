package ro.vagscanner.crystal;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Plugin-urile locale (legaturi catre ESP32 si ELM327) se inregistreaza inainte de pornirea bridge-ului
        registerPlugin(BluetoothClassicPlugin.class);
        registerPlugin(BleUartPlugin.class);
        registerPlugin(WifiLinkPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
