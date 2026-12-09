        let ws;
        let chartDataTurbo = new Array(30).fill(1000);
        let chartDataDpf = new Array(30).fill(18);
        let isLayoutEditable = false;
        let voiceEnabled = false;

        // --- NATIVE BRIDGE (Capacitor) ---
        const isAndroid = !!(window.Capacitor && window.Capacitor.isNativePlatform());
        const { BluetoothClassic, BleUart, WifiLink, TextToSpeech } = isAndroid ? window.Capacitor.Plugins : {};

        // Helper: asigura conexiunea Wi-Fi (fara date mobile) pe Android pentru ESP32
        async function ensureWifiBinding() {
            if (isAndroid && WifiLink) {
                try {
                    const res = await WifiLink.bindWifi();
                    console.log("Wi-Fi binding status:", res.bound);
                } catch (e) { console.error("Wi-Fi bind error:", e); }
            }
        }

        // VAG Car Profiles & Themes Configuration
        const vagProfiles = {
            ss2: { name: "SKODA SUPERB 2 • 2.0 TDI BMP", primary: "#39ff14", secondary: "#d4ff00", border: "rgba(57, 255, 20, 0.28)", amb1: "rgba(57, 255, 20, 0.16)", amb2: "rgba(212, 255, 0, 0.09)", glow: "rgba(57, 255, 20, 0.4)", mode: "TP20" },
            octavia: { name: "SKODA OCTAVIA vRS • 2.0 TDI", primary: "#00e676", secondary: "#b9f6ca", border: "rgba(0, 230, 118, 0.28)", amb1: "rgba(0, 230, 118, 0.16)", amb2: "rgba(255, 255, 255, 0.06)", glow: "rgba(0, 230, 118, 0.4)", mode: "TP20" },
            vw: { name: "VW GOLF GTI • 2.0 TFSI", primary: "#ff1744", secondary: "#ff8a80", border: "rgba(255, 23, 68, 0.32)", amb1: "rgba(255, 23, 68, 0.18)", amb2: "rgba(255, 82, 82, 0.08)", glow: "rgba(255, 23, 68, 0.45)", mode: "TP20" },
            passat: { name: "VW PASSAT B6 • 2.0 TDI", primary: "#2979ff", secondary: "#00e5ff", border: "rgba(41, 121, 255, 0.30)", amb1: "rgba(41, 121, 255, 0.18)", amb2: "rgba(0, 229, 255, 0.09)", glow: "rgba(41, 121, 255, 0.42)", mode: "TP20" },
            audi: { name: "AUDI SPORT • 3.0 TDI QUATTRO", primary: "#ff003c", secondary: "#ff6d00", border: "rgba(255, 0, 60, 0.32)", amb1: "rgba(255, 0, 60, 0.18)", amb2: "rgba(255, 109, 0, 0.08)", glow: "rgba(255, 0, 60, 0.45)", mode: "TP20" },
            bmw: { name: "BMW M-SPORT • OBD2 / UDS", primary: "#00a8ff", secondary: "#ff1744", border: "rgba(0, 168, 255, 0.30)", amb1: "rgba(0, 168, 255, 0.17)", amb2: "rgba(255, 23, 68, 0.11)", glow: "rgba(0, 168, 255, 0.42)", mode: "UDS" },
            dudu: { name: "UNIVERSAL OBD2 • LIQUID GLASS", primary: "#00f0ff", secondary: "#00e676", border: "rgba(0, 240, 255, 0.28)", amb1: "rgba(0, 240, 255, 0.16)", amb2: "rgba(0, 230, 118, 0.09)", glow: "rgba(0, 240, 255, 0.4)", mode: "OBD2" }
        };

        // ... (VAG DTCs & Explanations) ...

        function applyProfile(profileKey) {
            let p = vagProfiles[profileKey] || vagProfiles.ss2;
            let root = document.documentElement;
            root.style.setProperty('--accent-primary', p.primary);
            root.style.setProperty('--accent-secondary', p.secondary);
            root.style.setProperty('--glass-border', p.border || 'rgba(0, 240, 255, 0.25)');
            root.style.setProperty('--ambient-1', p.amb1 || 'rgba(0, 240, 255, 0.15)');
            root.style.setProperty('--ambient-2', p.amb2 || 'rgba(0, 230, 118, 0.08)');
            root.style.setProperty('--glow-color', p.glow);
            document.getElementById('header-profile-label').innerText = p.name;
            document.getElementById('profile-select').value = profileKey;
            localStorage.setItem('vag_selected_profile', profileKey);
            if (ws && ws.readyState === WebSocket.OPEN) setMode(p.mode);
        }

        function initProfile() {
            let saved = localStorage.getItem('vag_selected_profile') || 'ss2';
            applyProfile(saved);
        }

        // Voice TTS Toggle & Wrapper
        function toggleVoice() {
            voiceEnabled = !voiceEnabled;
            let btn = document.getElementById('btn-voice');
            if (voiceEnabled) {
                btn.innerText = "Voce: ON";
                btn.classList.add('active');
                speakText("Sistemul vocal activat.");
            } else {
                btn.innerText = "Voce: OFF";
                btn.classList.remove('active');
                if ('speechSynthesis' in window) window.speechSynthesis.cancel();
            }
        }

        function speakText(text) {
            if (!voiceEnabled) return;
            if (isAndroid && TextToSpeech) {
                TextToSpeech.speak({ text, lang: 'ro-RO' }).catch(() => {});
                return;
            }
            if (!('speechSynthesis' in window)) return;
            window.speechSynthesis.cancel();
            let utterance = new SpeechSynthesisUtterance(text);
            utterance.lang = 'ro-RO';
            utterance.rate = 1.0;
            window.speechSynthesis.speak(utterance);
        }

        // OBD2 BLE/Classic (Native Bridge)
        const VGATE = { device: null, rx: null, tx: null, connected: false, connecting: false, busy: false, session: 0, buffer: '', pending: null, chain: Promise.resolve(), nativeType: null };
        const VGATE_INIT = ['ATZ', 'ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATSP0', 'ATST32'];
        const VGATE_MODULES = [
            { name: 'Motor', tx: '7E0', rx: '7E8' },
            { name: 'Airbag', tx: '715', rx: '77F' },
            { name: 'ABS', tx: '713', rx: '77D' },
            { name: 'Cluster', tx: '714', rx: '77E' }
        ];

        // Returneaza octetii de date dupa "41 <pid>", sau null (NO DATA)
        function obdBytes(resp, pid) {
            let hex = resp.replace(/\s/g, '').toUpperCase();
            let key = '41' + pid;
            let i = hex.indexOf(key);
            if (i < 0) return null;
            return (hex.slice(i + key.length).match(/../g) || []).map(h => parseInt(h, 16));
        }
        const obdPid = (pid, conv) => ({ cmd: pid, fn: r => { let b = obdBytes(r, pid.slice(2)); return b && b.length ? conv(b) : null; } });

        const VGATE_POLL = [
            { key: 'battery', cmd: 'ATRV', fn: r => { let m = r.match(/(\d+(?:\.\d+)?)\s*V/); return m ? parseFloat(m[1]) : null; } },
            { key: 'rpm', ...obdPid('010C', b => b.length >= 2 ? Math.round(((b[0] << 8) + b[1]) / 4) : null) },
            { key: 'coolantTemp', ...obdPid('0105', b => b[0] - 40) },
            { key: 'oilTemp', ...obdPid('015C', b => b[0] - 40) },
            { key: 'map', ...obdPid('010B', b => b[0]) },
            { key: 'maf', ...obdPid('0110', b => b.length >= 2 ? (((b[0] << 8) + b[1]) / 100).toFixed(2) : null) },
            { key: 'load', ...obdPid('0104', b => (b[0] * 100 / 255).toFixed(1)) },
            { key: 'speed', ...obdPid('010D', b => b[0]) },
            { key: 'intakeTemp', ...obdPid('010F', b => b[0] - 40) }
        ];

        function vgateSetStatus(text) {
            document.getElementById('btn-src-vgate').innerText = 'OBD2 NATIVE' + (text === 'OFF' ? '' : ' · ' + text);
        }

        // Sursa activa: 'esp32' (WebSocket) sau 'vgate' (Native BT).
        function setSourceButtons(src) {
            document.getElementById('btn-src-esp32').classList.toggle('active', src === 'esp32');
            document.getElementById('btn-src-vgate').classList.toggle('active', src === 'vgate');
        }

        async function selectSource(src) {
            if (src === 'esp32') {
                setSourceButtons('esp32');
                if (VGATE.connected) {
                    if (isAndroid) await (VGATE.nativeType === 'BLE' ? BleUart : BluetoothClassic).disconnect();
                    else if (VGATE.device && VGATE.device.gatt.connected) VGATE.device.gatt.disconnect();
                    else vgateOnDisconnect();
                }
                ensureWifiBinding();
                return;
            }
            if (VGATE.connected || VGATE.connecting) return;
            VGATE.connecting = true;
            vgateSetStatus('Conectare...');
            try {
                await vgateConnect();
                setSourceButtons('vgate');
                speakText('OBD2 conectat.');
            } catch (e) {
                vgateOnDisconnect();
                if (e.name !== 'NotFoundError') alert('OBD2: ' + e.message);
            } finally {
                VGATE.connecting = false;
            }
        }

        function vgateOnData(data) {
            // Capacitor plugin emite obiect { value: string }
            VGATE.buffer += (typeof data === 'string') ? data : (data.value || '');
            if (VGATE.pending && VGATE.buffer.includes('>')) VGATE.pending.done();
        }

        async function vgateWrite(text) {
            if (isAndroid) {
                const plugin = VGATE.nativeType === 'BLE' ? BleUart : BluetoothClassic;
                await plugin.write({ data: text });
            } else {
                let bytes = new TextEncoder().encode(text);
                for (let i = 0; i < bytes.length; i += 20) {
                    let chunk = bytes.slice(i, i + 20);
                    if (VGATE.tx.properties.writeWithoutResponse) await VGATE.tx.writeValueWithoutResponse(chunk);
                    else await VGATE.tx.writeValueWithResponse(chunk);
                }
            }
        }

        // Comenzi serializate: un singur request in zbor. Raspuns = '>' sau timeout.
        function vgateSend(cmd, timeoutMs = 1500) {
            const run = () => new Promise((resolve, reject) => {
                VGATE.buffer = '';
                let timer = null;
                const done = () => {
                    clearTimeout(timer);
                    VGATE.pending = null;
                    resolve(VGATE.buffer.replace(/>/g, '').trim());
                };
                VGATE.pending = { done };
                timer = setTimeout(done, timeoutMs);
                vgateWrite(cmd + '\r').catch(err => {
                    clearTimeout(timer);
                    VGATE.pending = null;
                    reject(err);
                });
            });
            VGATE.chain = VGATE.chain.then(run, run);
            return VGATE.chain;
        }

        async function vgateConnect() {
            if (isAndroid) {
                return new Promise(async (resolve, reject) => {
                    let modal = document.getElementById('obd-picker-modal');
                    if (modal) modal.remove();

                    modal = document.createElement('div');
                    modal.id = 'obd-picker-modal';
                    modal.style.cssText = 'position:fixed;inset:0;background:rgba(5,10,18,0.88);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;backdrop-filter:blur(6px);';
                    modal.innerHTML = `
                        <div style="background:#0f1926;border:1px solid var(--accent-primary,#00f0ff);border-radius:14px;width:100%;max-width:420px;padding:18px;color:#fff;box-shadow:0 10px 30px rgba(0,0,0,0.6);">
                            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                                <h3 style="margin:0;color:var(--accent-primary,#00f0ff);font-size:1.05rem;">Selectează Adaptor OBD2</h3>
                                <button id="obd-picker-close" style="background:none;border:none;color:#8a99ad;font-size:1.3rem;cursor:pointer;">✕</button>
                            </div>
                            <div id="obd-picker-status" style="font-size:0.8rem;color:#8a99ad;margin-bottom:12px;">Se scanează Bluetooth Classic, BLE și Wi-Fi...</div>
                            <div id="obd-picker-list" style="display:flex;flex-direction:column;gap:8px;max-height:300px;overflow-y:auto;"></div>
                        </div>
                    `;
                    document.body.appendChild(modal);

                    const listEl = document.getElementById('obd-picker-list');
                    const statusEl = document.getElementById('obd-picker-status');
                    const seen = new Set();
                    let bleListener = null;

                    const cleanup = async () => {
                        if (bleListener) { try { bleListener.remove(); } catch(e) {} }
                        try { await BleUart.stopScan(); } catch(e) {}
                        if (modal) modal.remove();
                    };

                    document.getElementById('obd-picker-close').onclick = async () => {
                        await cleanup();
                        reject(new Error("Conectare anulată."));
                    };

                    const addDeviceRow = (name, address, type, badgeColor) => {
                        const key = type + ':' + address;
                        if (seen.has(key)) return;
                        seen.add(key);

                        const btn = document.createElement('button');
                        btn.style.cssText = 'display:flex;justify-content:space-between;align-items:center;width:100%;padding:12px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.12);border-radius:10px;color:#fff;text-align:left;cursor:pointer;';
                        btn.innerHTML = `
                            <div>
                                <div style="font-weight:bold;font-size:0.95rem;">${name || 'Dispozitiv Necunoscut'}</div>
                                <div style="font-size:0.75rem;color:#8a99ad;">${address}</div>
                            </div>
                            <span style="background:${badgeColor};color:#000;font-weight:bold;font-size:0.7rem;padding:3px 8px;border-radius:6px;">${type}</span>
                        `;
                        btn.onclick = async () => {
                            statusEl.innerText = 'Se conectează la ' + (name || address) + '...';
                            try {
                                if (type === 'BLE') {
                                    if (bleListener) { try { bleListener.remove(); } catch(e) {} }
                                    try { await BleUart.stopScan(); } catch(e) {}
                                    await BleUart.connect({ address });
                                    VGATE.nativeType = 'BLE';
                                    BleUart.addListener('data', vgateOnData);
                                    BleUart.addListener('disconnected', vgateOnDisconnect);
                                } else if (type === 'BT Classic') {
                                    await cleanup();
                                    await BluetoothClassic.connect({ address });
                                    VGATE.nativeType = 'Classic';
                                    BluetoothClassic.addListener('data', vgateOnData);
                                    BluetoothClassic.addListener('disconnected', vgateOnDisconnect);
                                } else if (type === 'Wi-Fi') {
                                    await cleanup();
                                    await WifiLink.connect({ host: '192.168.0.10', port: 35000 });
                                    VGATE.nativeType = 'WiFi';
                                    WifiLink.addListener('data', vgateOnData);
                                    WifiLink.addListener('disconnected', vgateOnDisconnect);
                                }
                                if (modal && modal.parentNode) modal.remove();
                                await vgateFinishInit(resolve);
                            } catch (err) {
                                statusEl.innerText = 'Eroare conectare: ' + (err.message || err);
                            }
                        };
                        listEl.appendChild(btn);
                    };

                    // 1. Adauga optiunea standard Wi-Fi OBD2
                    addDeviceRow('Adaptador Wi-Fi OBD2 (ELM327 / Vgate)', '192.168.0.10:35000', 'Wi-Fi', '#ffb74d');

                    // 2. Listeaza toate dispozitivele Bluetooth Classic imperecheate
                    try {
                        const paired = await BluetoothClassic.listPaired();
                        if (paired && paired.devices) {
                            paired.devices.forEach(dev => addDeviceRow(dev.name, dev.address, 'BT Classic', '#4fc3f7'));
                        }
                    } catch (e) {
                        console.warn('BT Classic list error:', e);
                    }

                    // 3. Scaneaza BLE in timp real (Vgate iCar Pro BLE / ESP32)
                    try {
                        bleListener = BleUart.addListener('deviceFound', (d) => {
                            if (d && d.address) {
                                addDeviceRow(d.name || 'Dispozitiv BLE', d.address, 'BLE', '#00e676');
                            }
                        });
                        await BleUart.startScan({ timeoutMs: 8000 });
                        setTimeout(() => {
                            if (statusEl) statusEl.innerText = 'Alege dispozitivul din listă (BLE + BT Classic + Wi-Fi):';
                        }, 3000);
                    } catch (e) {
                        statusEl.innerText = 'BLE indisponibil (' + (e.message || e) + '). Alege BT Classic sau Wi-Fi:';
                    }
                });
            } else {
                // Web Bluetooth fallback (Browser)
                if (!navigator.bluetooth) throw new Error('Web Bluetooth indisponibil.');
                const device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: ['000018f0-0000-1000-8000-00805f9b34fb', '0000fff0-0000-1000-8000-00805f9b34fb'] });
                VGATE.device = device;
                device.addEventListener('gattserverdisconnected', vgateOnDisconnect);
                const server = await device.gatt.connect();
                const svc = (await server.getPrimaryServices())[0];
                const chars = await svc.getCharacteristics();
                VGATE.tx = chars.find(c => c.properties.write || c.properties.writeWithoutResponse);
                VGATE.rx = chars.find(c => c.properties.notify || c.properties.indicate);
                VGATE.rx.addEventListener('characteristicvaluechanged', (e) => vgateOnData(new TextDecoder().decode(e.target.value)));
                await VGATE.rx.startNotifications();
                return new Promise(resolve => vgateFinishInit(resolve));
            }
        }

               function obdDebug(msg) {
            let bar = document.getElementById('obdDebugBar');
            if (!bar) {
                bar = document.createElement('div');
                bar.id = 'obdDebugBar';
                bar.style.cssText = 'position:fixed;bottom:6px;left:8px;right:8px;background:rgba(10,15,28,0.92);color:#38bdf8;font-family:monospace;font-size:11px;padding:5px 10px;border-radius:8px;border:1px solid #1e293b;z-index:9999;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none;';
                document.body.appendChild(bar);
            }
            bar.textContent = 'OBD2 > ' + msg;
        }

        async function vgateFinishInit(resolve) {
            VGATE.session++;
            const session = VGATE.session;
            const sleep = (ms) => new Promise(r => setTimeout(r, ms));
            obdDebug('Resetare ELM327 (ATZ)...');
            for (const cmd of VGATE_INIT) {
                const resp = await vgateSend(cmd, cmd === 'ATZ' ? 2000 : 1200);
                obdDebug(cmd + ' -> ' + (resp || 'OK'));
                await sleep(cmd === 'ATZ' ? 850 : 120);
            }
            VGATE.connected = true;
            vgateSetStatus('ON');
            obdDebug('ELM327 activ! Citire senzori...');
            vgateReadVehicleInfo(session);
            vgatePollLoop(session);
            resolve();
        }


        async function vgatePollOnce(session) {
            const d = { mode: 'VGATE BLE' };
            for (const p of VGATE_POLL) {
                if (VGATE.busy || VGATE.session !== session) return;
                let val = null;
                try { val = p.fn(await vgateSend(p.cmd)); } catch (e) { return; }
                d[p.key] = val === null ? '--' : val;
            }
            if (VGATE.session !== session) return;
            // MAP absolut (kPa) -> presiune relativa turbo in mbar, pentru gauge-ul Turbo
            if (typeof d.map === 'number') d.boostAct = Math.max(0, Math.round((d.map - 101.3) * 10));
            updateUI(d);
        }

        // Mode 09: returneaza hex-ul raspunsului fara prefixele "0:", "1:" (multi-frame) si fara "014" (lungime)
        function vgateHexBytes(resp) {
            if (/NO DATA|ERROR|UNABLE/i.test(resp)) return '';
            const lines = resp.split(/[\r\n]+/).map(l => l.trim()).filter(Boolean);
            const multi = lines.some(l => /^[0-9A-F]:/i.test(l));
            let hex = '';
            for (const l of lines) {
                if (multi) { const m = l.match(/^[0-9A-F]:\s*(.*)$/i); if (m) hex += m[1]; }
                else hex += l;
            }
            return hex.replace(/[^0-9A-F]/gi, '').toUpperCase();
        }

        // Extrage text ASCII dupa "49 <pid>" + octet NODI (numar de elemente)
        function vgateDecodeAscii(resp, pid, maxLen) {
            const hex = vgateHexBytes(resp);
            const key = '49' + pid;
            for (let i = hex.indexOf(key); i >= 0; i = hex.indexOf(key, i + 1)) {
                if (i % 2) continue; // potrivire pe granita de octet
                let s = '';
                for (let j = i + key.length + 2; j + 1 < hex.length && s.length < maxLen; j += 2) {
                    const c = parseInt(hex.substr(j, 2), 16);
                    if (c >= 0x21 && c < 0x7F) s += String.fromCharCode(c);
                }
                return s || null;
            }
            return null;
        }

        async function vgateReadVehicleInfo(session) {
            let vin = null, ecu = null, proto = null;
            try {
                vin = vgateDecodeAscii(await vgateSend('0902', 3000), '02', 17);
                if (vin && vin.length < 11) vin = null;
                if (VGATE.session !== session) return;
                ecu = vgateDecodeAscii(await vgateSend('090A', 3000), '0A', 20);
                if (VGATE.session !== session) return;
                // ATDP dupa primul request OBD: protocolul "AUTO" e detectat abia acum
                const r = await vgateSend('ATDP');
                proto = r && !/ERROR|UNABLE|\?/i.test(r) ? r : null;
            } catch (e) { /* nu blocheaza polling-ul live */ }
            if (VGATE.session === session) setVehicleInfo(vin, ecu, proto);
        }

        function setVehicleInfo(vin, ecu, proto) {
            const el = document.getElementById('vehicle-info');
            const parts = [];
            if (vin) parts.push('VIN ' + vin);
            if (ecu) parts.push('ECU ' + ecu);
            if (proto) parts.push('PROTO ' + proto);
            el.innerText = parts.join(' · ');
            el.style.display = parts.length ? '' : 'none';
        }

        async function vgatePollLoop(session) {
            while (VGATE.connected && VGATE.session === session) {
                const t0 = Date.now();
                if (!VGATE.busy) await vgatePollOnce(session);
                await new Promise(r => setTimeout(r, Math.max(0, 1000 - (Date.now() - t0))));
            }
        }

        function vgateDecodeDtc(a, b) {
            const letter = ['P', 'C', 'B', 'U'][a >> 6];
            const digit = (a >> 4) & 3;
            const rest = (((a & 0x0F) << 8) | b).toString(16).toUpperCase().padStart(3, '0');
            return letter + digit + rest;
        }

        function vgateParseDtc(resp, mode) {
            const expect = mode === 'READ' ? '43' : '44';
            let payload = '';
            let started = false;
            for (const raw of resp.split(/[\r\n]+/)) {
                const s = raw.replace(/\s/g, '').toUpperCase().replace(/^[0-9A-F]:/, '');
                if (!/^[0-9A-F]+$/.test(s)) continue;
                if (!started) {
                    if (s.startsWith('7F')) return 'respins ECU (NRC ' + s.slice(4, 6) + ')';
                    if (!s.startsWith(expect)) continue;
                    started = true;
                    payload += s.slice(2);
                } else {
                    payload += s;
                }
            }
            if (!started) return 'fara raspuns (' + (resp || 'gol') + ')';
            if (mode === 'CLEAR') return 'erori sterse';
            const codes = [];
            for (let i = 0; i + 4 <= payload.length; i += 4) {
                const a = parseInt(payload.slice(i, i + 2), 16);
                const b = parseInt(payload.slice(i + 2, i + 4), 16);
                if (a === 0 && b === 0) continue;
                codes.push(vgateDecodeDtc(a, b));
            }
            return codes.length ? codes.join(', ') : 'fara erori';
        }

        // mode: 'READ' (Mode 03) sau 'CLEAR' (Mode 04); reseteaza header la final
        async function vgateDtc(mode) {
            if (VGATE.busy) return;
            const out = document.getElementById('dtc-log');
            VGATE.busy = true;
            out.innerText = mode === 'READ' ? 'Citire DTC prin Vgate...' : 'Stergere DTC prin Vgate...';
            const lines = [];
            try {
                for (const m of VGATE_MODULES) {
                    await vgateSend('ATSH ' + m.tx);
                    await vgateSend('ATCRA ' + m.rx);
                    const resp = await vgateSend(mode === 'READ' ? '03' : '04', 3000);
                    lines.push(m.name + ' (' + m.tx + '): ' + vgateParseDtc(resp, mode));
                }
            } catch (e) {
                lines.push('Eroare Vgate: ' + e.message);
            } finally {
                try { await vgateSend('ATSH 7DF'); await vgateSend('ATAR'); } catch (e) { /* deconectat */ }
                VGATE.busy = false;
            }
            out.innerText = lines.join('\n');
        }

        // Drag & Drop Layout Management (Mouse + Touch DUDU7)
        function initDragAndDrop() {
            const grid = document.getElementById('dashboard-grid-container');
            if (!grid) return;

            let savedOrder = localStorage.getItem('dudu_dashboard_layout');
            if (savedOrder) {
                try {
                    let orderIds = JSON.parse(savedOrder);
                    orderIds.forEach(id => {
                        let card = grid.querySelector(`[data-card-id="${id}"]`);
                        if (card) grid.appendChild(card);
                    });
                } catch(e) {}
            }

            let draggedCard = null;

            // Desktop Mouse Drag & Drop
            grid.addEventListener('dragstart', (e) => {
                if (!isLayoutEditable) { e.preventDefault(); return; }
                draggedCard = e.target.closest('.glass-card');
                if (draggedCard) draggedCard.classList.add('dragging');
            });

            grid.addEventListener('dragend', (e) => {
                let card = e.target.closest('.glass-card');
                if (card) card.classList.remove('dragging');
                saveLayoutOrder();
            });

            grid.addEventListener('dragover', (e) => {
                e.preventDefault();
                if (!isLayoutEditable) return;
                let afterElement = getDragAfterElement(grid, e.clientY);
                let currentCard = document.querySelector('.dragging');
                if (!currentCard) return;
                if (afterElement == null) {
                    grid.appendChild(currentCard);
                } else {
                    grid.insertBefore(currentCard, afterElement);
                }
            });

            // Mobile Touchscreen DUDU7 Drag & Drop (Touch events)
            let touchCard = null;

            grid.addEventListener('touchstart', (e) => {
                if (!isLayoutEditable) return;
                touchCard = e.target.closest('.glass-card');
                if (!touchCard) return;
                touchCard.classList.add('dragging');
            }, {passive: true});

            grid.addEventListener('touchmove', (e) => {
                if (!isLayoutEditable || !touchCard) return;
                let clientY = e.touches[0].clientY;
                let afterElement = getDragAfterElement(grid, clientY);
                if (afterElement == null) {
                    grid.appendChild(touchCard);
                } else {
                    grid.insertBefore(touchCard, afterElement);
                }
            }, {passive: true});

            grid.addEventListener('touchend', () => {
                if (!touchCard) return;
                touchCard.classList.remove('dragging');
                touchCard = null;
                saveLayoutOrder();
            });
        }

        function getDragAfterElement(container, y) {
            let draggableElements = [...container.querySelectorAll('.glass-card:not(.dragging)')];
            return draggableElements.reduce((closest, child) => {
                let box = child.getBoundingClientRect();
                let offset = y - box.top - box.height / 2;
                if (offset < 0 && offset > closest.offset) {
                    return { offset: offset, element: child };
                } else {
                    return closest;
                }
            }, { offset: Number.NEGATIVE_INFINITY }).element;
        }

        function toggleLayoutEdit() {
            isLayoutEditable = !isLayoutEditable;
            let btn = document.getElementById('btn-edit-layout');
            let cards = document.querySelectorAll('.dashboard-grid .glass-card');
            if (isLayoutEditable) {
                btn.innerText = "Aranjeaza: Deblocat";
                btn.classList.add('active');
                cards.forEach(c => {
                    c.classList.add('editable');
                    c.setAttribute('draggable', 'true');
                });
                speakText("Aranjare carduri deblocată. Trageți cardurile pentru repoziționare.");
            } else {
                btn.innerText = "Aranjeaza: Blocat";
                btn.classList.remove('active');
                cards.forEach(c => {
                    c.classList.remove('editable');
                });
                speakText("Aranjare carduri blocată și salvată.");
            }
        }

        function saveLayoutOrder() {
            let grid = document.getElementById('dashboard-grid-container');
            let cards = grid.querySelectorAll('.glass-card');
            let orderIds = [...cards].map(c => c.getAttribute('data-card-id'));
            localStorage.setItem('dudu_dashboard_layout', JSON.stringify(orderIds));
        }

        // Card Explanation Modals
        function initCardExplanations() {
            document.querySelectorAll('.glass-card').forEach(card => {
                card.addEventListener('click', (e) => {
                    if (isLayoutEditable || e.target.closest('button') || e.target.closest('input')) return;
                    let cardId = card.getAttribute('data-card-id');
                    let info = cardExplanations[cardId] || { title: "Parametru VAG", desc: "Informații de diagnostic avansat pentru unitățile de control VAG." };
                    document.getElementById('modal-title').innerText = info.title;
                    document.getElementById('modal-text').innerText = info.desc;
                    document.getElementById('explanation-modal').style.display = 'flex';
                    speakText(info.title + ". " + info.desc);
                });
            });
        }

        function closeExplanationModal() {
            document.getElementById('explanation-modal').style.display = 'none';
        }

        // Render & Filter 30 VAG DTC Dictionary
        function renderDtcDictionary(filter = "") {
            let container = document.getElementById('dtc-dict-container');
            if (!container) return;
            container.innerHTML = "";
            let filtered = vagDtcDictionary.filter(item => 
                item.code.toLowerCase().includes(filter.toLowerCase()) || 
                item.name.toLowerCase().includes(filter.toLowerCase()) ||
                item.desc.toLowerCase().includes(filter.toLowerCase())
            );
            filtered.forEach(item => {
                let div = document.createElement('div');
                div.style.cssText = "background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); padding: 10px; border-radius: 8px;";
                div.innerHTML = `<strong style="color: var(--accent-primary); font-size: 0.9rem;">${item.code}</strong>: ${item.name}<br><span style="color: var(--text-muted);">${item.desc}</span><br><em style="color: #00e676; display: inline-block; margin-top: 4px;">💡 Soluție: ${item.fix}</em>`;
                container.appendChild(div);
            });
        }

        function filterDtcDictionary() {
            let query = document.getElementById('dtc-search').value;
            renderDtcDictionary(query);
        }

        function confirmServiceReset() {
            if (confirm("ATENȚIE: Sigur doriți să resetați intervalul de service (schimb ulei) pe modul 0x17 Instruments? Această acțiune va seta Canalul 02 la valoarea 0.")) {
                if (ws && ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({command: 'RESET_SERVICE'}));
                }
                // Fallback HTTP request
                fetch('/reset-service').catch(e => {});
                document.getElementById('service-log').innerText = "Trimitere comandă resetare service către modul 0x17 Instruments (Canal 02 = 0)...";
                speakText("S-a trimis comanda de resetare a intervalului de service.");
            }
        }

        function initWS() {
            ws = new WebSocket('ws://' + location.hostname + '/ws');
            ws.onopen = () => document.getElementById('ws-status').innerText = 'Online Crystal';
            ws.onclose = () => {
                document.getElementById('ws-status').innerText = 'Reconectare...';
                setTimeout(initWS, 2000);
            };
            ws.onmessage = (event) => {
                let d = JSON.parse(event.data);
                if (!VGATE.connected) updateUI(d);
            };
        }

        function switchTab(tabId) {
            document.querySelectorAll('.tab-section').forEach(el => el.classList.remove('active'));
            document.querySelectorAll('.tab-btn').forEach(el => el.classList.remove('active'));
            document.getElementById(tabId).classList.add('active');
            event.currentTarget.classList.add('active');
        }

        function toggleFullscreen() {
            if (!document.fullscreenElement) {
                document.documentElement.requestFullscreen().catch(err => {});
            } else {
                if (document.exitFullscreen) document.exitFullscreen();
            }
        }

        function setMode(mode) { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({command: 'SET_MODE', mode: mode})); }
        function switchModule(modId) { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({command: 'SET_MODULE', module: modId})); }
        function sendCmd(cmd) {
            if (VGATE.connected && (cmd === 'READ_DTCS' || cmd === 'CLEAR_DTCS')) {
                if (cmd === 'CLEAR_DTCS' && !confirm('ATENȚIE: Ștergi erorile DTC pe Motor, Airbag, ABS și Cluster prin Vgate?')) return;
                vgateDtc(cmd === 'READ_DTCS' ? 'READ' : 'CLEAR');
                return;
            }
            if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({command: cmd}));
        }

        function updateUI(d) {
            if (d.mode) {
                document.getElementById('lbl-mode').innerText = d.mode;
                document.getElementById('btn-tp20').classList.toggle('active', d.mode === 'TP20');
                document.getElementById('btn-kwp').classList.toggle('active', d.mode === 'KWP1281');
            }
            if (d.activeModule !== undefined) {
                document.getElementById('btn-mod-01').classList.toggle('active', d.activeModule === 1);
                document.getElementById('btn-mod-17').classList.toggle('active', d.activeModule === 23);
            }

            // Update Cockpit & Gauges
            if (d.rpm !== undefined) {
                document.getElementById('c-rpm').innerText = d.rpm + ' rpm';
            }
            if (d.coolantTemp !== undefined) {
                document.getElementById('c-coolant').innerText = d.coolantTemp + '°C';
            }
            if (d.boostAct !== undefined) {
                document.getElementById('gval-turbo').innerText = d.boostAct;
                let offset = 283 - (Math.min(d.boostAct, 2500) / 2500) * 283;
                let arc = document.getElementById('gauge-rpm-arc');
                if (arc) arc.style.strokeDashoffset = offset;
                chartDataTurbo.shift(); chartDataTurbo.push(d.boostAct);
            }
            if (d.soot !== undefined) {
                document.getElementById('gval-dpf').innerText = Math.round(d.soot) + '%';
                let offsetDpf = 283 - (d.soot / 100) * 283;
                let dpfArc = document.getElementById('gauge-coolant-arc');
                if (dpfArc) dpfArc.style.strokeDashoffset = offsetDpf;
                chartDataDpf.shift(); chartDataDpf.push(d.soot);
            }

            if (d.oilTemp !== undefined) document.getElementById('c-oilTemp').innerText = d.oilTemp + '°C';
            if (d.oilLevel !== undefined) document.getElementById('c-oilLevel').innerText = d.oilLevel + ' mm';
            if (d.speed !== undefined) document.getElementById('c-speed').innerText = d.speed;
            if (d.load !== undefined) document.getElementById('c-load').innerText = d.load;
            if (d.maf !== undefined) document.getElementById('c-maf').innerText = d.maf;
            if (d.battery !== undefined) document.getElementById('c-battery').innerText = d.battery;
            if (d.vin !== undefined || d.ecu !== undefined) setVehicleInfo(d.vin, d.ecu);

            // Engine tab fills
            if (d.injQty !== undefined) document.getElementById('e-injQty').innerText = d.injQty + ' mg/str';
            if (d.mafReq !== undefined && d.mafAct !== undefined) document.getElementById('e-maf').innerText = d.mafReq + '/' + d.mafAct;
            if (d.egr !== undefined) document.getElementById('e-egr').innerText = Number(d.egr).toFixed(1) + "%";
            if (d.torsion !== undefined) document.getElementById('e-torsion').innerText = d.torsion + '°KW';
            if (d.fuelTemp !== undefined) document.getElementById('e-fuelTemp').innerText = d.fuelTemp + '°C';
            if (d.intakeTemp !== undefined) document.getElementById('e-intakeTemp').innerText = d.intakeTemp + '°C';
            if (d.boostReq !== undefined && d.boostAct !== undefined) document.getElementById('e-boost').innerText = d.boostAct + ' (req ' + d.boostReq + ')';
            if (d.n75 !== undefined) document.getElementById('e-n75').innerText = Number(d.n75).toFixed(1) + "%";
            if (d.battery !== undefined) document.getElementById('e-battery').innerText = d.battery + 'V';
            if (d.oilLevel !== undefined && d.oilTemp !== undefined) document.getElementById('e-oil').innerText = d.oilLevel + 'mm / ' + d.oilTemp + '°C';

            // Injectors tab
            if (d.inj1 !== undefined) document.getElementById('i-inj1').innerText = d.inj1 + ' mg';
            if (d.inj2 !== undefined) document.getElementById('i-inj2').innerText = d.inj2 + ' mg';
            if (d.inj3 !== undefined) document.getElementById('i-inj3').innerText = d.inj3 + ' mg';
            if (d.inj4 !== undefined) document.getElementById('i-inj4').innerText = d.inj4 + ' mg';
            if (d.dpfDiffPress !== undefined) document.getElementById('i-dpfDiff').innerText = d.dpfDiffPress + ' mbar';
            if (d.dpfTemp !== undefined) document.getElementById('i-dpfTemp').innerText = d.dpfTemp + '°C';
            if (d.soot !== undefined) document.getElementById('i-soot').innerText = Number(d.soot).toFixed(1) + "%";
            if (d.ash !== undefined) document.getElementById('i-ash').innerText = d.ash + ' g';

            if (d.dtcs !== undefined) {
                document.getElementById('dtc-log').innerText = d.dtcs;
                if (d.dtcs.startsWith("SUCCESS:")) {
                    document.getElementById('service-log').innerText = d.dtcs;
                }
            }

            drawChart();
        }

        // HTML5 Canvas Live Chart
        function drawChart() {
            let canvas = document.getElementById('liveChart');
            if (!canvas) return;
            let ctx = canvas.getContext('2d');
            canvas.width = canvas.parentElement.clientWidth;
            canvas.height = canvas.parentElement.clientHeight;

            ctx.clearRect(0, 0, canvas.width, canvas.height);
            let computedPrimary = getComputedStyle(document.documentElement).getPropertyValue('--accent-primary').trim();

            // Draw Turbo line
            ctx.beginPath();
            ctx.strokeStyle = computedPrimary || '#00f0ff';
            ctx.lineWidth = 2;
            let stepX = canvas.width / (chartDataTurbo.length - 1);
            for (let i = 0; i < chartDataTurbo.length; i++) {
                let val = chartDataTurbo[i];
                let y = canvas.height - ((val - 800) / 1700) * canvas.height;
                if (i === 0) ctx.moveTo(i * stepX, y);
                else ctx.lineTo(i * stepX, y);
            }
            ctx.stroke();

            // Draw DPF Soot line
            ctx.beginPath();
            ctx.strokeStyle = '#ff9f1c';
            ctx.lineWidth = 2;
            for (let i = 0; i < chartDataDpf.length; i++) {
                let val = chartDataDpf[i];
                let y = canvas.height - (val / 100) * canvas.height;
                if (i === 0) ctx.moveTo(i * stepX, y);
                else ctx.lineTo(i * stepX, y);
            }
            ctx.stroke();
        }

        window.onload = () => {
            initProfile();
            initDragAndDrop();
            initCardExplanations();
            renderDtcDictionary();
            initWS();
            if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
        };
        window.onresize = drawChart;

        async function uploadOTA() {
            const f = document.getElementById("otaFile").files[0];
            const st = document.getElementById("otaStatus");
            if (!f) { st.innerText = "Selectează un fișier .bin mai întâi!"; return; }
            st.innerText = "Se încarcă " + f.name + "... Nu închide pagina!";
            const fd = new FormData();
            fd.append("update", f, f.name);
            try {
                const r = await fetch("/update", { method: "POST", body: fd });
                const t = await r.text();
                st.innerText = (t === "OK" || r.ok) ? "Actualizare reușită! ESP32 repornește..." : "Eroare la actualizare!";
            } catch (e) {
                st.innerText = "ESP32 repornește... Reîncarcă pagina în 5 secunde.";
            }
        }
    
