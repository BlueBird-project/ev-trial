const amqp = require('amqplib');
const mysql = require('mysql2/promise');
const fs = require('fs');
require('dotenv').config();

// Reads a secret from a file (preferred, e.g. a Docker secret) or an environment variable
// (development only). Same convention used across the other services.
function readSecret(envValue, fileEnvValue) {
  if (fileEnvValue) {
    try {
      const content = fs.readFileSync(fileEnvValue, 'utf8').trim();
      if (content.length > 0) return content;
    } catch {
      // fall through
    }
  }
  return envValue && envValue.trim().length > 0 ? envValue.trim() : undefined;
}

function buildRabbitMqUrl() {
  const user = process.env.RABBITMQ_USER;
  const password = readSecret(process.env.RABBITMQ_PASSWORD, process.env.RABBITMQ_PASSWORD_FILE);
  if (user && password) {
    const host = process.env.RABBITMQ_HOST || 'rabbitmq';
    const port = process.env.RABBITMQ_PORT || '5672';
    return `amqp://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}`;
  }
  return process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';
}

const RABBITMQ_URL = buildRabbitMqUrl();
const MYSQL_HOST = process.env.MYSQL_HOST || 'localhost';
const MYSQL_USER = process.env.MYSQL_USER || 'root';
const MYSQL_PASSWORD = readSecret(process.env.MYSQL_PASSWORD, process.env.MYSQL_PASSWORD_FILE) || 'root';
const MYSQL_DATABASE = process.env.MYSQL_DATABASE || 'ev_trial_demo';
const QUEUE_NAME = process.env.QUEUE_NAME || 'eventos_carga';


const createMySQLConnection = async () => {
  const connection = await mysql.createConnection({
    host: MYSQL_HOST,
    user: MYSQL_USER,
    password: MYSQL_PASSWORD,
    database: MYSQL_DATABASE,
  });
  return connection;
};


const procesarMensaje = async (mensaje, mysqlConn) => {
  try {
   
    const datos = JSON.parse(mensaje.content.toString());

    console.log(' MESSAGE RECEIVED:');
    console.log(JSON.stringify(datos, null, 2));

   
    const {
      cpid,
      chargePointId,
      chargerId,
      eventType,
      timestamp,
      initialSOC,
      finalSOC,
      energyDeliveredKWh,
    } = datos;

    const sessionCpid = cpid || chargePointId;

    if (!sessionCpid) {
      console.error(' Invalid message: no CPID or chargePointId');
      return;
    }


    const [sesionesExistentes] = await mysqlConn.query(
      'SELECT * FROM charging_sessions WHERE cpid = ?',
      [sessionCpid]
    );

    if (sesionesExistentes.length === 0) {
      
      console.log(` Creating new session for CPID: ${sessionCpid}`);

      await mysqlConn.query(
        `INSERT INTO charging_sessions 
        (cpid, charge_point_id, charger_id, initial_soc, status, created_at, raw_messages) 
        VALUES (?, ?, ?, ?, ?, NOW(), ?)`,
        [sessionCpid, sessionCpid, chargerId, initialSOC || 20, 'active', JSON.stringify(datos)]
      );

      console.log(` Session created in DB\n`);
    } else {
      
      console.log(`🔄 Updating existing session: ${sessionCpid}`);

      const updateFields = [];
      const updateValues = [];

      if (finalSOC !== undefined && finalSOC !== null) {
        updateFields.push('final_soc = ?');
        updateValues.push(finalSOC);
      }

      if (energyDeliveredKWh !== undefined && energyDeliveredKWh !== null) {
        updateFields.push('energy_delivered_kwh = ?');
        updateValues.push(energyDeliveredKWh);
      }

      if (eventType === 'ChargingEnded') {
        updateFields.push('status = ?');
        updateValues.push('completed');
      }

      updateValues.push(sessionCpid); 

      if (updateFields.length > 0) {
        const query = `UPDATE charging_sessions SET ${updateFields.join(', ')} WHERE cpid = ?`;
        await mysqlConn.query(query, updateValues);
        console.log(` session updated in DB\n`);
      }
    }
  } catch (error) {
    console.error(' Error processing message:', error);
  }
};


const main = async () => {
  let connection;
  let channel;
  let mysqlConn;

  try {
   
    console.log('🔌 Connecting to RabbitMQ...');
    connection = await amqp.connect(RABBITMQ_URL);
    channel = await connection.createChannel();
    console.log(' Connected to RabbitMQ\n');

   
    console.log('🔌 Connecting to MySQL...');
    mysqlConn = await createMySQLConnection();
    console.log(' Connected to MySQL\n');

   
    await channel.assertQueue(QUEUE_NAME, { durable: true });
    console.log(` Queue '${QUEUE_NAME}' ready\n`);

   
    console.log(` Listening for messages on queue '${QUEUE_NAME}'...\n`);

    await channel.consume(QUEUE_NAME, async (mensaje) => {
      if (mensaje) {
        await procesarMensaje(mensaje, mysqlConn);
       
        channel.ack(mensaje);
      }
    });

    
    console.log('(Press Ctrl+C to exit)\n');
  } catch (error) {
    console.error(' Error:', error);
    process.exit(1);
  }
};

main();