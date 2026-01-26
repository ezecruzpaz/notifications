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
const PORT = 3000;  // ← ¡Cambiado!

// CORS: restringe SOLO a tu frontend real
const allowedOrigins = [
  'https://vista-notificaciones.onrender.com',
  'http://localhost:3000',
  'http://localhost:5173',
  'http://192.168.190.202:5173'
];

app.use(cors({
  origin: function (origin, callback) {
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

// Almacenamiento en memoria
const connectedUsers = new Map(); // username -> WebSocket connection
const pendingNotifications = new Map(); // username -> array de notificaciones

// Servidor HTTP
const server = app.listen(PORT, '0.0.0.0', () => {
 // console.log(`✅ Servidor corriendo en puerto ${PORT}`);
});

// WebSocket Server
const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
 // console.log('🔌 Nueva conexión WebSocket');
  
  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message.toString());
      
      if (data.type === 'register') {
        connectedUsers.set(data.username, ws);
        ws.username = data.username;
        //console.log(`👤 Usuario conectado: ${data.username}`);
        
        // 👇 ENVIAR NOTIFICACIONES PENDIENTES
        const pending = pendingNotifications.get(data.username) || [];
        for (const notif of pending) {
          ws.send(JSON.stringify({
            type: 'notification',
            notification: notif
          }));
          //console.log(`📤 Notificación pendiente enviada a: ${data.username}`);
        }
        // Limpiar pendientes (opcional: comenta si quieres mantener historial)
        pendingNotifications.delete(data.username);
        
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
      //console.error('❌ Error procesando mensaje WS:', error);
    }
  });
  
  ws.on('close', () => {
    if (ws.username) {
      connectedUsers.delete(ws.username);
      //console.log(`👋 Usuario desconectado: ${ws.username}`);
    }
  });
});

// Función mejorada para enviar notificaciones
async function sendNotificationToUser(username, notification) {
  const wsConnection = connectedUsers.get(username);
  let sentViaWebSocket = false;
  
  // 1. Enviar por WebSocket si está conectado
  if (wsConnection && wsConnection.readyState === WebSocket.OPEN) {
    wsConnection.send(JSON.stringify({
      type: 'notification',
      notification: notification
    }));
    sentViaWebSocket = true;
    console.log(`📱 Notificación WS enviada a: ${username}`);
  }

  // 2. Si NO está conectado, guardar como pendiente
  if (!sentViaWebSocket) {
    if (!pendingNotifications.has(username)) {
      pendingNotifications.set(username, []);
    }
    pendingNotifications.get(username).push(notification);
    console.log(`📥 Notificación guardada como pendiente para: ${username}`);
  }

  // 3. Intentar Web Push (si hay suscripciones)
  const subscriptions = await getAllSubscriptions();
  const userSubs = subscriptions.filter(sub => sub.username === username);
  
  for (const sub of userSubs) {
    try {
      await sendPushNotification(sub.subscription, notification);
      //console.log(`🔔 Push enviado a: ${username}`);
    } catch (error) {
      //console.error(`❌ Error push a ${username}:`, error.message);
      if (error.statusCode === 410 || error.statusCode === 404) {
        await removeSubscription(sub.subscription.endpoint);
      }
    }
  }

  if (!sentViaWebSocket && userSubs.length === 0) {
    //console.log(`⚠️ Usuario ${username} no conectado ni suscrito a push`);
  }
}

// Endpoints API
app.post('/api/subscribe', async (req, res) => {
  try {
    const { username, subscription } = req.body;
    if (!username || !subscription) {
      return res.status(400).json({ error: 'Username y subscription requeridos' });
    }
    
    const id = await saveSubscription(username, subscription);
    //console.log(`✅ Suscripción guardada para: ${username}`);
    
    res.json({ success: true, id });
  } catch (error) {
    //console.error('❌ Error guardando suscripción:', error);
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
      data: { url: 'https://vista-notificaciones.onrender.com', taskId: Date.now(), timestamp: new Date().toISOString() }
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
    pendingNotifications: Array.from(pendingNotifications.entries()).map(([user, notifs]) => ({
      user,
      count: notifs.length
    })),
    timestamp: new Date().toISOString()
  });
});

export default app;