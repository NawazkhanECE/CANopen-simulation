import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { 
  Activity, 
  Cpu, 
  Zap, 
  AlertTriangle, 
  Terminal, 
  LayoutDashboard, 
  Map, 
  Bug,
  ArrowRight,
  Wifi,
  WifiOff,
  Battery,
  Info,
  Pause,
  Play,
  X,
  Search,
  Binary,
  Settings,
  Database,
  CheckCircle,
  Download,
  Upload,
  Thermometer,
  Fan,
  ShieldAlert,
  RotateCcw,
  RefreshCw,
  FileText,
  FastForward,
  Rewind,
  Clock
} from 'lucide-react';

/**
 * ==========================================
 * TYPES
 * ==========================================
 */
type CanFrameType = 'NMT' | 'PDO' | 'SDO' | 'EMCY' | 'ERR' | 'SENSOR';
type CanBusState = 'ERROR_ACTIVE' | 'ERROR_PASSIVE' | 'BUS_OFF';

interface CanFrame {
  id: number;
  dlc: number;
  data: number[];
  type: CanFrameType;
  description: string;
  timestamp: string;
}

// Replay specific types
interface ParsedLogFrame {
  time: number; // Seconds relative to start
  id: number;
  data: number[];
  dlc: number;
}

const ROVER_NODE_ID = 0x01; 
const TMU_NODE_ID = 0x300; // Thermal Management Unit ID

/**
 * ==========================================
 * HELPER: LOG PARSER
 * ==========================================
 */
const parseAscLog = (content: string): ParsedLogFrame[] => {
  const lines = content.split('\n');
  const frames: ParsedLogFrame[] = [];
  let startTime = -1;

  for (const line of lines) {
    // Basic Vector ASC format regex: 
    // Matches:   1.2345 1  123             Rx   d 8 00 11 22 ...
    // Group 1: Timestamp
    // Group 2: ID (Hex)
    // Group 3: DLC
    // Group 4: Data (Hex Bytes space separated)
    // We treat 'Rx' or 'Tx' as optional/ignored for simplicity
    
    // Cleaning the line to handle varying whitespace
    const parts = line.trim().split(/\s+/);
    
    // Heuristic: Ensure it looks like a data line
    // Must start with a number (timestamp), have an ID (hex), and data
    // Example parts: ["0.0020", "1", "181", "Rx", "d", "8", "00", "00", ...]
    
    if (parts.length < 6) continue;
    
    // Check if first part is a number (Timestamp)
    const timestampRaw = parseFloat(parts[0]);
    if (isNaN(timestampRaw)) continue;

    // Handle relative timing
    if (startTime === -1) startTime = timestampRaw;
    const time = timestampRaw - startTime;

    // Find ID (usually index 2 if channel is present, or index 1)
    // We look for the first hex-looking string after the timestamp
    // Standard Vector ASC: Time Channel ID Dir d DLC Data...
    // Let's assume standard format for simplicity: index 2 is ID
    let idIndex = 2;
    let dlcIndex = 5;
    let dataStartIndex = 6;
    
    // Simple detection for "Channel" column presence
    if (parts[1].match(/^[0-9]+$/) && parts[3] && (parts[3] === 'Rx' || parts[3] === 'Tx')) {
       // Standard format confirmed
    } else {
       // Maybe format without channel?
       // Time ID Rx d DLC ...
       idIndex = 1;
       dlcIndex = 4;
       dataStartIndex = 5;
    }

    const id = parseInt(parts[idIndex], 16);
    if (isNaN(id)) continue;

    const dlc = parseInt(parts[dlcIndex], 10);
    const data: number[] = [];
    
    for (let i = 0; i < dlc; i++) {
       if (parts[dataStartIndex + i]) {
         data.push(parseInt(parts[dataStartIndex + i], 16));
       }
    }

    frames.push({ time, id, dlc, data });
  }
  return frames;
};

// Generate a dummy log for demonstration if user has no file
const generateDemoLog = () => {
  let log = "date Mon Oct 23 10:00:00 2023\nbase hex  timestamps absolute\nno internal events logged\n";
  let t = 0.0;
  // Simulate 10 seconds of data
  for (let i = 0; i < 200; i++) {
     t += 0.05;
     // Velocity Ramp Up
     const vel = i < 100 ? i * 2 : 200;
     const vBytes = [vel & 0xFF, (vel >> 8) & 0xFF, 0, 0, 0, 0, 0, 0].map(b => b.toString(16).padStart(2,'0')).join(' ');
     log += `${t.toFixed(4)} 1 181 Rx d 8 ${vBytes}\n`;

     // Battery (occasional)
     if (i % 10 === 0) {
        log += `${t.toFixed(4)} 1 100 Rx d 8 E0 01 0A 00 1E 00 00 00\n`;
     }
     
     // TMU (occasional) heating up
     if (i % 10 === 0) {
        const temp = 40 + (i / 5); // Rise to 80C
        log += `${t.toFixed(4)} 1 300 Rx d 8 ${Math.floor(temp).toString(16)} 30 00 00 00 00 00 00\n`;
     }
  }
  return log;
};


/**
 * ==========================================
 * HELPER: PACKET INSPECTOR COMPONENT
 * ==========================================
 */
interface PacketInspectorProps {
  frame: CanFrame;
  onClose: () => void;
}

const PacketInspector = ({ frame, onClose }: PacketInspectorProps) => {
  const binaryId = frame.id.toString(2).padStart(11, '0');
  
  // Specific decoding logic for the educational explanation
  const renderMath = () => {
    // Velocity (ID 0x181)
    if (frame.id === 0x180 + ROVER_NODE_ID) {
      const val = frame.data[0] | (frame.data[1] << 8); // Little Endian reconstruct
      // Handle signed 16-bit
      const signedVal = val > 32767 ? val - 65536 : val;
      
      return (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-500 uppercase">Velocity Decoder</p>
          <div className="p-3 bg-slate-50 rounded border border-slate-200 font-mono text-xs">
            <div className="flex justify-between border-b border-slate-200 pb-2 mb-2">
              <span>Byte 0 (Low):</span>
              <span className="font-bold text-blue-600">0x{frame.data[0].toString(16).toUpperCase().padStart(2, '0')}</span>
            </div>
            <div className="flex justify-between border-b border-slate-200 pb-2 mb-2">
              <span>Byte 1 (High):</span>
              <span className="font-bold text-blue-600">0x{frame.data[1].toString(16).toUpperCase().padStart(2, '0')}</span>
            </div>
            <div className="mt-2 text-slate-600">
              <span className="text-slate-400">Formula:</span> Low + (High {"<<"} 8)
            </div>
            <div className="mt-1 font-bold text-slate-800">
              Result: {signedVal} mm/s
            </div>
          </div>
        </div>
      );
    }

    // Battery (ID 0x100)
    if (frame.id === 0x100) {
      const voltRaw = frame.data[0] | (frame.data[1] << 8);
      const currRaw = frame.data[2] | (frame.data[3] << 8);
      
      return (
        <div className="space-y-4">
           {/* Voltage Section */}
           <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-500 uppercase">Voltage Decoder</p>
            <div className="p-2 bg-slate-50 rounded border border-slate-200 font-mono text-xs">
              <div>Bytes [0-1]: <span className="text-blue-600">0x{frame.data[1].toString(16).padStart(2, '0')}{frame.data[0].toString(16).padStart(2, '0')}</span></div>
              <div className="text-slate-500">Decimal: {voltRaw}</div>
              <div className="font-bold text-slate-800 mt-1">Scale / 10 = {(voltRaw / 10).toFixed(1)} V</div>
            </div>
           </div>
           
           {/* Current Section */}
           <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-500 uppercase">Current Decoder</p>
            <div className="p-2 bg-slate-50 rounded border border-slate-200 font-mono text-xs">
              <div>Bytes [2-3]: <span className="text-orange-600">0x{frame.data[3].toString(16).padStart(2, '0')}{frame.data[2].toString(16).padStart(2, '0')}</span></div>
              <div className="text-slate-500">Decimal: {currRaw}</div>
              <div className="font-bold text-slate-800 mt-1">Scale / 10 = {(currRaw / 10).toFixed(1)} A</div>
            </div>
           </div>
        </div>
      );
    }

    // TMU Sensor (ID 0x300)
    if (frame.id === TMU_NODE_ID) {
      const motorTemp = frame.data[0];
      const pcbTemp = frame.data[1];
      const fanSpeed = frame.data[2];

      return (
        <div className="space-y-4">
          <p className="text-xs font-semibold text-slate-500 uppercase">Thermal Sensor Decoder</p>
          <div className="p-3 bg-slate-50 rounded border border-slate-200 font-mono text-xs space-y-3">
             <div className="flex justify-between items-center border-b border-slate-200 pb-2">
                <span className="text-slate-500">Byte 0 (Motor):</span>
                <span className="font-bold text-red-600">{motorTemp}°C</span>
             </div>
             <div className="flex justify-between items-center border-b border-slate-200 pb-2">
                <span className="text-slate-500">Byte 1 (PCB):</span>
                <span className="font-bold text-blue-600">{pcbTemp}°C</span>
             </div>
             <div className="flex justify-between items-center">
                <span className="text-slate-500">Byte 2 (Fan PWM):</span>
                <span className="font-bold text-slate-700">{fanSpeed} <span className="text-[10px] text-slate-400 font-normal">/ 255</span></span>
             </div>
          </div>
          <div className="p-2 bg-yellow-50 border border-yellow-100 rounded text-[10px] text-yellow-800">
             <Info className="w-3 h-3 inline mr-1"/>
             Note: Direct 8-bit integer mapping. No scaling factor applied.
          </div>
        </div>
      );
    }

    // Generic
    return (
      <div className="p-3 bg-slate-50 rounded border border-slate-200 text-xs text-slate-500 italic">
        No specific formula available for this packet type. Standard raw hex display applies.
      </div>
    );
  };

  return (
    <div className="h-full flex flex-col bg-white border-l border-slate-200 shadow-xl w-80 z-20 transition-all">
       {/* Header */}
       <div className="p-4 border-b border-slate-100 flex justify-between items-start bg-slate-50">
          <div>
            <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
              <Search className="w-4 h-4 text-blue-500"/>
              Packet X-Ray
            </h3>
            <span className="text-xs text-slate-500 font-mono">ID: 0x{frame.id.toString(16).toUpperCase().padStart(3, '0')}</span>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600">
            <X className="w-5 h-5" />
          </button>
       </div>

       {/* Content */}
       <div className="flex-1 overflow-y-auto p-4 space-y-6">
          
          {/* Priority Visualizer */}
          <div className="space-y-2">
             <div className="flex items-center justify-between">
               <span className="text-xs font-semibold text-slate-500 uppercase flex items-center gap-1"><Binary className="w-3 h-3"/> Bus Arbitration</span>
               <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded border border-blue-200">11-Bit ID</span>
             </div>
             <div className="p-3 bg-slate-800 rounded-lg text-center">
                <div className="font-mono text-xl tracking-widest text-white">
                  {binaryId.slice(0, 4)} <span className="text-blue-400">{binaryId.slice(4)}</span>
                </div>
                <div className="text-[10px] text-slate-400 mt-2 flex justify-between px-2">
                   <span>MSB (Most Significant)</span>
                   <span>LSB</span>
                </div>
             </div>
             <p className="text-[10px] text-slate-500 leading-tight">
               <span className="font-bold text-slate-700">Did you know?</span> In CAN, a logic '0' is dominant. Lower ID values (more zeros at the start) physically overwrite higher IDs on the wire, ensuring priority.
             </p>
          </div>

          <hr className="border-slate-100" />

          {/* Data Payload */}
          <div className="space-y-2">
            <span className="text-xs font-semibold text-slate-500 uppercase">Raw Data Payload</span>
            <div className="grid grid-cols-4 gap-2">
              {frame.data.map((byte, i) => (
                <div key={i} className="flex flex-col items-center p-2 bg-slate-50 border border-slate-200 rounded">
                  <span className="text-[10px] text-slate-400 mb-1">B{i}</span>
                  <span className="font-mono font-bold text-slate-700">
                    {byte.toString(16).toUpperCase().padStart(2, '0')}
                  </span>
                </div>
              ))}
              {frame.data.length === 0 && <span className="text-xs text-slate-400 col-span-4 italic text-center py-2">Remote Frame (No Data)</span>}
            </div>
          </div>

          <hr className="border-slate-100" />

          {/* Math Engine */}
          {renderMath()}

       </div>
    </div>
  );
};

/**
 * ==========================================
 * MAIN APPLICATION COMPONENT
 * ==========================================
 */
export default function App() {
  const [activeTab, setActiveTab] = useState(0);
  
  // -- REPLAY STATE --
  const [isReplayMode, setIsReplayMode] = useState(false);
  const [replayData, setReplayData] = useState<ParsedLogFrame[]>([]);
  const [replayTime, setReplayTime] = useState(0);
  const [replayDuration, setReplayDuration] = useState(0);
  const [isPlayingReplay, setIsPlayingReplay] = useState(false);
  const [replayFilename, setReplayFilename] = useState<string | null>(null);

  // -- UI STATE --
  const [uiState, setUiState] = useState({
    x: 150,
    velocity: 0,
    batteryVoltage: 48.2,
    currentDraw: 1.2,
    motorTemp: 40,
    pcbTemp: 45,
    nmtState: 'OPERATIONAL',
    tec: 0,
    busState: 'ERROR_ACTIVE' as CanBusState,
    faults: {
      encoderLost: false,
      heartbeatLost: false,
      busShort: false
    }
  });

  const [toast, setToast] = useState<{msg: string, type: 'success' | 'error'} | null>(null);

  // -- CAN LOG STATE --
  const [canLog, setCanLog] = useState<CanFrame[]>([]);
  const [selectedFrame, setSelectedFrame] = useState<CanFrame | null>(null);
  const [isLogPaused, setIsLogPaused] = useState(false);
  const isLogPausedRef = useRef(false);
  
  // -- SDO FORM STATE --
  const [sdoIndex, setSdoIndex] = useState('60FF');
  const [sdoSub, setSdoSub] = useState('00');
  const [sdoValue, setSdoValue] = useState('200');

  // -- CHART HISTORY --
  // Storing recent history for charts. 100 points max.
  const [history, setHistory] = useState<{current: number[], motor: number[], pcb: number[]}>({
    current: new Array(100).fill(1),
    motor: new Array(100).fill(40),
    pcb: new Array(100).fill(45)
  });

  // -- PHYSICS ENGINE REFS --
  const physics = useRef({
    x: 150,
    velocity: 0,
    targetVelocity: 0, // Instantaneous target
    movingDirection: 0, // -1 (Left/A), 0 (Stop), 1 (Right/B)
    batteryVoltage: 48.2,
    currentDraw: 1.2,
    // Thermal Physics
    tmu: {
      motorTemp: 40.0,
      pcbTemp: 45.0,
      fanSpeed: 0
    },
    // CAN Error Confinement
    tec: 0, // Transmit Error Counter
    startTime: Date.now(),
    lastHeartbeatTime: Date.now(),
    faults: {
      encoderLost: false,
      heartbeatLost: false,
      busShort: false
    },
    // Object Dictionary Simulation
    od: {
      0x60FF: 50,  // Target Velocity Limit
      0x1017: 1000, // Producer Heartbeat Time (ms)
      0x6060: 1     // Mode of Operation
    } as Record<number, number>
  });

  const frameCounter = useRef(0);

  // -- REPLAY HANDLERS --
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      const parsed = parseAscLog(content);
      if (parsed.length > 0) {
        setReplayData(parsed);
        setReplayDuration(parsed[parsed.length - 1].time);
        setReplayTime(0);
        setReplayFilename(file.name);
        setIsReplayMode(true);
        setIsPlayingReplay(false);
        setToast({ msg: `Loaded ${parsed.length} frames from ${file.name}`, type: 'success' });
        setTimeout(() => setToast(null), 3000);
      } else {
        setToast({ msg: "Failed to parse log file. Ensure format is Vector ASCII.", type: 'error' });
        setTimeout(() => setToast(null), 3000);
      }
    };
    reader.readAsText(file);
  };

  const loadDemoLog = () => {
    const content = generateDemoLog();
    const parsed = parseAscLog(content);
    setReplayData(parsed);
    setReplayDuration(parsed[parsed.length - 1].time);
    setReplayTime(0);
    setReplayFilename("demo_capture.asc");
    setIsReplayMode(true);
    setIsPlayingReplay(true);
  };

  const exitReplay = () => {
    setIsReplayMode(false);
    setIsPlayingReplay(false);
    setReplayFilename(null);
  };

  /**
   * ==========================================
   * MONOLITHIC SIMULATION LOOP
   * ==========================================
   */
  useEffect(() => {
    const interval = setInterval(() => {
      // -----------------------------
      // 1. REPLAY MODE LOGIC
      // -----------------------------
      if (isReplayMode) {
         if (isPlayingReplay) {
            setReplayTime(prev => {
                const next = prev + 0.05;
                if (next >= replayDuration) {
                    setIsPlayingReplay(false);
                    return replayDuration;
                }
                return next;
            });
         }
         
         // In replay mode, we derive the UI state from the parsed log
         // We find the LAST known value for each interesting ID up to the current timestamp
         
         let vel = 0;
         let batt = 48.0;
         let curr = 1.0;
         let mTemp = 40;
         let pTemp = 45;
         
         // Filter frames up to current replayTime
         // Note: For performance on large logs, we should assume sorted and binary search, 
         // but for this demo linear scan on 50ms interval is acceptable for <10k lines
         let relevantFrames = [];
         
         // Optimization: We only need to iterate if the time changed
         // But here we do it every tick to keep sync simple
         
         for (const f of replayData) {
            if (f.time > replayTime) break; 
            
            // Reconstruct State
            if (f.id === 0x181) {
                // Velocity
                const vRaw = f.data[0] | (f.data[1] << 8);
                vel = vRaw > 32767 ? vRaw - 65536 : vRaw;
            }
            if (f.id === 0x100) {
                // Battery
                const vRaw = f.data[0] | (f.data[1] << 8);
                const cRaw = f.data[2] | (f.data[3] << 8);
                batt = vRaw / 10.0;
                curr = cRaw / 10.0;
            }
            if (f.id === 0x300) {
                // TMU
                mTemp = f.data[0];
                pTemp = f.data[1];
            }
            
            // Collect frames for the monitor window (e.g. last 1 second)
            if (f.time > replayTime - 1.0) {
               relevantFrames.push(f);
            }
         }

         // Update Replay Physics Visualization
         const derivedState = {
             x: 150 + (vel * 0.1), // Simple visual movement mapping
             velocity: vel,
             batteryVoltage: batt,
             currentDraw: curr,
             motorTemp: mTemp,
             pcbTemp: pTemp,
             nmtState: 'REPLAY',
             tec: 0,
             busState: 'ERROR_ACTIVE',
             faults: { encoderLost: false, heartbeatLost: false, busShort: false }
         };
         
         setUiState(prev => ({...prev, ...derivedState}));
         
         // Update Log View (Last 50 frames)
         const logView: CanFrame[] = relevantFrames.slice(-50).reverse().map(f => {
             let type: CanFrameType = 'PDO';
             if (f.id === 0x000) type = 'NMT';
             if (f.id === 0x080 + ROVER_NODE_ID) type = 'EMCY';
             if (f.id >= 0x600) type = 'SDO';
             if (f.id === 0x300) type = 'SENSOR';
             
             return {
                 id: f.id,
                 dlc: f.dlc,
                 data: f.data,
                 type: type,
                 description: 'Replay Data',
                 timestamp: f.time.toFixed(4)
             }
         });
         setCanLog(logView);

         return; // SKIP SIMULATION LOGIC
      }


      // -----------------------------
      // 2. LIVE SIMULATION LOGIC
      // -----------------------------
      const p = physics.current;
      const now = Date.now();
      const dt = 0.05; // 50ms delta time
      
      frameCounter.current++;
      const tick = frameCounter.current;
      
      // --- DETERMINE BUS STATE ---
      let busState: CanBusState = 'ERROR_ACTIVE';
      if (p.tec > 255) busState = 'BUS_OFF';
      else if (p.tec > 127) busState = 'ERROR_PASSIVE';

      // --- PHYSICS UPDATE ---
      const maxSpeed = p.od[0x60FF] || 0;
      
      if (busState === 'BUS_OFF') {
          p.targetVelocity = 0;
      } else {
          if (p.movingDirection !== 0) {
              p.targetVelocity = p.movingDirection * maxSpeed;
          } else {
              p.targetVelocity = 0;
          }
      }

      if (p.faults.encoderLost) {
        p.targetVelocity = 0;
        p.velocity = 0; 
      }

      const accel = 300; 
      if (p.velocity < p.targetVelocity) {
        p.velocity = Math.min(p.velocity + accel * dt, p.targetVelocity);
      } else if (p.velocity > p.targetVelocity) {
        p.velocity = Math.max(p.velocity - accel * dt, p.targetVelocity);
      }

      p.x += p.velocity * dt * 0.1;
      if (p.x > 700) { p.x = 700; p.velocity = 0; p.targetVelocity = 0; p.movingDirection = 0; }
      if (p.x < 50) { p.x = 50; p.velocity = 0; p.targetVelocity = 0; p.movingDirection = 0; }

      const isMoving = Math.abs(p.velocity) > 5;
      if (isMoving) {
        p.currentDraw = 12.0 + (Math.random() * 3.0);
      } else {
        p.currentDraw = 1.0 + (Math.random() * 0.5);
      }
      p.batteryVoltage = 48.2 - (p.currentDraw * 0.05) - ((now - p.startTime) * 0.000001);

      if (isMoving) {
        p.tmu.motorTemp = Math.min(p.tmu.motorTemp + 0.05, 95);
      } else {
        p.tmu.motorTemp = Math.max(p.tmu.motorTemp - 0.03, 35);
      }
      p.tmu.pcbTemp = 48 + Math.sin(now / 2000) * 2 + (Math.random() - 0.5);
      if (p.tmu.motorTemp > 60) p.tmu.fanSpeed = 255;
      else if (p.tmu.motorTemp < 50) p.tmu.fanSpeed = 0;


      // --- CAN FRAME GENERATION ---
      const newFrames: CanFrame[] = [];
      const timestamp = ((now - p.startTime) / 1000).toFixed(3);

      if (busState !== 'BUS_OFF') {
          if (tick % 10 === 0 && p.tec > 0) {
              p.tec = Math.max(0, p.tec - 1);
          }

          if (tick % 2 === 0 && !p.faults.busShort) {
            const vel = Math.round(p.velocity);
            const velBytes = [
              vel & 0xFF, (vel >> 8) & 0xFF, (vel >> 16) & 0xFF, (vel >> 24) & 0xFF
            ];
            newFrames.push({
              id: 0x180 + ROVER_NODE_ID,
              dlc: 8,
              data: [...velBytes, 0x00, 0x00, 0x00, 0x00],
              type: 'PDO',
              description: `Motor 1 Velocity: ${vel} mm/s`,
              timestamp
            });
          }

          if (tick % 10 === 0 && !p.faults.busShort) {
            const v = Math.round(p.batteryVoltage * 10);
            const c = Math.round(p.currentDraw * 10);
            newFrames.push({
              id: 0x100,
              dlc: 8,
              data: [v & 0xFF, (v >> 8) & 0xFF, c & 0xFF, (c >> 8) & 0xFF, 0x1E, 0x00, 0x00, 0x00],
              type: 'PDO',
              description: `Battery: ${p.batteryVoltage.toFixed(1)}V | ${p.currentDraw.toFixed(1)}A`,
              timestamp
            });
          }

          const hbInterval = p.od[0x1017] || 1000;
          if (now - p.lastHeartbeatTime >= hbInterval && !p.faults.heartbeatLost) {
             newFrames.push({
              id: 0x700 + ROVER_NODE_ID,
              dlc: 1,
              data: [0x05],
              type: 'NMT',
              description: `NMT Heartbeat (${hbInterval}ms)`,
              timestamp
            });
            p.lastHeartbeatTime = now;
          }

          if (tick % 10 === 0 && !p.faults.busShort) {
             newFrames.push({
               id: TMU_NODE_ID,
               dlc: 8,
               data: [
                 Math.round(p.tmu.motorTemp), 
                 Math.round(p.tmu.pcbTemp), 
                 p.tmu.fanSpeed, 
                 0, 0, 0, 0, 0
               ],
               type: 'SENSOR',
               description: `TMU: Motor ${Math.round(p.tmu.motorTemp)}°C | PCB ${Math.round(p.tmu.pcbTemp)}°C`,
               timestamp
             });
          }

          if (p.faults.encoderLost && tick % 5 === 0) {
             newFrames.push({
               id: 0x080 + ROVER_NODE_ID,
               dlc: 8,
               data: [0xFF, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
               type: 'EMCY',
               description: 'EMERGENCY: ENCODER FAIL',
               timestamp
             });
          }
      }

      if (p.faults.busShort && Math.random() > 0.5) {
         newFrames.push({
           id: 0x000,
           dlc: 0,
           data: [],
           type: 'ERR',
           description: 'BUS ERROR: DOMINANT STUCK',
           timestamp
         });
      }

      // --- STATE UPDATES ---
      if (newFrames.length > 0 && !isLogPausedRef.current) {
        setCanLog(prevLogs => {
           return [...newFrames.reverse(), ...prevLogs].slice(0, 50);
        });
      }

      setUiState({
        x: p.x,
        velocity: p.velocity,
        batteryVoltage: p.batteryVoltage,
        currentDraw: p.currentDraw,
        motorTemp: p.tmu.motorTemp,
        pcbTemp: p.tmu.pcbTemp,
        nmtState: 'OPERATIONAL',
        tec: p.tec,
        busState: busState,
        faults: { ...p.faults }
      });

      setHistory(prev => ({
        current: [...prev.current.slice(1), p.currentDraw],
        motor: [...prev.motor.slice(1), p.tmu.motorTemp],
        pcb: [...prev.pcb.slice(1), p.tmu.pcbTemp]
      }));

    }, 50); 

    return () => clearInterval(interval);
  }, [isReplayMode, isPlayingReplay, replayData, replayTime, replayDuration]); // Added dependencies for replay logic

  // --- ACTIONS ---

  const setTarget = (station: 'A' | 'B') => {
     if (isReplayMode) return; // Disable controls in replay
     if (physics.current.faults.encoderLost) return;
     if (physics.current.tec > 255) return; 
     
     if (station === 'A') physics.current.movingDirection = -1;
     if (station === 'B') physics.current.movingDirection = 1;

     if (!isLogPausedRef.current) {
        const cmdFrame: CanFrame = {
          id: 0x200 + ROVER_NODE_ID,
          dlc: 4,
          data: [0x0F, 0x00, station === 'B' ? 0xC8 : 0x38, 0x00],
          type: 'PDO',
          description: `CMD: Move to Station ${station}`,
          timestamp: ((Date.now() - physics.current.startTime)/1000).toFixed(3)
        };
        setCanLog(prev => [cmdFrame, ...prev].slice(0, 50));
     }
  };

  const handleSdoWrite = () => {
    if (isReplayMode) return;
    const idx = parseInt(sdoIndex, 16);
    const sub = parseInt(sdoSub, 16);
    const val = parseInt(sdoValue, 10);
    const p = physics.current;

    // Simulate SDO Traffic
    if (!isNaN(idx) && !isNaN(val)) {
        
        // Update Physics OD
        p.od[idx] = val;

        // Show Toast
        setToast({ msg: `Successfully wrote value ${val} to Index 0x${sdoIndex}`, type: 'success' });
        setTimeout(() => setToast(null), 3000);

        // Generate CAN Frames (Request & Response)
        if (!isLogPausedRef.current) {
            const timestamp = ((Date.now() - p.startTime)/1000).toFixed(3);
            
            // Client -> Server (Write Request)
            const reqBytes = [
                0x23, // Command: Write 4 Bytes
                idx & 0xFF, (idx >> 8) & 0xFF,
                sub,
                val & 0xFF, (val >> 8) & 0xFF, (val >> 16) & 0xFF, (val >> 24) & 0xFF
            ];

            const reqFrame: CanFrame = {
                id: 0x600 + ROVER_NODE_ID,
                dlc: 8,
                data: reqBytes,
                type: 'SDO',
                description: `SDO WRITE REQ: Idx 0x${sdoIndex} = ${val}`,
                timestamp
            };

            // Server -> Client (Write Confirmation)
            const resBytes = [
                0x60, // Command: Write Success
                idx & 0xFF, (idx >> 8) & 0xFF,
                sub,
                0x00, 0x00, 0x00, 0x00
            ];

            const resFrame: CanFrame = {
                id: 0x580 + ROVER_NODE_ID,
                dlc: 8,
                data: resBytes,
                type: 'SDO',
                description: `SDO WRITE SUCCESS`,
                timestamp
            };

            setCanLog(prev => [resFrame, reqFrame, ...prev].slice(0, 50));
        }
    } else {
        setToast({ msg: `Invalid Hex/Decimal Input`, type: 'error' });
        setTimeout(() => setToast(null), 3000);
    }
  };

  const handleSdoRead = () => {
    if (isReplayMode) return;
    const idx = parseInt(sdoIndex, 16);
    const sub = parseInt(sdoSub, 16);
    const p = physics.current;

    if (!isNaN(idx)) {
        const val = p.od[idx] !== undefined ? p.od[idx] : 0;
        setSdoValue(val.toString());
        
        setToast({ msg: `Read value ${val} from Index 0x${sdoIndex}`, type: 'success' });
        setTimeout(() => setToast(null), 3000);

        if (!isLogPausedRef.current) {
            const timestamp = ((Date.now() - p.startTime)/1000).toFixed(3);
            
            // Request (Upload)
            const reqFrame: CanFrame = {
                id: 0x600 + ROVER_NODE_ID,
                dlc: 8,
                data: [0x40, idx & 0xFF, (idx >> 8) & 0xFF, sub, 0, 0, 0, 0],
                type: 'SDO',
                description: `SDO READ REQ: Idx 0x${sdoIndex}`,
                timestamp
            };

            // Response
            const resFrame: CanFrame = {
                id: 0x580 + ROVER_NODE_ID,
                dlc: 8,
                data: [0x43, idx & 0xFF, (idx >> 8) & 0xFF, sub, val & 0xFF, (val >> 8) & 0xFF, (val >> 8) & 0xFF, (val >> 24) & 0xFF], // Note: Simplified 8 bit logic for display, should be 32
                type: 'SDO',
                description: `SDO READ RES: ${val}`,
                timestamp
            };
            setCanLog(prev => [resFrame, reqFrame, ...prev].slice(0, 50));
        }
    }
  };

  const toggleFault = (fault: keyof typeof uiState.faults) => {
    if (isReplayMode) return;
    physics.current.faults[fault] = !physics.current.faults[fault];
    
    if (physics.current.faults[fault] && !isLogPausedRef.current) {
       const errFrame: CanFrame = {
         id: 0x000,
         dlc: 0,
         data: [],
         type: 'ERR',
         description: `FAULT INJECTED: ${fault.toUpperCase()}`,
         timestamp: ((Date.now() - physics.current.startTime)/1000).toFixed(3)
       };
       setCanLog(prev => [errFrame, ...prev].slice(0, 50));
    }
  };

  const updateTec = (delta: number) => {
    if (isReplayMode) return;
    physics.current.tec = Math.max(0, physics.current.tec + delta);
    
    // If resetting bus off
    if (delta === -999) physics.current.tec = 0;
  }

  const togglePause = () => {
    const newState = !isLogPaused;
    setIsLogPaused(newState);
    isLogPausedRef.current = newState; // Sync ref for the interval
  };

  /**
   * ==========================================
   * RENDER HELPERS
   * ==========================================
   */
  const renderTabContent = () => {
    switch (activeTab) {
      case 0: // Virtual Warehouse
        return (
          <div className="relative w-full h-full bg-slate-100 rounded-xl border border-slate-200 overflow-hidden shadow-inner">
             <div className="absolute inset-0" style={{ 
               backgroundImage: 'linear-gradient(#cbd5e1 1px, transparent 1px), linear-gradient(90deg, #cbd5e1 1px, transparent 1px)',
               backgroundSize: '50px 50px' 
             }}></div>

             {/* Bus Off Overlay */}
             {uiState.busState === 'BUS_OFF' && !isReplayMode && (
               <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-[2px] z-30 flex items-center justify-center">
                  <div className="bg-white p-6 rounded-2xl shadow-2xl flex flex-col items-center animate-bounce">
                     <WifiOff className="w-16 h-16 text-red-500 mb-4" />
                     <h2 className="text-2xl font-bold text-slate-800">BUS OFF STATE</h2>
                     <p className="text-slate-500 text-center max-w-xs mt-2">Node is physically disconnected due to excessive errors (TEC &gt; 255).</p>
                  </div>
               </div>
             )}

             <div className="absolute top-1/2 left-10 transform -translate-y-1/2 flex flex-col items-center">
               <div className="w-24 h-24 border-4 border-slate-300 bg-slate-200 rounded-lg flex items-center justify-center text-slate-400 font-bold text-2xl">A</div>
               <span className="mt-2 text-slate-500 font-semibold">Station A</span>
             </div>
             <div className="absolute top-1/2 right-10 transform -translate-y-1/2 flex flex-col items-center">
               <div className="w-24 h-24 border-4 border-slate-300 bg-slate-200 rounded-lg flex items-center justify-center text-slate-400 font-bold text-2xl">B</div>
               <span className="mt-2 text-slate-500 font-semibold">Station B</span>
             </div>

             <div className="absolute top-1/2 transform -translate-y-1/2 transition-transform duration-75 shadow-xl"
               style={{ left: `${uiState.x}px`, width: '100px', height: '80px' }}>
               <div className={`w-full h-full rounded-xl flex flex-col items-center justify-center relative border-2 ${uiState.faults.encoderLost ? 'bg-red-100 border-red-500' : 'bg-white border-blue-500'}`}>
                 <div className="w-full h-2 bg-blue-500 absolute top-0 left-0 rounded-t-lg opacity-50"></div>
                 <span className="font-bold text-slate-700">ROVER-01</span>
                 <span className="text-xs text-slate-500">{uiState.velocity.toFixed(0)} mm/s</span>
                 <div className={`absolute top-2 right-2 w-3 h-3 rounded-full ${uiState.nmtState === 'OPERATIONAL' ? 'bg-green-500 animate-pulse' : 'bg-yellow-500'}`}></div>
               </div>
               <div className="absolute -top-2 left-2 w-6 h-2 bg-slate-800 rounded"></div>
               <div className="absolute -top-2 right-2 w-6 h-2 bg-slate-800 rounded"></div>
               <div className="absolute -bottom-2 left-2 w-6 h-2 bg-slate-800 rounded"></div>
               <div className="absolute -bottom-2 right-2 w-6 h-2 bg-slate-800 rounded"></div>
             </div>

             <div className="absolute bottom-6 left-1/2 transform -translate-x-1/2 bg-white/90 backdrop-blur px-6 py-4 rounded-full shadow-lg border border-slate-200 flex gap-4">
                <button onClick={() => setTarget('A')} className={`px-6 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-full font-medium transition-colors flex items-center gap-2 ${uiState.faults.encoderLost || uiState.busState === 'BUS_OFF' || isReplayMode ? 'opacity-50 cursor-not-allowed' : ''}`} disabled={uiState.faults.encoderLost || uiState.busState === 'BUS_OFF' || isReplayMode}>
                  <ArrowRight className="rotate-180 w-4 h-4" /> Go to A
                </button>
                <div className="w-px bg-slate-300"></div>
                <button onClick={() => setTarget('B')} className={`px-6 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-full font-medium transition-colors flex items-center gap-2 ${uiState.faults.encoderLost || uiState.busState === 'BUS_OFF' || isReplayMode ? 'opacity-50 cursor-not-allowed' : ''}`} disabled={uiState.faults.encoderLost || uiState.busState === 'BUS_OFF' || isReplayMode}>
                  Go to B <ArrowRight className="w-4 h-4" />
                </button>
             </div>
          </div>
        );

      case 1: // Mission Control
        return (
          <div className="grid grid-cols-2 grid-rows-2 gap-6 h-full">
            {/* 1. Drive Telemetry */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 flex flex-col justify-around">
              <h3 className="text-lg font-semibold text-slate-800 flex items-center gap-2">
                <Activity className="w-5 h-5 text-blue-500" /> Drive Telemetry
              </h3>
              <div className="flex justify-center gap-8">
                <Gauge value={Math.abs(uiState.velocity)} min={0} max={250} label="Velocity" unit="mm/s" color="stroke-blue-500" />
                <Gauge value={uiState.batteryVoltage} min={40} max={52} label="Battery" unit="VDC" color="stroke-green-500" />
              </div>
              <div className="mt-4 grid grid-cols-2 gap-4">
                 <div className="p-3 bg-slate-50 rounded-lg border border-slate-100 flex items-center justify-between">
                    <span className="text-xs text-slate-500 font-medium">NMT State</span>
                    <span className={`text-xs font-bold px-2 py-1 rounded ${uiState.nmtState === 'OPERATIONAL' ? 'bg-green-100 text-green-700' : isReplayMode ? 'bg-blue-100 text-blue-700' : 'bg-yellow-100 text-yellow-700'}`}>{uiState.nmtState}</span>
                 </div>
                 <div className="p-3 bg-slate-50 rounded-lg border border-slate-100 flex items-center justify-between">
                    <span className="text-xs text-slate-500 font-medium">Safety Loop</span>
                    <span className={`text-xs font-bold px-2 py-1 rounded ${uiState.faults.encoderLost ? 'bg-red-100 text-red-700 animate-pulse' : 'bg-green-100 text-green-700'}`}>{uiState.faults.encoderLost ? 'BROKEN' : 'ACTIVE'}</span>
                 </div>
              </div>
            </div>

            {/* 2. Power Graph */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 flex flex-col">
              <h3 className="text-lg font-semibold text-slate-800 flex items-center gap-2 mb-4">
                <Zap className="w-5 h-5 text-orange-500" /> Power Consumption
              </h3>
              <div className="flex-1 bg-slate-50 rounded border border-slate-100 relative overflow-hidden p-2">
                 <LiveChart data={history.current} color="#f97316" />
              </div>
              <div className="mt-2 text-right">
                <span className="text-2xl font-bold text-slate-700">{uiState.currentDraw.toFixed(2)}</span>
                <span className="text-sm text-slate-500 ml-1">Amps</span>
              </div>
            </div>

            {/* 3. Thermal Monitor (NEW) */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 flex flex-col justify-around">
               <h3 className="text-lg font-semibold text-slate-800 flex items-center gap-2">
                 <Thermometer className="w-5 h-5 text-red-500" /> Thermal Management
               </h3>
               <div className="flex justify-center gap-8">
                 <div className="relative">
                   <Gauge 
                      value={uiState.motorTemp} 
                      min={20} max={100} 
                      label="Motor Temp" 
                      unit="°C" 
                      color={uiState.motorTemp > 80 ? "stroke-red-500" : "stroke-rose-500"} 
                   />
                   {uiState.motorTemp > 80 && (
                     <div className="absolute top-0 right-0 animate-bounce">
                       <AlertTriangle className="w-6 h-6 text-red-500 fill-red-100"/>
                     </div>
                   )}
                 </div>
                 <Gauge value={uiState.pcbTemp} min={20} max={100} label="PCB Temp" unit="°C" color="stroke-sky-500" />
               </div>
               <div className="mt-2 flex items-center justify-center gap-2">
                   <div className={`flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold border ${uiState.motorTemp > 60 ? 'bg-blue-100 text-blue-700 border-blue-200' : 'bg-slate-100 text-slate-400 border-slate-200'}`}>
                      <Fan className={`w-3 h-3 ${uiState.motorTemp > 60 ? 'animate-spin' : ''}`} />
                      {uiState.motorTemp > 60 ? 'FAN: HIGH (100%)' : 'FAN: IDLE (0%)'}
                   </div>
               </div>
            </div>

            {/* 4. Thermal Graph (NEW) */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 flex flex-col">
              <h3 className="text-lg font-semibold text-slate-800 flex items-center gap-2 mb-4">
                <Activity className="w-5 h-5 text-slate-500" /> Temperature History
              </h3>
              <div className="flex-1 bg-slate-50 rounded border border-slate-100 relative overflow-hidden p-2">
                 <DualLineChart 
                    data1={history.motor} 
                    data2={history.pcb} 
                    color1="#f43f5e" // Rose
                    color2="#0ea5e9" // Sky
                 />
              </div>
              <div className="mt-2 flex justify-end gap-4 text-xs font-bold">
                <span className="flex items-center gap-1 text-rose-500"><div className="w-2 h-2 rounded-full bg-rose-500"></div> Motor</span>
                <span className="flex items-center gap-1 text-sky-500"><div className="w-2 h-2 rounded-full bg-sky-500"></div> PCB</span>
              </div>
            </div>
          </div>
        );

      case 2: // Bus Monitor
        return (
          <div className="h-full bg-white rounded-xl shadow-sm border border-slate-200 flex flex-row overflow-hidden">
            {/* Left Side: Table */}
            <div className="flex-1 flex flex-col min-w-0">
                <div className="p-4 border-b border-slate-100 bg-slate-50 flex justify-between items-center">
                  <div className="flex items-center gap-4">
                    <h3 className="text-lg font-semibold text-slate-800 flex items-center gap-2">
                        <Terminal className="w-5 h-5 text-slate-600" /> CAN Bus Monitor
                    </h3>
                    {/* Play/Pause Control */}
                    <button 
                        onClick={togglePause}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors border ${isLogPaused ? 'bg-yellow-100 text-yellow-700 border-yellow-200' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
                    >
                        {isLogPaused ? <Play className="w-3 h-3 fill-current" /> : <Pause className="w-3 h-3 fill-current" />}
                        {isLogPaused ? "Resume Log" : "Pause Log"}
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    {/* Bus State Badge */}
                    <div className={`text-xs font-bold px-3 py-1 rounded-full border flex items-center gap-2
                      ${uiState.busState === 'ERROR_ACTIVE' ? 'bg-green-100 text-green-700 border-green-200' : ''}
                      ${uiState.busState === 'ERROR_PASSIVE' ? 'bg-orange-100 text-orange-700 border-orange-200 animate-pulse' : ''}
                      ${uiState.busState === 'BUS_OFF' ? 'bg-red-100 text-red-700 border-red-200 animate-pulse' : ''}
                    `}>
                       <ShieldAlert className="w-3 h-3" />
                       {uiState.busState}
                    </div>
                    <span className="text-xs bg-slate-200 text-slate-600 px-2 py-1 rounded-full">Node ID: 0x{ROVER_NODE_ID.toString(16).toUpperCase().padStart(2, '0')}</span>
                  </div>
                </div>
                
                <div className="grid grid-cols-12 gap-2 px-4 py-2 bg-slate-100 text-xs font-semibold text-slate-500 border-b border-slate-200">
                  <div className="col-span-2">Time</div>
                  <div className="col-span-1">Type</div>
                  <div className="col-span-2">ID (Hex)</div>
                  <div className="col-span-1">DLC</div>
                  <div className="col-span-3">Data (Hex)</div>
                  <div className="col-span-3">Decoder</div>
                </div>

                <div className="flex-1 overflow-y-auto scroller font-mono text-xs">
                  {canLog.map((msg, idx) => {
                    // Selection Logic
                    const isSelected = selectedFrame === msg;
                    
                    let bgClass = idx % 2 === 0 ? 'bg-white' : 'bg-slate-50';
                    if (isSelected) bgClass = 'bg-blue-50 ring-1 ring-inset ring-blue-200'; // Highlighting

                    let typeBadge = 'bg-slate-200 text-slate-600';
                    if (msg.type === 'NMT') { typeBadge = 'bg-pink-100 text-pink-700'; }
                    if (msg.type === 'PDO') { typeBadge = 'bg-blue-100 text-blue-700'; }
                    if (msg.type === 'SDO') { typeBadge = 'bg-purple-100 text-purple-700'; }
                    if (msg.type === 'SENSOR') { typeBadge = 'bg-teal-100 text-teal-700'; }
                    if (msg.type === 'EMCY' || msg.type === 'ERR') { typeBadge = 'bg-red-100 text-red-700'; bgClass = isSelected ? 'bg-red-100' : 'bg-red-50'; }

                    return (
                      <div 
                        key={idx} 
                        onClick={() => setSelectedFrame(msg)}
                        className={`grid grid-cols-12 gap-2 px-4 py-2 border-b border-slate-100 items-center cursor-pointer transition-colors ${bgClass} hover:bg-blue-50/50`}
                      >
                        <div className="col-span-2 text-slate-400">{msg.timestamp}s</div>
                        <div className="col-span-1"><span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${typeBadge}`}>{msg.type}</span></div>
                        <div className="col-span-2 font-bold">0x{msg.id.toString(16).toUpperCase().padStart(3, '0')}</div>
                        <div className="col-span-1">{msg.dlc}</div>
                        <div className="col-span-3 flex gap-1">
                          {msg.data.map((b, i) => (
                            <span key={i} className="opacity-80">{b.toString(16).toUpperCase().padStart(2, '0')}</span>
                          ))}
                        </div>
                        <div className="col-span-3 truncate text-slate-500 italic font-medium" title={msg.description}>
                          {msg.description}
                        </div>
                      </div>
                    );
                  })}
                  {canLog.length === 0 && <div className="p-8 text-center text-slate-400">Waiting for bus traffic...</div>}
                </div>
                
                <div className="p-4 bg-yellow-50 border-t border-yellow-100 text-sm text-yellow-800 flex items-start gap-3">
                   <div className="mt-0.5"><Info className="w-5 h-5 text-yellow-600"/></div>
                   <div>
                      <span className="font-bold block text-yellow-900">Teacher's Note: CANopen COB-ID Allocation</span>
                      In the CANopen protocol, Node IDs determine message priority. 
                      <ul className="list-disc list-inside mt-1 space-y-1 text-yellow-800/80">
                         <li><b>0x180 + NodeID (0x181)</b>: TPDO1 (High Priority Data like Velocity).</li>
                         <li><b>0x300 + NodeID</b>: Custom Sensors (User Defined Range).</li>
                         <li><b>0x600 + NodeID (0x601)</b>: SDO Request (Low Priority Config).</li>
                         <li>Lower COB-IDs (like 0x000 NMT) always win arbitration on the bus!</li>
                      </ul>
                   </div>
                </div>
            </div>

            {/* Right Side: Inspector Panel (Conditionally Rendered) */}
            {selectedFrame && <PacketInspector frame={selectedFrame} onClose={() => setSelectedFrame(null)} />}
          </div>
        );

      case 3: // Chaos Monkey
        return (
          <div className="h-full bg-white rounded-xl shadow-sm border border-slate-200 p-8 flex flex-col relative overflow-hidden">
             {/* Background Decoration */}
             <div className="absolute top-0 left-0 w-full h-2 bg-repeat-x z-10" style={{ backgroundImage: 'linear-gradient(45deg, #fbbf24 25%, #f59e0b 25%, #f59e0b 50%, #fbbf24 50%, #fbbf24 75%, #f59e0b 75%, #f59e0b 100%)', backgroundSize: '40px 40px' }}></div>
             
             <div className="text-center mb-8 z-10">
                <h2 className="text-2xl font-bold text-slate-800 flex items-center justify-center gap-3">
                   <Bug className="w-8 h-8 text-red-500" /> Fault Injection Studio
                </h2>
                <p className="text-slate-500 max-w-lg mx-auto mt-2">Simulate real-world hardware failures and observe the ISO 11898 Error Confinement state machine in action.</p>
             </div>
             
             <div className="flex gap-8 h-full z-10">
                {/* Left Column: Physical Faults */}
                <div className="flex-1 space-y-4">
                  <h3 className="font-bold text-slate-400 uppercase text-xs tracking-wider mb-4">Hardware Faults</h3>
                  <button onClick={() => toggleFault('encoderLost')} className={`w-full group relative p-6 rounded-xl border-2 transition-all duration-200 text-left ${uiState.faults.encoderLost ? 'border-red-500 bg-red-50' : 'border-slate-200 hover:border-red-300 hover:bg-slate-50'}`} disabled={isReplayMode}>
                      <div className="flex items-center justify-between mb-2">
                        <Activity className={`w-6 h-6 ${uiState.faults.encoderLost ? 'text-red-600' : 'text-slate-400 group-hover:text-red-500'}`} />
                        {uiState.faults.encoderLost && <span className="text-xs font-bold text-red-600 animate-pulse">ACTIVE</span>}
                      </div>
                      <h4 className="font-bold text-slate-800">Cut Encoder Wire</h4>
                      <p className="text-xs text-slate-500 mt-1">Stops feedback. Causes Stall + EMCY.</p>
                  </button>
                  <button onClick={() => toggleFault('heartbeatLost')} className={`w-full group relative p-6 rounded-xl border-2 transition-all duration-200 text-left ${uiState.faults.heartbeatLost ? 'border-red-500 bg-red-50' : 'border-slate-200 hover:border-red-300 hover:bg-slate-50'}`} disabled={isReplayMode}>
                      <div className="flex items-center justify-between mb-2">
                        {uiState.faults.heartbeatLost ? <WifiOff className="w-6 h-6 text-red-600" /> : <Wifi className="w-6 h-6 text-slate-400 group-hover:text-red-500" />}
                        {uiState.faults.heartbeatLost && <span className="text-xs font-bold text-red-600 animate-pulse">ACTIVE</span>}
                      </div>
                      <h4 className="font-bold text-slate-800">Stop Heartbeat</h4>
                      <p className="text-xs text-slate-500 mt-1">Simulates NMT Guarding Timeout.</p>
                  </button>
                  <button onClick={() => toggleFault('busShort')} className={`w-full group relative p-6 rounded-xl border-2 transition-all duration-200 text-left ${uiState.faults.busShort ? 'border-red-500 bg-red-50' : 'border-slate-200 hover:border-red-300 hover:bg-slate-50'}`} disabled={isReplayMode}>
                      <div className="flex items-center justify-between mb-2">
                        <Zap className={`w-6 h-6 ${uiState.faults.busShort ? 'text-red-600' : 'text-slate-400 group-hover:text-red-500'}`} />
                        {uiState.faults.busShort && <span className="text-xs font-bold text-red-600 animate-pulse">ACTIVE</span>}
                      </div>
                      <h4 className="font-bold text-slate-800">Bus Short Circuit</h4>
                      <p className="text-xs text-slate-500 mt-1">Floods bus with Error Frames.</p>
                  </button>
                </div>

                {/* Right Column: Bus Health (New Feature) */}
                <div className="flex-1 flex flex-col">
                  <h3 className="font-bold text-slate-400 uppercase text-xs tracking-wider mb-4">CAN Bus Health Monitor</h3>
                  <div className="flex-1 bg-slate-50 rounded-xl border border-slate-200 p-6 flex flex-col items-center justify-between">
                     
                     {/* TEC Gauge */}
                     <div className="relative">
                        <Gauge 
                          value={uiState.tec} 
                          min={0} max={300} 
                          label="TEC Counter" 
                          unit="ERR" 
                          color={uiState.tec > 255 ? 'stroke-red-600' : uiState.tec > 127 ? 'stroke-orange-500' : 'stroke-green-500'}
                        />
                        <div className="absolute top-0 right-0">
                           <div className={`w-3 h-3 rounded-full ${uiState.busState === 'ERROR_ACTIVE' ? 'bg-green-500' : 'bg-slate-300'}`}></div>
                        </div>
                     </div>

                     <div className={`text-center px-4 py-2 rounded-lg font-mono font-bold border ${
                       uiState.busState === 'ERROR_ACTIVE' ? 'bg-green-100 text-green-700 border-green-200' :
                       uiState.busState === 'ERROR_PASSIVE' ? 'bg-orange-100 text-orange-700 border-orange-200' :
                       'bg-red-100 text-red-700 border-red-200 animate-bounce'
                     }`}>
                        STATE: {uiState.busState.replace('_', ' ')}
                     </div>

                     <div className="w-full grid grid-cols-2 gap-3 mt-6">
                        <button 
                           onClick={() => updateTec(8)}
                           className={`col-span-1 py-3 bg-red-100 hover:bg-red-200 text-red-700 rounded-lg font-bold text-xs flex items-center justify-center gap-2 transition-colors border border-red-200 ${isReplayMode ? 'opacity-50' : ''}`}
                           disabled={isReplayMode}
                        >
                           <ShieldAlert className="w-4 h-4" /> Inject Bit Error (+8)
                        </button>
                        <button 
                           onClick={() => updateTec(-1)}
                           className={`col-span-1 py-3 bg-green-100 hover:bg-green-200 text-green-700 rounded-lg font-bold text-xs flex items-center justify-center gap-2 transition-colors border border-green-200 ${isReplayMode ? 'opacity-50' : ''}`}
                           disabled={isReplayMode}
                        >
                           <CheckCircle className="w-4 h-4" /> Success Frame (-1)
                        </button>
                        <button 
                           onClick={() => updateTec(-999)}
                           className={`col-span-2 py-3 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg font-bold text-xs flex items-center justify-center gap-2 transition-colors border border-slate-300 ${isReplayMode ? 'opacity-50' : ''}`}
                           disabled={isReplayMode}
                        >
                           <RotateCcw className="w-4 h-4" /> Bus Off Recovery (Reset)
                        </button>
                     </div>

                     <div className="mt-6 text-[10px] text-slate-400 bg-white p-3 rounded border border-slate-100 leading-tight">
                        <strong className="text-slate-600 block mb-1">ISO 11898 Error Confinement:</strong>
                        Nodes count their own transmission errors. If TEC reaches 256, the node must physically disconnect (Bus Off) to prevent jamming the bus.
                     </div>
                  </div>
                </div>
             </div>
          </div>
        );

      case 4: // SDO Config
        return (
          <div className="h-full bg-white rounded-xl shadow-sm border border-slate-200 flex flex-col p-8">
             <div className="mb-6 border-b border-slate-100 pb-4">
               <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
                 <Settings className="w-6 h-6 text-purple-600" /> SDO Configuration Lab
               </h2>
               <p className="text-slate-500 mt-1">Directly read and write firmware parameters using Service Data Objects.</p>
             </div>

             <div className="grid grid-cols-3 gap-8 h-full">
                {/* Simulated Object Dictionary */}
                <div className="col-span-1 bg-slate-50 rounded-xl border border-slate-200 p-6 flex flex-col">
                  <h3 className="font-bold text-slate-700 flex items-center gap-2 mb-4">
                    <Database className="w-4 h-4" /> Device Object Dictionary
                  </h3>
                  <div className="space-y-3">
                     <div className="p-3 bg-white rounded border border-slate-200 shadow-sm flex justify-between items-center">
                        <div>
                          <span className="block text-xs font-mono text-purple-600 font-bold">0x60FF : 00</span>
                          <span className="text-xs text-slate-500">Target Velocity Limit</span>
                        </div>
                        <span className="font-mono font-bold text-slate-800">{physics.current.od[0x60FF]}</span>
                     </div>
                     <div className="p-3 bg-white rounded border border-slate-200 shadow-sm flex justify-between items-center">
                        <div>
                          <span className="block text-xs font-mono text-purple-600 font-bold">0x1017 : 00</span>
                          <span className="text-xs text-slate-500">Producer Heartbeat Time</span>
                        </div>
                        <span className="font-mono font-bold text-slate-800">{physics.current.od[0x1017]} ms</span>
                     </div>
                     <div className="p-3 bg-white rounded border border-slate-200 shadow-sm flex justify-between items-center">
                        <div>
                          <span className="block text-xs font-mono text-purple-600 font-bold">0x6060 : 00</span>
                          <span className="text-xs text-slate-500">Mode of Operation</span>
                        </div>
                        <span className="font-mono font-bold text-slate-800">{physics.current.od[0x6060]}</span>
                     </div>
                  </div>
                  
                  <div className="mt-auto p-4 bg-blue-50 border border-blue-100 rounded-lg">
                    <h4 className="text-xs font-bold text-blue-800 mb-1 flex items-center gap-1"><Info className="w-3 h-3"/> Experiment Idea</h4>
                    <p className="text-xs text-blue-700 leading-relaxed">
                      Try writing <span className="font-mono font-bold">10</span> to Index <span className="font-mono font-bold">60FF</span>. Then try to move the rover in the Map tab. Notice how slow it becomes!
                    </p>
                  </div>
                </div>

                {/* SDO Client Form */}
                <div className="col-span-2 flex flex-col justify-center max-w-lg mx-auto w-full">
                   <div className="bg-white p-8 rounded-xl border border-slate-200 shadow-lg">
                      <h3 className="font-bold text-slate-800 mb-6 flex items-center gap-2 text-lg">
                         <Terminal className="w-5 h-5 text-slate-400"/> SDO Client Interface
                      </h3>
                      
                      <div className="grid grid-cols-2 gap-4 mb-6">
                        <div>
                          <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Index (Hex)</label>
                          <div className="relative">
                             <span className="absolute left-3 top-2.5 text-slate-400 font-mono">0x</span>
                             <input 
                               type="text" 
                               value={sdoIndex}
                               onChange={(e) => setSdoIndex(e.target.value.toUpperCase())}
                               className="w-full pl-8 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-mono text-slate-700"
                               maxLength={4}
                               disabled={isReplayMode}
                             />
                          </div>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Sub-Index (Hex)</label>
                          <div className="relative">
                             <span className="absolute left-3 top-2.5 text-slate-400 font-mono">0x</span>
                             <input 
                               type="text" 
                               value={sdoSub}
                               onChange={(e) => setSdoSub(e.target.value.toUpperCase())}
                               className="w-full pl-8 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-mono text-slate-700"
                               maxLength={2}
                               disabled={isReplayMode}
                             />
                          </div>
                        </div>
                        <div className="col-span-2">
                          <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Value (Decimal)</label>
                          <input 
                               type="number" 
                               value={sdoValue}
                               onChange={(e) => setSdoValue(e.target.value)}
                               className="w-full px-4 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-mono text-slate-700"
                               disabled={isReplayMode}
                             />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-4">
                         <button onClick={handleSdoRead} disabled={isReplayMode} className={`flex items-center justify-center gap-2 py-3 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition-colors ${isReplayMode ? 'opacity-50' : ''}`}>
                            <Download className="w-4 h-4"/> Read SDO
                         </button>
                         <button onClick={handleSdoWrite} disabled={isReplayMode} className={`flex items-center justify-center gap-2 py-3 px-4 bg-purple-600 hover:bg-purple-700 text-white font-bold rounded-lg transition-colors shadow-md hover:shadow-lg ${isReplayMode ? 'opacity-50' : ''}`}>
                            <Upload className="w-4 h-4"/> Write SDO
                         </button>
                      </div>

                      <div className="mt-6 text-xs text-slate-400 text-center">
                        Note: SDOs (ID 0x600+) are lower priority than PDOs (ID 0x180+).
                      </div>
                   </div>
                </div>
             </div>
          </div>
        );

      default: return null;
    }
  };

  return (
    <div className="flex flex-col h-screen max-h-screen bg-slate-50 text-slate-800 font-sans">
      {/* Toast Notification */}
      {toast && (
        <div className={`fixed bottom-6 right-6 px-6 py-3 rounded-lg shadow-lg text-white text-sm font-bold flex items-center gap-3 animate-in fade-in slide-in-from-bottom-4 z-50 ${toast.type === 'success' ? 'bg-green-600' : 'bg-red-600'}`}>
           {toast.type === 'success' ? <CheckCircle className="w-5 h-5"/> : <AlertTriangle className="w-5 h-5"/>}
           {toast.msg}
        </div>
      )}

      <header className="flex-none h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between shadow-sm z-10">
        <div className="flex items-center gap-3">
           <div className="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center text-white"><Cpu className="w-5 h-5" /></div>
           <div><h1 className="font-bold text-lg leading-tight">Rover Digital Twin</h1><p className="text-xs text-slate-500">CANopen Educational Suite v2.0</p></div>
        </div>
        
        {/* REPLAY CONTROLS OR LIVE STATUS */}
        {isReplayMode ? (
          <div className="flex-1 mx-8 flex items-center gap-4 bg-yellow-50 px-4 py-2 rounded-lg border border-yellow-200 animate-in fade-in zoom-in-95">
             <div className="bg-yellow-400 text-yellow-900 text-[10px] font-bold px-2 py-0.5 rounded uppercase flex items-center gap-1">
                <Rewind className="w-3 h-3 fill-current"/> Replaying Log
             </div>
             
             <button onClick={() => setIsPlayingReplay(!isPlayingReplay)} className="w-8 h-8 flex items-center justify-center bg-white border border-yellow-300 rounded-full text-yellow-700 hover:bg-yellow-100">
                {isPlayingReplay ? <Pause className="w-4 h-4 fill-current"/> : <Play className="w-4 h-4 fill-current ml-0.5"/>}
             </button>
             
             <div className="flex-1 flex flex-col justify-center">
                <input 
                  type="range" 
                  min={0} max={replayDuration} step={0.05} 
                  value={replayTime}
                  onChange={(e) => setReplayTime(parseFloat(e.target.value))}
                  className="w-full h-1.5 bg-yellow-200 rounded-lg appearance-none cursor-pointer accent-yellow-600"
                />
                <div className="flex justify-between text-[10px] font-mono text-yellow-800 mt-1">
                   <span>{replayTime.toFixed(2)}s</span>
                   <span>{replayFilename}</span>
                   <span>{replayDuration.toFixed(2)}s</span>
                </div>
             </div>
             
             <button onClick={exitReplay} className="text-yellow-600 hover:text-yellow-800"><X className="w-5 h-5"/></button>
          </div>
        ) : (
          <div className="flex items-center gap-4 text-xs font-medium text-slate-500 bg-slate-50 px-3 py-1.5 rounded-lg border border-slate-100">
             <div className="flex items-center gap-1.5"><div className={`w-2 h-2 rounded-full ${uiState.busState === 'BUS_OFF' ? 'bg-red-500' : 'bg-green-500'}`}></div>CAN BUS A</div>
             <div className="w-px h-3 bg-slate-300"></div>
             <div className="flex items-center gap-1.5"><Battery className="w-3 h-3" />{uiState.batteryVoltage.toFixed(1)}V</div>
             <div className="w-px h-3 bg-slate-300"></div>
             <div className="flex items-center gap-1.5"><Thermometer className="w-3 h-3" />{uiState.motorTemp.toFixed(0)}°C</div>
             
             {/* Log Upload Button */}
             <div className="ml-4 flex items-center gap-2">
                <label className="cursor-pointer hover:text-blue-600 flex items-center gap-1">
                   <Upload className="w-3 h-3" /> Load .ASC
                   <input type="file" accept=".asc,.txt" onChange={handleFileUpload} className="hidden" />
                </label>
                <button onClick={loadDemoLog} className="text-[10px] bg-slate-200 px-2 py-0.5 rounded hover:bg-slate-300">Demo Log</button>
             </div>
          </div>
        )}
      </header>
      <div className="flex-1 flex overflow-hidden">
        <nav className="flex-none w-20 bg-white border-r border-slate-200 flex flex-col items-center py-6 gap-6 z-0">
           <button onClick={() => setActiveTab(0)} className={`p-3 rounded-xl transition-all ${activeTab === 0 ? 'bg-blue-50 text-blue-600 shadow-sm ring-1 ring-blue-100' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-50'}`} title="Map"><Map className="w-6 h-6" /></button>
           <button onClick={() => setActiveTab(1)} className={`p-3 rounded-xl transition-all ${activeTab === 1 ? 'bg-blue-50 text-blue-600 shadow-sm ring-1 ring-blue-100' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-50'}`} title="Dashboard"><LayoutDashboard className="w-6 h-6" /></button>
           <button onClick={() => setActiveTab(2)} className={`p-3 rounded-xl transition-all ${activeTab === 2 ? 'bg-blue-50 text-blue-600 shadow-sm ring-1 ring-blue-100' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-50'}`} title="CAN Monitor"><Terminal className="w-6 h-6" /></button>
           <button onClick={() => setActiveTab(4)} className={`p-3 rounded-xl transition-all ${activeTab === 4 ? 'bg-purple-50 text-purple-600 shadow-sm ring-1 ring-purple-100' : 'text-slate-400 hover:text-purple-600 hover:bg-purple-50'}`} title="SDO Config"><Settings className="w-6 h-6" /></button>
           <div className="flex-1"></div>
           <button onClick={() => setActiveTab(3)} className={`p-3 rounded-xl transition-all ${activeTab === 3 ? 'bg-red-50 text-red-600 shadow-sm ring-1 ring-red-100' : 'text-slate-400 hover:text-red-500 hover:bg-red-50'}`} title="Fault Injection"><AlertTriangle className="w-6 h-6" /></button>
        </nav>
        <main className="flex-1 p-6 overflow-hidden relative">
          {/* Replay Mode Indicator Watermark */}
          {isReplayMode && (
             <div className="absolute top-0 right-0 p-4 opacity-5 pointer-events-none z-0">
                <FastForward className="w-64 h-64 text-yellow-600" />
             </div>
          )}
          {renderTabContent()}
        </main>
      </div>
    </div>
  );
}

// --- VISUAL COMPONENTS ---

interface GaugeProps {
  value: number;
  min: number;
  max: number;
  label: string;
  unit: string;
  color?: string;
}

const Gauge = ({ value, min, max, label, unit, color = "stroke-blue-500" }: GaugeProps) => {
  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  const percent = Math.min(Math.max((value - min) / (max - min), 0), 1);
  const offset = circumference - percent * circumference;

  return (
    <div className="flex flex-col items-center">
      <div className="relative w-32 h-32">
        <svg className="w-full h-full transform -rotate-90">
          <circle cx="64" cy="64" r={radius} className="stroke-slate-200 fill-none" strokeWidth="8"/>
          <circle cx="64" cy="64" r={radius} className={`${color} fill-none transition-all duration-300 ease-out`}
            strokeWidth="8" strokeDasharray={circumference} strokeDashoffset={offset} strokeLinecap="round"/>
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-bold text-slate-700">{Math.round(value)}</span>
          <span className="text-xs text-slate-500">{unit}</span>
        </div>
      </div>
      <span className="mt-2 text-sm font-medium text-slate-600">{label}</span>
    </div>
  );
};

interface LiveChartProps {
  data: number[];
  color?: string;
}

const LiveChart = ({ data, color = "#3b82f6" }: LiveChartProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  
  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx || !canvasRef.current) return;
    const w = canvasRef.current.width;
    const h = canvasRef.current.height;
    ctx.clearRect(0, 0, w, h);
    
    // Grid
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for(let i=0; i<w; i+=40) { ctx.moveTo(i,0); ctx.lineTo(i,h); }
    for(let i=0; i<h; i+=20) { ctx.moveTo(0,i); ctx.lineTo(w,i); }
    ctx.stroke();

    // Line
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    const step = w / (data.length - 1);
    const maxVal = 20; 
    data.forEach((val, i) => {
      const x = i * step;
      const y = h - ((val / maxVal) * h);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }, [data, color]);

  return <canvas ref={canvasRef} width={600} height={150} className="w-full h-full" />;
};

interface DualLineChartProps {
  data1: number[];
  data2: number[];
  color1: string;
  color2: string;
}

const DualLineChart = ({ data1, data2, color1, color2 }: DualLineChartProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  
  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx || !canvasRef.current) return;
    const w = canvasRef.current.width;
    const h = canvasRef.current.height;
    ctx.clearRect(0, 0, w, h);
    
    // Grid
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for(let i=0; i<w; i+=40) { ctx.moveTo(i,0); ctx.lineTo(i,h); }
    for(let i=0; i<h; i+=20) { ctx.moveTo(0,i); ctx.lineTo(w,i); }
    ctx.stroke();

    const drawLine = (data: number[], color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      const step = w / (data.length - 1);
      const minVal = 20;
      const maxVal = 100;
      data.forEach((val, i) => {
        const x = i * step;
        const normalized = (val - minVal) / (maxVal - minVal);
        const y = h - (normalized * h);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    };

    drawLine(data1, color1);
    drawLine(data2, color2);

  }, [data1, data2, color1, color2]);

  return <canvas ref={canvasRef} width={600} height={150} className="w-full h-full" />;
};

const container = document.getElementById('root');
if (container) {
  const root = createRoot(container);
  root.render(<App />);
}
