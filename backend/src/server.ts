import express, { Request, Response } from 'express';
import cors from 'cors';
import mysql from 'mysql2/promise';
import { v4 as uuidv4 } from 'uuid';

const app = express();
const PORT = 3001;

app.use(cors());
app.use(express.json());

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || 'kevin',
  database: process.env.DB_NAME || 'ev_trial_demo',
  waitForConnections: true,
  connectionLimit: 10,
});

app.post('/api/sessions/create', async (req: Request, res: Response) => {
  try {
    const { chargePointId, identity_type } = req.body;

    console.log(' Received request body:', req.body);  
    console.log(' chargePointId:', chargePointId);      

    if (!chargePointId) {
      console.log('❌ chargePointId is missing!');         
      return res.status(400).json({ error: 'chargePointId is required' });
    }

    // Validate charger format (charger-1 to charger-4)
    const chargerMatch = chargePointId.match(/^charger-(\d+)$/);
    if (chargerMatch) {
      const num = parseInt(chargerMatch[1], 10);
      if (num < 1 || num > 4) {
        return res.status(400).json({ error: 'charger number must be between 1 and 4' });
      }
    }

    const sessionId = uuidv4();
    const groups = ['control', 'green_assigned', 'tech_assigned'];
    const randomGroup = groups[Math.floor(Math.random() * groups.length)];

    let nextScreen, messageShown = null;

    // [NEW] Randomization logic: assign based on experimental group, regardless of identity_type
    // The identity_type is stored for future analysis but doesn't directly determine the group assignment
    if (randomGroup === 'control') {
      nextScreen = 'tailoring_question';
    } else if (randomGroup === 'green_assigned') {
      nextScreen = 'promotion_message';
      messageShown = 'promotion';
    } else {
      nextScreen = 'prevention_message';
      messageShown = 'prevention';
    }

    console.log(' Session created:', { sessionId, randomGroup, nextScreen, identity_type });

    res.json({
      sessionId,
      experimentalGroup: randomGroup,
      nextScreen,
      messageShown,
      chargePointId,
      identity_type // [NEW] Echo back identity type for client-side storage
    });
  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/sessions/:sessionId/preference', async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;
    const { userPreference } = req.body;

    if (!userPreference || !['promotion', 'prevention'].includes(userPreference)) {
      return res.status(400).json({ error: 'Invalid userPreference' });
    }

    res.json({ status: 'success', messageToShow: userPreference });
  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/sessions/:sessionId/decision', async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;
    const {
      durationRange,
      experimentalGroup,
      userPreference,
      identityType,
      messageShown,
      chargePointId
    } = req.body;

    if (!durationRange || !['nein', '12h', '24h'].includes(durationRange)) {
      return res.status(400).json({ error: 'Invalid durationRange' });
    }

    await pool.query(
      `INSERT INTO trial_sessions
      (session_id, charge_point_id, experimental_group, identity_type, user_preference, message_shown, duration_range, created_at, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
      [sessionId, chargePointId, experimentalGroup, identityType || null, userPreference, messageShown, durationRange]
    );

    console.log(` Decision recorded for session ${sessionId}:`, { durationRange, identityType, userPreference });

    res.json({ status: 'success' });
  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});


app.post('/api/sessions/:sessionId/soc-battery', async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;
    const { soc, batteryCapacity } = req.body;

    if (soc == null || batteryCapacity == null) {
      return res.status(400).json({ error: 'soc and batteryCapacity are required' });
    }

    await pool.query(
      `UPDATE trial_sessions SET soc = ?, battery_capacity = ? WHERE session_id = ?`,
      [soc, batteryCapacity, sessionId]
    );

    console.log(` SOC/Battery saved for session ${sessionId}:`, { soc, batteryCapacity });
    res.json({ status: 'success' });
  } catch (error) {
    console.error('Error saving SOC/battery:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/sessions/direct-payment', async (req: Request, res: Response) => {
  try {
    const { chargePointId } = req.body;
    const sessionId = uuidv4();

    const chargerMatch = (chargePointId || '').match(/^charger-(\d+)$/);
    const chargerNumber = chargerMatch ? parseInt(chargerMatch[1], 10) : null;

    await pool.query(
      `INSERT INTO trial_sessions
      (session_id, charge_point_id, charger_number, experimental_group, identity_type, user_preference, message_shown, duration_range, created_at, completed_at)
      VALUES (?, ?, ?, 'skipped', 'skipped', 'skipped', NULL, 'skipped', NOW(), NOW())`,
      [sessionId, chargePointId || 'charger-1', chargerNumber]
    );

    console.log(` Direct payment session created: ${sessionId}`);
    res.json({ sessionId });
  } catch (error) {
    console.error('Error creating direct payment session:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/sessions/:sessionId/payment', async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;
    const { paymentMethod, status } = req.body;

    if (!paymentMethod || !status) {
      return res.status(400).json({ error: 'paymentMethod and status are required' });
    }

    const { chargerNumber } = req.body;
    if (chargerNumber != null) {
      const num = parseInt(chargerNumber, 10);
      if (num >= 1 && num <= 4) {
        await pool.query(
          `UPDATE trial_sessions SET charger_number = ? WHERE session_id = ?`,
          [num, sessionId]
        );
        console.log(` Charger number ${num} saved for session ${sessionId}`);
      }
    }

    res.json({ 
      status: 'success',
      paymentStatus: 'completed',
      sessionId,
      paymentMethod,
      timestamp: new Date()
    });
  } catch (error) {
    console.error('Error processing payment:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/sessions', async (req: Request, res: Response) => {
  try {
    const [rows] = await pool.query(
      'SELECT * FROM trial_sessions ORDER BY created_at DESC LIMIT 100'
    );
    res.json(rows);
  } catch (error) {
    console.error('Error fetching sessions:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/sessions', async (req: Request, res: Response) => {
  try {
    const [result] = await pool.query('DELETE FROM trial_sessions') as any;
    console.log(`🗑 Deleted ${result.affectedRows} sessions`);
    res.json({ status: 'success', deleted: result.affectedRows });
  } catch (error) {
    console.error('Error deleting sessions:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.listen(PORT, () => {
  console.log(`🚀 Backend on http://localhost:${PORT}`);
});
