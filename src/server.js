import express from 'express';
import { WebSocketServer } from 'ws';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { 
  saveSubscription, 
  removeSubscription, 
  sendPushNotification,
  getAllSubscriptions 
} from './services/pushService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// Puerto dinámico: SIEMPRE usa process.env.PORT (Render lo requiere)
const PORT = process.env.PORT || 10000;  // fallback solo para local

// CORS: restringe SOLO a tu frontend real (cambia el origin por tu dominio Vercel exacto)
const allowedOrigins = [
  'https://notificaciones-coral.vercel.app',           // ← tu dominio principal de Vercel
  'https://notificaciones-git-*.vercel.app',            // para branches/previews (opcional, usa wildcard si Vercel lo soporta)
  'http://localhost:3000',                              // para pruebas locales
  'http://127.0.0.1:3000'
];
app.use(cors({
  origin: function (origin, callback) {
    // Permite requests sin origin (ej: Postman) o si está en la lista
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true
}));

app.use(express.json());

// NO sirvas static aquí en producción (frontend está en Vercel separado)
// app.use(express.static(path.join(__dirname, '../frontend')));  ← comenta o elimina esta línea

// Almacenamiento en memoria de usuarios conectados (funciona bien en Render free, pero recuerda: sin estado persistente entre restarts)
const connectedUsers = new Map(); // username -> WebSocket connection

// Servidor HTTP (Render maneja HTTPS externamente)
const server = app.listen(PORT, '0.0.0.0', () => {  // bind a 0.0.0.0 obligatorio en Render
  console.log(`✅ Servidor corriendo en puerto ${PORT} (Render asignado)`);
});

// WebSocket Server (usa el mismo server HTTP)
const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  console.log('🔌 Nueva conexión WebSocket');
  
  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message.toString());
      
      if (data.type === 'register') {
        connectedUsers.set(data.username, ws);
        ws.username = data.username;
        console.log(`👤 Usuario conectado: ${data.username}`);
        
        ws.send(JSON.stringify({
          type: 'registered',
          message: 'Conectado exitosamente al servidor'
        }));
      }
      
      if (data.type === 'send-notification') {
        sendNotificationToUser(data.targetUser, {
          title: data.title,
          body: data.body,
          data: data.data
        });
      }
    } catch (error) {
      console.error('❌ Error procesando mensaje WS:', error);
    }
  });
  
  ws.on('close', () => {
    if (ws.username) {
      connectedUsers.delete(ws.username);
      console.log(`👋 Usuario desconectado: ${ws.username}`);
    }
  });
});

// Función para enviar notificación (sin cambios mayores)
async function sendNotificationToUser(username, notification) {
  const wsConnection = connectedUsers.get(username);
  let sentViaWebSocket = false;
  
  if (wsConnection && wsConnection.readyState === WebSocket.OPEN) {
    wsConnection.send(JSON.stringify({
      type: 'notification',
      notification: notification
    }));
    sentViaWebSocket = true;
    console.log(`📱 Notificación WS enviada a: ${username}`);
  }
  
  // Siempre intenta push (para navegador cerrado)
  const subscriptions = await getAllSubscriptions();
  const userSubs = subscriptions.filter(sub => sub.username === username);
  
  for (const sub of userSubs) {
    try {
      await sendPushNotification(sub.subscription, notification);
      console.log(`🔔 Push enviado a: ${username}`);
    } catch (error) {
      console.error(`❌ Error push a ${username}:`, error.message);
      if (error.statusCode === 410 || error.statusCode === 404) {
        await removeSubscription(sub.subscription.endpoint);
      }
    }
  }
  
  if (!sentViaWebSocket && userSubs.length === 0) {
    console.log(`⚠️ Usuario ${username} no conectado ni suscrito a push`);
  }
}

// Endpoints API (sin cambios mayores)
app.post('/api/subscribe', async (req, res) => {
  try {
    const { username, subscription } = req.body;
    if (!username || !subscription) {
      return res.status(400).json({ error: 'Username y subscription requeridos' });
    }
    
    const id = await saveSubscription(username, subscription);
    console.log(`✅ Suscripción guardada para: ${username}`);
    
    res.json({ success: true, id });
  } catch (error) {
    console.error('❌ Error guardando suscripción:', error);
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/unsubscribe', async (req, res) => {
  try {
    const { endpoint } = req.body;
    if (!endpoint) return res.status(400).json({ error: 'Endpoint requerido' });
    
    await removeSubscription(endpoint);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/simulate-task', async (req, res) => {
  try {
    const { targetUser, taskTitle, taskDescription } = req.body;
    if (!targetUser) return res.status(400).json({ error: 'targetUser requerido' });
    
    const notification = {
      title: taskTitle || '📋 Nueva tarea asignada',
      body: taskDescription || 'Se te ha asignado una nueva tarea',
      data: { url: '/tareas', taskId: Date.now(), timestamp: new Date().toISOString() }
    };
    
    await sendNotificationToUser(targetUser, notification);
    res.json({ success: true, message: `Notificación enviada a ${targetUser}` });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/connected-users', (req, res) => {
  res.json({ users: Array.from(connectedUsers.keys()) });
});

app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'ok',
    connectedUsers: connectedUsers.size,
    timestamp: new Date().toISOString()
  });
});

// Export para posibles usos (opcional)
export default app;