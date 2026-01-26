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
const PORT = 3000; 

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
const connectedUsers = new Map();
const pendingNotifications = new Map();

// Servidor HTTP
const server = app.listen(PORT, '0.0.0.0', () => {
});

// WebSocket Server
const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {  
  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message.toString());
      
      if (data.type === 'register') {
        connectedUsers.set(data.username, ws);
        ws.username = data.username;
        
        // 👇 ENVIAR NOTIFICACIONES PENDIENTES
        const pending = pendingNotifications.get(data.username) || [];
        for (const notif of pending) {
          ws.send(JSON.stringify({
            type: 'notification',
            notification: notif
          }));
        }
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
    }
  });
  
  ws.on('close', () => {
    if (ws.username) {
      connectedUsers.delete(ws.username);
    }
  });
});

async function sendNotificationToUser(username, notification) {
  const wsConnection = connectedUsers.get(username);
  
  // PRIORIDAD 1: WebSocket (si está conectado)
  if (wsConnection && wsConnection.readyState === WebSocket.OPEN) {
    wsConnection.send(JSON.stringify({
      type: 'notification',
      notification: notification
    }));
    return; 
  }

  // PRIORIDAD 2: Web Push (si está desconectado)
  const subscriptions = await getAllSubscriptions();
  const userSubs = subscriptions.filter(sub => sub.username === username);
  
  let pushSent = false;
  for (const sub of userSubs) {
    try {
      await sendPushNotification(sub.subscription, notification);
      pushSent = true;
    } catch (error) {
      if (error.statusCode === 410 || error.statusCode === 404) {
        await removeSubscription(sub.subscription.endpoint);
      }
    }
  }

  // PRIORIDAD 3: Guardar como pendiente (si no se entregó por ningún canal)
  if (!pushSent) {
    if (!pendingNotifications.has(username)) {
      pendingNotifications.set(username, []);
    }
    pendingNotifications.get(username).push(notification);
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
    res.json({ success: true, id });
  } catch (error) {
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