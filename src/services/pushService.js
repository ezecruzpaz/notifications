// src/services/pushService.js

import 'dotenv/config';               // Carga .env automáticamente
import webpush from 'web-push';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

// ────────────────────────────────────────────────
// Configuración desde .env (obligatorio)
const VAPID_PUBLIC_KEY  = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT     = process.env.VAPID_SUBJECT || 'mailto:tu@email.com-real.com';

// Validación básica (para que falle rápido en desarrollo si falta algo)
if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
  throw new Error('Faltan claves VAPID en .env → VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY son obligatorias');
}

// Configurar web-push una sola vez
webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

// ────────────────────────────────────────────────
const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

// Ruta absoluta al archivo de suscripciones (desde src/services/ → ../../data/)
const SUBSCRIPTIONS_FILE = path.join(__dirname, '..', '..', 'data', 'subscriptions.json');

// Inicializar archivo si no existe
async function initializeFile() {
  try {
    await fs.access(SUBSCRIPTIONS_FILE);
  } catch {
    await fs.writeFile(SUBSCRIPTIONS_FILE, '[]', 'utf8');
    console.log(' Archivo subscriptions.json creado en /data/');
  }
}

// Leer suscripciones
async function loadSubscriptions() {
  try {
    await initializeFile();
    const data = await fs.readFile(SUBSCRIPTIONS_FILE, 'utf8');
    return JSON.parse(data);
  } catch (error) {
    console.error('Error leyendo subscriptions.json:', error.message);
    return [];
  }
}

// Guardar suscripciones
async function saveSubscriptionsToFile(subscriptions) {
  try {
    await fs.writeFile(
      SUBSCRIPTIONS_FILE,
      JSON.stringify(subscriptions, null, 2),
      'utf8'
    );
  } catch (error) {
    console.error('Error guardando subscriptions.json:', error.message);
    throw error;
  }
}

// ────────────────────────────────────────────────
// Funciones exportadas
// ────────────────────────────────────────────────

export async function saveSubscription(username, subscription) {
  try {
    const subscriptions = await loadSubscriptions();

    const existingIndex = subscriptions.findIndex(
      sub => sub.subscription?.endpoint === subscription.endpoint
    );

    if (existingIndex !== -1) {
      // Actualizar
      subscriptions[existingIndex] = {
        ...subscriptions[existingIndex],
        username,
        subscription,
        updatedAt: new Date().toISOString(),
      };
      await saveSubscriptionsToFile(subscriptions);
      console.log(`ℹ Suscripción actualizada para ${username}`);
      return subscriptions[existingIndex].id;
    }

    // Crear nueva
    const newSubscription = {
      id: Date.now().toString(),
      username,
      subscription,
      createdAt: new Date().toISOString(),
    };

    subscriptions.push(newSubscription);
    await saveSubscriptionsToFile(subscriptions);

    console.log(`✅ Nueva suscripción guardada para ${username}`);
    return newSubscription.id;
  } catch (error) {
    console.error('Error en saveSubscription:', error);
    throw error;
  }
}

export async function removeSubscription(endpoint) {
  try {
    const subscriptions = await loadSubscriptions();
    const filtered = subscriptions.filter(
      sub => sub.subscription?.endpoint !== endpoint
    );

    if (filtered.length === subscriptions.length) {
      console.log(`No se encontró suscripción con endpoint: ${endpoint.substring(0, 50)}...`);
      return;
    }

    await saveSubscriptionsToFile(filtered);
    console.log(`🗑 Suscripción eliminada: ${endpoint.substring(0, 50)}...`);
  } catch (error) {
    console.error('Error en removeSubscription:', error);
    throw error;
  }
}

export async function removeSubscriptionById(id) {
  try {
    const subscriptions = await loadSubscriptions();
    const filtered = subscriptions.filter(sub => sub.id !== id);

    if (filtered.length === subscriptions.length) {
      console.log(`No se encontró suscripción con id: ${id}`);
      return;
    }

    await saveSubscriptionsToFile(filtered);
    console.log(`🗑 Suscripción eliminada por ID: ${id}`);
  } catch (error) {
    console.error('Error en removeSubscriptionById:', error);
    throw error;
  }
}

export async function getAllSubscriptions() {
  return await loadSubscriptions();
}

export async function sendPushNotification(subscription, payload) {
  try {
    const payloadString = JSON.stringify(payload);
    await webpush.sendNotification(subscription, payloadString);
    return { success: true };
  } catch (error) {
    console.error('Error enviando push:', error.message || error);

    if (error.statusCode === 410 || error.statusCode === 404) {
      error.expired = true;
      // Aquí podrías llamar automáticamente a removeSubscription(subscription.endpoint)
      // pero mejor manejarlo desde el caller (server.js)
    }

    throw error;
  }
}

export function getPublicVapidKey() {
  return VAPID_PUBLIC_KEY;
}

// Inicialización automática al importar el módulo
initializeFile().catch(err => {
  console.error('Error inicializando archivo de suscripciones:', err);
});