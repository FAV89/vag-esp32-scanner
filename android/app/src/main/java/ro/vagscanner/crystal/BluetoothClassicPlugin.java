package ro.vagscanner.crystal;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

/**
 * Bluetooth Classic (SPP / RFCOMM) - dongle-uri ELM327 si Vgate iCar Pro varianta Bluetooth 3.0/4.0 Dual.
 * Fluxul text primit e emis ca evenimente "data"; driverul JS asteapta promptul '>'.
 */
@SuppressLint("MissingPermission")
@CapacitorPlugin(
    name = "BluetoothClassic",
    permissions = {
        @Permission(alias = LinkPlugin.ALIAS_BT, strings = { Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT }),
        @Permission(alias = LinkPlugin.ALIAS_LOCATION, strings = { Manifest.permission.ACCESS_FINE_LOCATION })
    }
)
public class BluetoothClassicPlugin extends LinkPlugin {

    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");

    private BluetoothSocket socket;
    private OutputStream out;
    private Thread reader;
    private BroadcastReceiver discoveryReceiver;

    private BluetoothAdapter adapter() {
        BluetoothManager bm = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        return bm == null ? null : bm.getAdapter();
    }

    private BluetoothAdapter readyAdapter(PluginCall call) {
        BluetoothAdapter a = adapter();
        if (a == null) {
            call.reject("Telefonul nu are Bluetooth.");
            return null;
        }
        if (!a.isEnabled()) {
            call.reject("Bluetooth este oprit. Porneste Bluetooth si incearca din nou.");
            return null;
        }
        return a;
    }

    @Override
    protected void onPermissionGranted(PluginCall call) {
        switch (call.getMethodName()) {
            case "listPaired": listPaired(call); break;
            case "startDiscovery": startDiscovery(call); break;
            case "connect": connect(call); break;
            default: call.resolve();
        }
    }

    private static JSObject describe(BluetoothDevice d) {
        JSObject o = new JSObject();
        String name = d.getName();
        o.put("name", name == null ? d.getAddress() : name);
        o.put("address", d.getAddress());
        return o;
    }

    @PluginMethod
    public void listPaired(PluginCall call) {
        withBluetoothPermission(call, () -> {
            BluetoothAdapter a = readyAdapter(call);
            if (a == null) return;
            JSArray list = new JSArray();
            for (BluetoothDevice d : a.getBondedDevices()) list.put(describe(d));
            JSObject res = new JSObject();
            res.put("devices", list);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void startDiscovery(PluginCall call) {
        withBluetoothPermission(call, () -> {
            BluetoothAdapter a = readyAdapter(call);
            if (a == null) return;
            stopDiscoveryInternal();
            discoveryReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    if (BluetoothDevice.ACTION_FOUND.equals(intent.getAction())) {
                        BluetoothDevice d = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
                        if (d != null && d.getType() != BluetoothDevice.DEVICE_TYPE_LE) notifyListeners("deviceFound", describe(d));
                    } else if (BluetoothAdapter.ACTION_DISCOVERY_FINISHED.equals(intent.getAction())) {
                        notifyListeners("discoveryFinished", new JSObject());
                    }
                }
            };
            IntentFilter f = new IntentFilter(BluetoothDevice.ACTION_FOUND);
            f.addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED);
            ContextCompat.registerReceiver(getContext(), discoveryReceiver, f, ContextCompat.RECEIVER_NOT_EXPORTED);
            a.startDiscovery();
            call.resolve();
        });
    }

    @PluginMethod
    public void stopDiscovery(PluginCall call) {
        stopDiscoveryInternal();
        call.resolve();
    }

    private void stopDiscoveryInternal() {
        BluetoothAdapter a = adapter();
        try {
            if (a != null && a.isDiscovering()) a.cancelDiscovery();
        } catch (SecurityException ignored) {}
        if (discoveryReceiver != null) {
            try { getContext().unregisterReceiver(discoveryReceiver); } catch (IllegalArgumentException ignored) {}
            discoveryReceiver = null;
        }
    }

    @PluginMethod
    public void connect(PluginCall call) {
        String address = call.getString("address");
        if (address == null || !BluetoothAdapter.checkBluetoothAddress(address)) {
            call.reject("Adresa Bluetooth invalida.");
            return;
        }
        withBluetoothPermission(call, () -> {
            BluetoothAdapter a = readyAdapter(call);
            if (a == null) return;
            stopDiscoveryInternal();
            closeSocket();
            BluetoothDevice device = a.getRemoteDevice(address);
            new Thread(() -> {
                try {
                    BluetoothSocket s = openSocket(device);
                    socket = s;
                    out = s.getOutputStream();
                    startReader(s);
                    call.resolve(describe(device));
                } catch (IOException e) {
                    closeSocket();
                    call.reject("Conectare Bluetooth esuata: " + e.getMessage());
                }
            }, "bt-classic-connect").start();
        });
    }

    /** SPP standard; clone-urile ELM327 accepta adesea doar socket nesecurizat sau canalul RFCOMM 1. */
    private BluetoothSocket openSocket(BluetoothDevice device) throws IOException {
        IOException last;
        try {
            BluetoothSocket s = device.createRfcommSocketToServiceRecord(SPP_UUID);
            s.connect();
            return s;
        } catch (IOException e) { last = e; }
        try {
            BluetoothSocket s = device.createInsecureRfcommSocketToServiceRecord(SPP_UUID);
            s.connect();
            return s;
        } catch (IOException e) { last = e; }
        try {
            Method m = device.getClass().getMethod("createRfcommSocket", int.class);
            BluetoothSocket s = (BluetoothSocket) m.invoke(device, 1);
            if (s != null) {
                s.connect();
                return s;
            }
        } catch (IOException e) {
            last = e;
        } catch (ReflectiveOperationException ignored) {}
        throw last;
    }

    private void startReader(BluetoothSocket s) throws IOException {
        InputStreamReader in = new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8);
        reader = new Thread(() -> {
            char[] buf = new char[1024];
            try {
                int n;
                while ((n = in.read(buf)) > 0) emitData(new String(buf, 0, n));
            } catch (IOException ignored) {}
            if (socket == s) {
                closeSocket();
                emitDisconnected("Legatura Bluetooth s-a intrerupt");
            }
        }, "bt-classic-reader");
        reader.start();
    }

    @PluginMethod
    public void write(PluginCall call) {
        String data = call.getString("data", "");
        OutputStream o = out;
        if (o == null) {
            call.reject("Nu exista conexiune Bluetooth.");
            return;
        }
        try {
            o.write(data.getBytes(StandardCharsets.UTF_8));
            o.flush();
            call.resolve();
        } catch (IOException e) {
            call.reject("Scriere Bluetooth esuata: " + e.getMessage());
        }
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        closeSocket();
        call.resolve();
    }

    private synchronized void closeSocket() {
        BluetoothSocket s = socket;
        socket = null;
        out = null;
        if (s != null) {
            try { s.close(); } catch (IOException ignored) {}
        }
    }

    @Override
    protected void handleOnDestroy() {
        stopDiscoveryInternal();
        closeSocket();
    }
}
