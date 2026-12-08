package ro.vagscanner.crystal;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.wifi.WifiNetworkSpecifier;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;

/**
 * Wi-Fi:
 *  - joinNetwork / bindWifi: leaga aplicatia (WebView inclus) de reteaua Wi-Fi fara internet a ESP32 ("VAG-Scanner")
 *    sau a dongle-ului ELM327 Wi-Fi, altfel Android trimite traficul pe datele mobile.
 *  - openSocket / write / closeSocket: TCP brut pentru ELM327 / Vgate iCar Pro Wi-Fi (implicit 192.168.0.10:35000).
 */
@CapacitorPlugin(name = "WifiLink")
public class WifiLinkPlugin extends LinkPlugin {

    private Network boundNetwork;
    private ConnectivityManager.NetworkCallback joinCallback;
    private Socket socket;
    private OutputStream out;

    private ConnectivityManager cm() {
        return (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
    }

    @Override
    protected void onPermissionGranted(PluginCall call) {
        call.resolve();
    }

    private Network currentWifi() {
        ConnectivityManager cm = cm();
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities caps = cm.getNetworkCapabilities(n);
            if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return n;
        }
        return null;
    }

    private void bind(Network n) {
        boundNetwork = n;
        cm().bindProcessToNetwork(n);
    }

    @PluginMethod
    public void bindWifi(PluginCall call) {
        Network n = currentWifi();
        JSObject res = new JSObject();
        if (n != null) bind(n);
        res.put("bound", n != null);
        call.resolve(res);
    }

    @PluginMethod
    public void joinNetwork(PluginCall call) {
        String ssid = call.getString("ssid");
        String password = call.getString("password", "");
        if (ssid == null || ssid.isEmpty()) {
            call.reject("Lipseste numele retelei Wi-Fi.");
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            // Android 9 si mai vechi: utilizatorul se conecteaza din Setari, noi doar legam traficul.
            Network n = currentWifi();
            if (n == null) {
                call.reject("Conecteaza telefonul la reteaua " + ssid + " din Setari > Wi-Fi, apoi incearca din nou.");
                return;
            }
            bind(n);
            JSObject res = new JSObject();
            res.put("bound", true);
            call.resolve(res);
            return;
        }
        releaseInternal();
        WifiNetworkSpecifier.Builder spec = new WifiNetworkSpecifier.Builder().setSsid(ssid);
        if (password != null && !password.isEmpty()) spec.setWpa2Passphrase(password);
        NetworkRequest request = new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .setNetworkSpecifier(spec.build())
            .build();
        final boolean[] answered = { false };
        joinCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network network) {
                bind(network);
                if (!answered[0]) {
                    answered[0] = true;
                    JSObject res = new JSObject();
                    res.put("bound", true);
                    call.resolve(res);
                }
            }

            @Override
            public void onUnavailable() {
                if (!answered[0]) {
                    answered[0] = true;
                    call.reject("Reteaua " + ssid + " nu a fost gasita sau conectarea a fost refuzata.");
                }
            }

            @Override
            public void onLost(Network network) {
                if (network.equals(boundNetwork)) {
                    cm().bindProcessToNetwork(null);
                    boundNetwork = null;
                    notifyListeners("networkLost", new JSObject());
                }
            }
        };
        cm().requestNetwork(request, joinCallback, 60000);
    }

    @PluginMethod
    public void release(PluginCall call) {
        releaseInternal();
        call.resolve();
    }

    private void releaseInternal() {
        if (joinCallback != null) {
            try { cm().unregisterNetworkCallback(joinCallback); } catch (IllegalArgumentException ignored) {}
            joinCallback = null;
        }
        cm().bindProcessToNetwork(null);
        boundNetwork = null;
    }

    // ---------- TCP (ELM327 Wi-Fi) ----------

    @PluginMethod
    public void openSocket(PluginCall call) {
        String host = call.getString("host", "192.168.0.10");
        int port = call.getInt("port", 35000);
        int timeout = call.getInt("timeoutMs", 5000);
        closeSocketInternal();
        new Thread(() -> {
            try {
                Network n = boundNetwork != null ? boundNetwork : currentWifi();
                Socket s = n != null ? n.getSocketFactory().createSocket() : new Socket();
                s.connect(new InetSocketAddress(host, port), timeout);
                s.setTcpNoDelay(true);
                socket = s;
                out = s.getOutputStream();
                startReader(s);
                JSObject res = new JSObject();
                res.put("host", host);
                res.put("port", port);
                call.resolve(res);
            } catch (IOException e) {
                closeSocketInternal();
                call.reject("Conectare Wi-Fi " + host + ":" + port + " esuata: " + e.getMessage());
            }
        }, "wifi-tcp-connect").start();
    }

    private void startReader(Socket s) throws IOException {
        InputStreamReader in = new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8);
        new Thread(() -> {
            char[] buf = new char[1024];
            try {
                int n;
                while ((n = in.read(buf)) > 0) emitData(new String(buf, 0, n));
            } catch (IOException ignored) {}
            if (socket == s) {
                closeSocketInternal();
                emitDisconnected("Legatura Wi-Fi s-a intrerupt");
            }
        }, "wifi-tcp-reader").start();
    }

    @PluginMethod
    public void write(PluginCall call) {
        OutputStream o = out;
        if (o == null) {
            call.reject("Nu exista conexiune Wi-Fi TCP.");
            return;
        }
        String data = call.getString("data", "");
        // metodele plugin-ului ruleaza pe firul de fundal al bridge-ului, una dupa alta: ordinea comenzilor se pastreaza
        try {
            o.write(data.getBytes(StandardCharsets.UTF_8));
            o.flush();
            call.resolve();
        } catch (IOException e) {
            call.reject("Scriere Wi-Fi esuata: " + e.getMessage());
        }
    }

    @PluginMethod
    public void closeSocket(PluginCall call) {
        closeSocketInternal();
        call.resolve();
    }

    private synchronized void closeSocketInternal() {
        Socket s = socket;
        socket = null;
        out = null;
        if (s != null) {
            try { s.close(); } catch (IOException ignored) {}
        }
    }

    @Override
    protected void handleOnDestroy() {
        closeSocketInternal();
        releaseInternal();
    }
}
