package ro.vagscanner.crystal;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * BLE "UART" - Vgate iCar Pro BLE (IOS-Vlink), ELM327 BLE, Konnwei, OBDLink, HM-10.
 * Cauta o caracteristica de scriere + una de notificare in acelasi serviciu (preferand serviciile cunoscute).
 */
@SuppressLint("MissingPermission")
@CapacitorPlugin(
    name = "BleUart",
    permissions = {
        @Permission(alias = LinkPlugin.ALIAS_BT, strings = { Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT }),
        @Permission(alias = LinkPlugin.ALIAS_LOCATION, strings = { Manifest.permission.ACCESS_FINE_LOCATION })
    }
)
public class BleUartPlugin extends LinkPlugin {

    private static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private static final List<UUID> KNOWN_SERVICES = Arrays.asList(
        UUID.fromString("000018f0-0000-1000-8000-00805f9b34fb"), // Vgate iCar Pro
        UUID.fromString("0000fff0-0000-1000-8000-00805f9b34fb"), // Vgate / Konnwei / Viecar
        UUID.fromString("0000ffe0-0000-1000-8000-00805f9b34fb"), // HM-10 / clone ELM327
        UUID.fromString("e7810a71-73ae-499d-8c15-faa9aef0c3f2"), // OBDLink / ELM327 BLE
        UUID.fromString("6e400001-b5a3-f393-e0a9-e50e24dcca9e")  // Nordic UART
    );
    private static final long CONNECT_TIMEOUT_MS = 15000;

    private final Handler main = new Handler(Looper.getMainLooper());
    private ScanCallback scanCallback;
    private final Set<String> seen = new HashSet<>();

    private BluetoothGatt gatt;
    private BluetoothGattCharacteristic tx;
    private BluetoothGattCharacteristic rx;
    private PluginCall connectCall;
    private int mtu = 23;
    private CharsetDecoder decoder;

    private final ArrayDeque<byte[]> writeQueue = new ArrayDeque<>();
    private boolean writing = false;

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
            case "startScan": startScan(call); break;
            case "connect": connect(call); break;
            default: call.resolve();
        }
    }

    // ---------- Scanare ----------

    @PluginMethod
    public void startScan(PluginCall call) {
        withBluetoothPermission(call, () -> {
            BluetoothAdapter a = readyAdapter(call);
            if (a == null) return;
            BluetoothLeScanner scanner = a.getBluetoothLeScanner();
            if (scanner == null) {
                call.reject("Scanarea BLE nu este disponibila.");
                return;
            }
            stopScanInternal();
            seen.clear();
            scanCallback = new ScanCallback() {
                @Override
                public void onScanResult(int callbackType, ScanResult result) {
                    BluetoothDevice d = result.getDevice();
                    if (!seen.add(d.getAddress())) return;
                    JSObject o = new JSObject();
                    String name = d.getName();
                    if (name == null && result.getScanRecord() != null) name = result.getScanRecord().getDeviceName();
                    o.put("name", name == null ? d.getAddress() : name);
                    o.put("address", d.getAddress());
                    o.put("rssi", result.getRssi());
                    notifyListeners("deviceFound", o);
                }
            };
            ScanSettings settings = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
            scanner.startScan(null, settings, scanCallback);
            main.postDelayed(this::stopScanInternal, call.getInt("timeoutMs", 10000));
            call.resolve();
        });
    }

    @PluginMethod
    public void stopScan(PluginCall call) {
        stopScanInternal();
        call.resolve();
    }

    private void stopScanInternal() {
        if (scanCallback == null) return;
        BluetoothAdapter a = adapter();
        try {
            if (a != null && a.isEnabled() && a.getBluetoothLeScanner() != null) a.getBluetoothLeScanner().stopScan(scanCallback);
        } catch (SecurityException ignored) {}
        scanCallback = null;
        notifyListeners("scanFinished", new JSObject());
    }

    // ---------- Conectare ----------

    @PluginMethod
    public void connect(PluginCall call) {
        String address = call.getString("address");
        if (address == null || !BluetoothAdapter.checkBluetoothAddress(address)) {
            call.reject("Adresa BLE invalida.");
            return;
        }
        withBluetoothPermission(call, () -> {
            BluetoothAdapter a = readyAdapter(call);
            if (a == null) return;
            stopScanInternal();
            closeGatt();
            connectCall = call;
            mtu = 23;
            decoder = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPLACE)
                .onUnmappableCharacter(CodingErrorAction.REPLACE);
            BluetoothDevice device = a.getRemoteDevice(address);
            gatt = device.connectGatt(getContext(), false, callback, BluetoothDevice.TRANSPORT_LE);
            main.postDelayed(connectTimeout, CONNECT_TIMEOUT_MS);
        });
    }

    private final Runnable connectTimeout = () -> failConnect("Timeout la conectarea BLE.");

    private void failConnect(String msg) {
        PluginCall c = connectCall;
        if (c == null) return;
        connectCall = null;
        main.removeCallbacks(connectTimeout);
        closeGatt();
        c.reject(msg);
    }

    private void finishConnect() {
        PluginCall c = connectCall;
        if (c == null) return;
        connectCall = null;
        main.removeCallbacks(connectTimeout);
        JSObject res = new JSObject();
        res.put("address", gatt.getDevice().getAddress());
        res.put("service", tx.getService().getUuid().toString());
        res.put("mtu", mtu);
        c.resolve(res);
    }

    private boolean pickLink(BluetoothGatt g) {
        BluetoothGattService chosen = null;
        for (UUID u : KNOWN_SERVICES) {
            BluetoothGattService s = g.getService(u);
            if (s != null && hasLink(s)) { chosen = s; break; }
        }
        if (chosen == null) {
            for (BluetoothGattService s : g.getServices()) {
                if (hasLink(s)) { chosen = s; break; }
            }
        }
        if (chosen == null) return false;
        tx = null;
        rx = null;
        for (BluetoothGattCharacteristic c : chosen.getCharacteristics()) {
            int p = c.getProperties();
            if (tx == null && (p & (BluetoothGattCharacteristic.PROPERTY_WRITE | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE)) != 0) tx = c;
            if (rx == null && (p & (BluetoothGattCharacteristic.PROPERTY_NOTIFY | BluetoothGattCharacteristic.PROPERTY_INDICATE)) != 0) rx = c;
        }
        return tx != null && rx != null;
    }

    private static boolean hasLink(BluetoothGattService s) {
        boolean w = false, n = false;
        for (BluetoothGattCharacteristic c : s.getCharacteristics()) {
            int p = c.getProperties();
            if ((p & (BluetoothGattCharacteristic.PROPERTY_WRITE | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE)) != 0) w = true;
            if ((p & (BluetoothGattCharacteristic.PROPERTY_NOTIFY | BluetoothGattCharacteristic.PROPERTY_INDICATE)) != 0) n = true;
        }
        return w && n;
    }

    private void enableNotifications(BluetoothGatt g) {
        g.setCharacteristicNotification(rx, true);
        BluetoothGattDescriptor d = rx.getDescriptor(CCCD);
        if (d == null) {
            finishConnect();
            return;
        }
        byte[] value = (rx.getProperties() & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0
            ? BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
            : BluetoothGattDescriptor.ENABLE_INDICATION_VALUE;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            g.writeDescriptor(d, value);
        } else {
            d.setValue(value);
            g.writeDescriptor(d);
        }
    }

    private final BluetoothGattCallback callback = new BluetoothGattCallback() {
        @Override
        public void onConnectionStateChange(BluetoothGatt g, int status, int newState) {
            if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                main.post(g::discoverServices);
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                if (connectCall != null) {
                    main.post(() -> failConnect("Conexiunea BLE a esuat (status " + status + ")."));
                } else if (g == gatt) {
                    main.post(() -> {
                        closeGatt();
                        emitDisconnected("Legatura BLE s-a intrerupt");
                    });
                }
            }
        }

        @Override
        public void onServicesDiscovered(BluetoothGatt g, int status) {
            if (status != BluetoothGatt.GATT_SUCCESS || !pickLink(g)) {
                main.post(() -> failConnect("Dongle-ul nu expune caracteristici BLE de scriere/notificare."));
                return;
            }
            // MTU mai mare = mai putine fragmente pentru raspunsurile ELM327 lungi
            if (!g.requestMtu(185)) main.post(() -> enableNotifications(g));
        }

        @Override
        public void onMtuChanged(BluetoothGatt g, int newMtu, int status) {
            if (status == BluetoothGatt.GATT_SUCCESS) mtu = newMtu;
            main.post(() -> enableNotifications(g));
        }

        @Override
        public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor d, int status) {
            main.post(() -> finishConnect());
        }

        @Override
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] value) {
            if (c == rx) emitBytes(value);
        }

        @Override
        @SuppressWarnings("deprecation")
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) {
            if (c == rx) emitBytes(c.getValue());
        }

        @Override
        public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
            main.post(() -> {
                writing = false;
                pumpWrites();
            });
        }
    };

    private synchronized void emitBytes(byte[] value) {
        if (value == null || value.length == 0 || decoder == null) return;
        CharBuffer out = CharBuffer.allocate(value.length + 4);
        decoder.decode(ByteBuffer.wrap(value), out, false);
        out.flip();
        if (out.hasRemaining()) emitData(out.toString());
    }

    // ---------- Scriere (fragmentata la MTU-3, serializata) ----------

    @PluginMethod
    public void write(PluginCall call) {
        if (gatt == null || tx == null) {
            call.reject("Nu exista conexiune BLE.");
            return;
        }
        byte[] data = call.getString("data", "").getBytes(StandardCharsets.UTF_8);
        int chunk = Math.max(20, mtu - 3);
        main.post(() -> {
            for (int i = 0; i < data.length; i += chunk) {
                writeQueue.add(Arrays.copyOfRange(data, i, Math.min(data.length, i + chunk)));
            }
            pumpWrites();
            call.resolve();
        });
    }

    private void pumpWrites() {
        if (writing || gatt == null || tx == null) return;
        byte[] next = writeQueue.poll();
        if (next == null) return;
        int type = (tx.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0
            ? BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
            : BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT;
        boolean started;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            started = gatt.writeCharacteristic(tx, next, type) == BluetoothGatt.GATT_SUCCESS;
        } else {
            tx.setWriteType(type);
            tx.setValue(next);
            started = gatt.writeCharacteristic(tx);
        }
        if (started) {
            writing = true;
        } else {
            // stiva BLE ocupata: reincearca acelasi fragment putin mai tarziu
            writeQueue.addFirst(next);
            main.postDelayed(this::pumpWrites, 20);
        }
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        closeGatt();
        call.resolve();
    }

    private void closeGatt() {
        BluetoothGatt g = gatt;
        gatt = null;
        tx = null;
        rx = null;
        writeQueue.clear();
        writing = false;
        if (g != null) {
            try {
                g.disconnect();
                g.close();
            } catch (SecurityException ignored) {}
        }
    }

    @Override
    protected void handleOnDestroy() {
        stopScanInternal();
        closeGatt();
    }
}
