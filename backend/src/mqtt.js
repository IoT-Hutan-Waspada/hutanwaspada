
import mqtt from 'mqtt';
import { classify, loadModel, hasModel } from './classifier.js';

const allowed = new Set(['NODE-01', 'NODE-02']);
const OFFLINE_MS = Number(process.env.NODE_OFFLINE_MS || 45000);

const lastSeen = new Map();
const lastPayload = new Map();

export function validate(data) {
    if (!data || !allowed.has(data.nodeId)) return null;

    const temperature = Number(data.temperature);
    const humidity = Number(data.humidity);

    if (!Number.isFinite(temperature) || !Number.isFinite(humidity)) {
        return null;
    }

    // DHT22: -40..80 °C, 0..100 %RH
    if (temperature < -40 || temperature > 80 ||
        humidity < 0 || humidity > 100) {
        return null;
    }

    return {
        nodeId: data.nodeId,
        temperature,
        humidity,
        rssi: Number.isFinite(Number(data.rssi))
            ? Number(data.rssi) : null,
        snr: Number.isFinite(Number(data.snr))
            ? Number(data.snr) : null,
        seq: Number.isFinite(Number(data.seq))
            ? Number(data.seq) : null,
        timestamp: data.timestamp || new Date().toISOString()
    };
}

export function startMqtt(onTelemetry) {
    loadModel();

    const url = process.env.MQTT_URL || 'mqtt://localhost:1883';
    const topic = process.env.MQTT_TOPIC || 'forest/nodes/+/telemetry';

    const client = mqtt.connect(url, {
        username: process.env.MQTT_USERNAME || undefined,
        password: process.env.MQTT_PASSWORD || undefined,

        clientId: 'fg-backend-' +
            Math.random().toString(16).slice(2, 8),

        reconnectPeriod: 3000,
        connectTimeout: 30000
    });

    client.on('connect', () => {
        global.mqttConnected = true;

        console.log('MQTT connected; subscribe:', topic);

        client.subscribe(topic, (err) => {
            if (err) {
                console.error('MQTT subscribe error:', err.message);
            } else {
                console.log('MQTT subscribed:', topic);
            }
        });
    });

    client.on('reconnect', () => {
        console.log('MQTT reconnecting...');
    });

    client.on('close', () => {
        global.mqttConnected = false;
    });

    client.on('error', (err) => {
        console.error('MQTT error:', err.message);
    });

    client.on('message', (_, buffer) => {
        try {
            const v = validate(JSON.parse(buffer.toString()));

            if (!v) return;

            const c = classify(
                v.nodeId,
                v.temperature,
                v.humidity
            );

            const payload = {
                ...v,
                ...c,
                loraConnected: true
            };

            lastSeen.set(v.nodeId, Date.now());
            lastPayload.set(v.nodeId, payload);

            onTelemetry(payload);

        } catch (err) {
            console.warn(
                'Payload MQTT tidak valid:',
                err.message
            );
        }
    });

    // Tandai node OFFLINE jika tidak ada data.
    setInterval(() => {
        for (const [id, t] of lastSeen) {
            if (Date.now() - t > OFFLINE_MS) {
                const p = lastPayload.get(id);

                if (p?.loraConnected) {
                    const off = {
                        ...p,
                        loraConnected: false
                    };

                    lastPayload.set(id, off);
                    onTelemetry(off);
                }
            }
        }
    }, 5000);

    return client;
}

export { hasModel };
