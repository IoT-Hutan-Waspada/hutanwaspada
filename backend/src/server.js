import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import {createServer} from 'node:http';
import {Server} from 'socket.io';
import {startMqtt,hasModel} from './mqtt.js';

const app=express();app.use(cors());app.use(express.json());
const httpServer=createServer(app);
const io=new Server(httpServer,{cors:{origin:'*'}});
app.get('/health',(_,res)=>res.json({status:'ok',service:'forest-guard-api',mqtt:global.mqttConnected===true}));
app.get('/api/status',(_,res)=>res.json({mqttConnected:global.mqttConnected===true,topic:process.env.MQTT_TOPIC||'forest/nodes/+/telemetry',classifier:hasModel()?'ml':'rule'}));
io.on('connection',socket=>socket.emit('system-status',{mqttConnected:global.mqttConnected===true}));
startMqtt((payload)=>io.emit('telemetry',payload));
const port=Number(process.env.PORT||4000);
httpServer.listen(port,()=>console.log(`Forest Guard API berjalan di http://localhost:${port}`));
